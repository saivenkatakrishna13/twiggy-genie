-- Task 07: server-side chat history and protected approval state.
-- Conversations and displayed messages are owner-readable through RLS.
-- All writes and all pending-action access go through narrow security-definer
-- functions. Pending confirmation secrets never enter client-readable history.

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index conversations_user_idx
  on public.conversations (user_id, updated_at desc);

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) between 1 and 8000),
  client_message_id text check (
    client_message_id is null
    or client_message_id ~ '^[A-Za-z0-9_.:-]{1,100}$'
  ),
  reply_to uuid references public.chat_messages(id) on delete set null,
  created_at timestamptz not null default now()
);

create index chat_messages_conversation_idx
  on public.chat_messages (conversation_id, created_at asc, id asc);

-- A client message id is an idempotency key per user: duplicate submissions
-- must not repeat cart edits or orders.
create unique index chat_messages_client_id_unique
  on public.chat_messages (user_id, client_message_id)
  where client_message_id is not null and role = 'user';

create table public.chat_pending_actions (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('order_approval', 'second_approval')),
  confirmation_id text not null check (
    confirmation_id ~ '^[A-Za-z0-9_-]{20,128}$'
  ),
  total_inr integer not null check (total_inr between 1 and 1000000),
  summary jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'claimed', 'consumed', 'cancelled', 'superseded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index chat_pending_actions_conversation_idx
  on public.chat_pending_actions (conversation_id, created_at desc);

create unique index chat_pending_actions_one_active
  on public.chat_pending_actions (conversation_id)
  where status = 'pending';

alter table public.conversations enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_pending_actions enable row level security;

create policy conversations_select_own on public.conversations
  for select to authenticated
  using (user_id = auth.uid());

create policy chat_messages_select_own on public.chat_messages
  for select to authenticated
  using (user_id = auth.uid());

revoke all on public.conversations from public, anon, authenticated;
revoke all on public.chat_messages from public, anon, authenticated;
revoke all on public.chat_pending_actions from public, anon, authenticated;

grant select on public.conversations to authenticated;
grant select on public.chat_messages to authenticated;

-- Begin one user turn. Creates the conversation when absent, verifies owner
-- and returns the stored assistant reply for duplicate client message ids.
create function public.begin_chat_turn(
  p_conversation_id uuid,
  p_client_message_id text,
  p_content text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_conv uuid;
  v_existing public.chat_messages%rowtype;
  v_msg_id uuid;
  v_assistant text;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'unauthenticated');
  end if;
  if p_content is null
     or char_length(btrim(p_content)) < 1
     or char_length(p_content) > 1000 then
    return jsonb_build_object('ok', false, 'code', 'invalid_payload');
  end if;
  if p_client_message_id is not null
     and p_client_message_id !~ '^[A-Za-z0-9_.:-]{1,100}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_payload');
  end if;

  if p_conversation_id is not null then
    perform 1
    from public.conversations c
    where c.id = p_conversation_id and c.user_id = v_user;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'conversation_not_found');
    end if;
    v_conv := p_conversation_id;
  end if;

  if p_client_message_id is not null then
    select * into v_existing
    from public.chat_messages m
    where m.user_id = v_user
      and m.client_message_id = p_client_message_id
      and m.role = 'user'
    limit 1;
    if found then
      select a.content into v_assistant
      from public.chat_messages a
      where a.reply_to = v_existing.id and a.user_id = v_user
      order by a.created_at desc
      limit 1;
      return jsonb_build_object(
        'ok', true, 'duplicate', true,
        'conversation_id', v_existing.conversation_id,
        'message_id', v_existing.id,
        'assistant_content', v_assistant
      );
    end if;
  end if;

  if v_conv is null then
    insert into public.conversations (user_id) values (v_user) returning id into v_conv;
  end if;

  begin
    insert into public.chat_messages (
      conversation_id, user_id, role, content, client_message_id
    ) values (
      v_conv, v_user, 'user', btrim(p_content), p_client_message_id
    ) returning id into v_msg_id;
  exception when unique_violation then
    select * into v_existing
    from public.chat_messages m
    where m.user_id = v_user
      and m.client_message_id = p_client_message_id
      and m.role = 'user'
    limit 1;
    select a.content into v_assistant
    from public.chat_messages a
    where a.reply_to = v_existing.id and a.user_id = v_user
    order by a.created_at desc
    limit 1;
    return jsonb_build_object(
      'ok', true, 'duplicate', true,
      'conversation_id', v_existing.conversation_id,
      'message_id', v_existing.id,
      'assistant_content', v_assistant
    );
  end;

  update public.conversations
  set updated_at = now()
  where id = v_conv and user_id = v_user;

  return jsonb_build_object(
    'ok', true, 'duplicate', false,
    'conversation_id', v_conv,
    'message_id', v_msg_id,
    'assistant_content', null
  );
end;
$$;

-- Append the sanitized assistant message for a turn.
create function public.append_chat_assistant_message(
  p_conversation_id uuid,
  p_reply_to uuid,
  p_content text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_reply uuid;
  v_msg_id uuid;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'unauthenticated');
  end if;
  if p_content is null
     or char_length(btrim(p_content)) < 1
     or char_length(p_content) > 8000 then
    return jsonb_build_object('ok', false, 'code', 'invalid_payload');
  end if;
  perform 1
  from public.conversations c
  where c.id = p_conversation_id and c.user_id = v_user;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'conversation_not_found');
  end if;

  if p_reply_to is not null then
    perform 1
    from public.chat_messages m
    where m.id = p_reply_to
      and m.conversation_id = p_conversation_id
      and m.user_id = v_user;
    if found then
      v_reply := p_reply_to;
    end if;
  end if;

  insert into public.chat_messages (
    conversation_id, user_id, role, content, reply_to
  ) values (
    p_conversation_id, v_user, 'assistant', btrim(p_content), v_reply
  ) returning id into v_msg_id;

  update public.conversations
  set updated_at = now()
  where id = p_conversation_id and user_id = v_user;

  return jsonb_build_object('ok', true, 'message_id', v_msg_id);
end;
$$;

-- Store one pending approval and supersede older pending actions.
create function public.save_chat_pending_action(
  p_conversation_id uuid,
  p_kind text,
  p_confirmation_id text,
  p_total_inr integer,
  p_summary jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_action_id uuid;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'unauthenticated');
  end if;
  if p_kind is null or p_kind not in ('order_approval', 'second_approval') then
    return jsonb_build_object('ok', false, 'code', 'invalid_payload');
  end if;
  if p_confirmation_id is null
     or p_confirmation_id !~ '^[A-Za-z0-9_-]{20,128}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_payload');
  end if;
  if p_total_inr is null or p_total_inr < 1 or p_total_inr > 1000000 then
    return jsonb_build_object('ok', false, 'code', 'invalid_payload');
  end if;
  if p_summary is not null
     and (jsonb_typeof(p_summary) <> 'object' or pg_column_size(p_summary) > 16384) then
    return jsonb_build_object('ok', false, 'code', 'invalid_payload');
  end if;
  perform 1
  from public.conversations c
  where c.id = p_conversation_id and c.user_id = v_user;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'conversation_not_found');
  end if;

  begin
    update public.chat_pending_actions
    set status = 'superseded', updated_at = now()
    where conversation_id = p_conversation_id
      and user_id = v_user
      and status = 'pending';

    insert into public.chat_pending_actions (
      conversation_id, user_id, kind, confirmation_id, total_inr, summary
    ) values (
      p_conversation_id, v_user, p_kind, p_confirmation_id, p_total_inr,
      coalesce(p_summary, '{}'::jsonb)
    ) returning id into v_action_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'code', 'pending_conflict');
  end;

  return jsonb_build_object('ok', true, 'action_id', v_action_id);
end;
$$;

-- Atomically claim the single pending approval for a conversation. A second
-- concurrent or repeated approval sees no pending action and cannot place twice.
create function public.claim_chat_pending_action(p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_action public.chat_pending_actions%rowtype;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'unauthenticated');
  end if;
  perform 1
  from public.conversations c
  where c.id = p_conversation_id and c.user_id = v_user;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'conversation_not_found');
  end if;

  select * into v_action
  from public.chat_pending_actions a
  where a.conversation_id = p_conversation_id
    and a.user_id = v_user
    and a.status = 'pending'
  order by a.created_at desc
  limit 1
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_pending_action');
  end if;

  update public.chat_pending_actions
  set status = 'claimed', updated_at = now()
  where id = v_action.id and user_id = v_user;

  return jsonb_build_object(
    'ok', true,
    'action', jsonb_build_object(
      'id', v_action.id,
      'kind', v_action.kind,
      'confirmation_id', v_action.confirmation_id,
      'total_inr', v_action.total_inr,
      'summary', v_action.summary
    )
  );
end;
$$;

create function public.finish_chat_pending_action(
  p_action_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'unauthenticated');
  end if;
  if p_status is null or p_status not in ('consumed', 'cancelled', 'superseded') then
    return jsonb_build_object('ok', false, 'code', 'invalid_payload');
  end if;
  update public.chat_pending_actions
  set status = p_status, updated_at = now()
  where id = p_action_id and user_id = v_user and status = 'claimed';
  if not found then
    return jsonb_build_object('ok', false, 'code', 'pending_action_not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Any non-approval user message invalidates an unclaimed preview.
create function public.cancel_chat_pending_actions(p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'unauthenticated');
  end if;
  perform 1
  from public.conversations c
  where c.id = p_conversation_id and c.user_id = v_user;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'conversation_not_found');
  end if;
  update public.chat_pending_actions
  set status = 'superseded', updated_at = now()
  where conversation_id = p_conversation_id
    and user_id = v_user
    and status = 'pending';
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.begin_chat_turn(uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.append_chat_assistant_message(uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.save_chat_pending_action(uuid, text, text, integer, jsonb)
  from public, anon, authenticated;
revoke all on function public.claim_chat_pending_action(uuid)
  from public, anon, authenticated;
revoke all on function public.finish_chat_pending_action(uuid, text)
  from public, anon, authenticated;
revoke all on function public.cancel_chat_pending_actions(uuid)
  from public, anon, authenticated;

grant execute on function public.begin_chat_turn(uuid, text, text) to authenticated;
grant execute on function public.append_chat_assistant_message(uuid, uuid, text) to authenticated;
grant execute on function public.save_chat_pending_action(uuid, text, text, integer, jsonb) to authenticated;
grant execute on function public.claim_chat_pending_action(uuid) to authenticated;
grant execute on function public.finish_chat_pending_action(uuid, text) to authenticated;
grant execute on function public.cancel_chat_pending_actions(uuid) to authenticated;
