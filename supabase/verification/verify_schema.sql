-- Twiggy Genie read-only schema verification.
--
-- Usage:
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/verification/verify_schema.sql
--
-- The script contains only SELECT statements. It makes no schema or data
-- changes and is safe to run on a hosted database. Every expected table,
-- column, index, function, trigger, foreign key, policy and permission is
-- reported as OK or MISSING. The last row is a summary. Non-zero missing rows
-- means the database does not match the five migrations in supabase/migrations.

with
expected_tables(table_name) as (
  values
    ('profiles'), ('restaurants'), ('dishes'), ('carts'), ('cart_items'),
    ('cart_mutations'), ('order_confirmations'), ('orders'), ('order_items'),
    ('conversations'), ('chat_messages'), ('chat_pending_actions')
),
expected_columns(table_name, column_name) as (
  values
    ('profiles', 'id'), ('profiles', 'city'), ('profiles', 'address'),
    ('profiles', 'diet'), ('profiles', 'allergens'), ('profiles', 'default_budget_inr'),
    ('profiles', 'created_at'), ('profiles', 'updated_at'),
    ('restaurants', 'id'), ('restaurants', 'name'), ('restaurants', 'city'),
    ('restaurants', 'city_normalized'), ('restaurants', 'cuisine'), ('restaurants', 'description'),
    ('restaurants', 'lat'), ('restaurants', 'lng'), ('restaurants', 'rating'),
    ('restaurants', 'open_hours'), ('restaurants', 'is_open'), ('restaurants', 'price_band'),
    ('restaurants', 'created_at'), ('restaurants', 'updated_at'),
    ('dishes', 'id'), ('dishes', 'restaurant_id'), ('dishes', 'name'), ('dishes', 'veg_type'),
    ('dishes', 'jain_friendly'), ('dishes', 'spice_level'), ('dishes', 'allergens'),
    ('dishes', 'price_inr'), ('dishes', 'prep_minutes'), ('dishes', 'rating'),
    ('dishes', 'created_at'), ('dishes', 'updated_at'),
    ('carts', 'id'), ('carts', 'user_id'), ('carts', 'restaurant_id'),
    ('carts', 'explicit_budget_inr'), ('carts', 'request_diet'), ('carts', 'request_allergens'),
    ('carts', 'request_vegetarian_only'), ('carts', 'version'), ('carts', 'created_at'),
    ('carts', 'updated_at'),
    ('cart_items', 'cart_id'), ('cart_items', 'user_id'), ('cart_items', 'dish_id'),
    ('cart_items', 'quantity'), ('cart_items', 'created_at'), ('cart_items', 'updated_at'),
    ('cart_mutations', 'user_id'), ('cart_mutations', 'idempotency_key'),
    ('cart_mutations', 'operation'), ('cart_mutations', 'request_hash'),
    ('cart_mutations', 'state'), ('cart_mutations', 'created_at'),
    ('order_confirmations', 'id'), ('order_confirmations', 'user_id'),
    ('order_confirmations', 'token_hash'), ('order_confirmations', 'kind'),
    ('order_confirmations', 'parent_id'), ('order_confirmations', 'cart_version'),
    ('order_confirmations', 'snapshot'), ('order_confirmations', 'total_inr'),
    ('order_confirmations', 'expires_at'), ('order_confirmations', 'consumed_at'),
    ('order_confirmations', 'invalidated_at'), ('order_confirmations', 'created_at'),
    ('orders', 'id'), ('orders', 'user_id'), ('orders', 'confirmation_id'),
    ('orders', 'restaurant_id'), ('orders', 'restaurant_name'), ('orders', 'total_units'),
    ('orders', 'subtotal_inr'), ('orders', 'total_inr'), ('orders', 'eta_minutes'),
    ('orders', 'travel_minutes'), ('orders', 'distance_km'), ('orders', 'prep_minutes'),
    ('orders', 'destination_source'), ('orders', 'destination_approximate'),
    ('orders', 'destination_lat'), ('orders', 'destination_lng'), ('orders', 'high_value'),
    ('orders', 'second_approval_used'), ('orders', 'placed_at'), ('orders', 'accepted_at'),
    ('orders', 'preparing_at'), ('orders', 'out_for_delivery_at'), ('orders', 'delivered_at'),
    ('orders', 'cancelled_at'), ('orders', 'created_at'),
    ('order_items', 'order_id'), ('order_items', 'user_id'), ('order_items', 'dish_id'),
    ('order_items', 'name'), ('order_items', 'veg_type'), ('order_items', 'jain_friendly'),
    ('order_items', 'allergens'), ('order_items', 'quantity'), ('order_items', 'unit_price_inr'),
    ('order_items', 'line_total_inr'), ('order_items', 'prep_minutes'),
    ('conversations', 'id'), ('conversations', 'user_id'), ('conversations', 'created_at'),
    ('conversations', 'updated_at'),
    ('chat_messages', 'id'), ('chat_messages', 'conversation_id'), ('chat_messages', 'user_id'),
    ('chat_messages', 'role'), ('chat_messages', 'content'),
    ('chat_messages', 'client_message_id'), ('chat_messages', 'reply_to'),
    ('chat_messages', 'created_at'),
    ('chat_pending_actions', 'id'), ('chat_pending_actions', 'conversation_id'),
    ('chat_pending_actions', 'user_id'), ('chat_pending_actions', 'kind'),
    ('chat_pending_actions', 'confirmation_id'), ('chat_pending_actions', 'total_inr'),
    ('chat_pending_actions', 'summary'), ('chat_pending_actions', 'status'),
    ('chat_pending_actions', 'created_at'), ('chat_pending_actions', 'updated_at')
),
expected_indexes(index_name, table_name, must_be_unique) as (
  values
    ('restaurants_city_open_idx', 'restaurants', false),
    ('dishes_restaurant_id_price_idx', 'dishes', false),
    ('carts_user_id_key', 'carts', true),
    ('carts_id_user_unique', 'carts', true),
    ('cart_items_user_id_idx', 'cart_items', false),
    ('cart_items_dish_id_idx', 'cart_items', false),
    ('order_confirmations_token_hash_key', 'order_confirmations', true),
    ('order_confirmations_active_idx', 'order_confirmations', true),
    ('orders_confirmation_id_key', 'orders', true),
    ('orders_user_placed_idx', 'orders', false),
    ('order_items_order_idx', 'order_items', false),
    ('conversations_user_idx', 'conversations', false),
    ('chat_messages_conversation_idx', 'chat_messages', false),
    ('chat_messages_client_id_unique', 'chat_messages', true),
    ('chat_pending_actions_conversation_idx', 'chat_pending_actions', false),
    ('chat_pending_actions_one_active', 'chat_pending_actions', true)
),
expected_functions(function_name, arguments) as (
  values
    ('normalize_allergens', 'text[]'),
    ('allergens_are_valid', 'text[]'),
    ('normalize_profile_allergens', ''),
    ('set_profile_timestamps', ''),
    ('handle_new_user', ''),
    ('enforce_cart_item_restaurant', ''),
    ('cart_diet_allows', 'dish_veg_type, boolean, diet_type'),
    ('cart_allergen_terms', 'text[], boolean'),
    ('cart_dish_is_safe', 'dish_veg_type, boolean, text[], diet_type, text[], diet_type, text[], boolean'),
    ('apply_cart_mutation', 'text, jsonb, text, text'),
    ('order_items_are_immutable', ''),
    ('protect_order_fields', ''),
    ('eta_haversine_km', 'double precision, double precision, double precision, double precision'),
    ('order_status_at', 'timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone'),
    ('order_json', 'orders, timestamp with time zone'),
    ('order_snapshot_valid', 'jsonb'),
    ('create_order_confirmation', 'text, integer, jsonb'),
    ('place_order', 'text, text'),
    ('get_order', 'uuid'),
    ('list_orders', ''),
    ('cancel_order', 'uuid'),
    ('begin_chat_turn', 'uuid, text, text'),
    ('append_chat_assistant_message', 'uuid, uuid, text'),
    ('save_chat_pending_action', 'uuid, text, text, integer, jsonb'),
    ('claim_chat_pending_action', 'uuid'),
    ('finish_chat_pending_action', 'uuid, text'),
    ('cancel_chat_pending_actions', 'uuid')
),
expected_triggers(trigger_name, table_name) as (
  values
    ('profiles_normalize_allergens', 'public.profiles'),
    ('profiles_set_timestamps', 'public.profiles'),
    ('on_auth_user_created', 'auth.users'),
    ('cart_items_enforce_restaurant', 'public.cart_items'),
    ('order_items_immutable', 'public.order_items'),
    ('orders_protect_fields', 'public.orders')
),
expected_policies(policy_name, table_name) as (
  values
    ('profiles_select_own', 'profiles'),
    ('profiles_insert_own', 'profiles'),
    ('profiles_update_own', 'profiles'),
    ('restaurants_select_authenticated', 'restaurants'),
    ('dishes_select_authenticated', 'dishes'),
    ('carts_select_own', 'carts'),
    ('cart_items_select_own', 'cart_items'),
    ('orders_select_own', 'orders'),
    ('order_items_select_own', 'order_items'),
    ('conversations_select_own', 'conversations'),
    ('chat_messages_select_own', 'chat_messages')
),
expected_foreign_keys(table_name, constraint_name, referenced_table) as (
  values
    ('profiles', 'profiles_id_fkey', 'auth.users'),
    ('dishes', 'dishes_restaurant_id_fkey', 'public.restaurants'),
    ('carts', 'carts_user_id_fkey', 'auth.users'),
    ('carts', 'carts_restaurant_id_fkey', 'public.restaurants'),
    ('cart_items', 'cart_items_cart_owner_fk', 'public.carts'),
    ('cart_items', 'cart_items_dish_id_fkey', 'public.dishes'),
    ('cart_mutations', 'cart_mutations_user_id_fkey', 'auth.users'),
    ('order_confirmations', 'order_confirmations_user_id_fkey', 'auth.users'),
    ('order_confirmations', 'order_confirmations_parent_id_fkey', 'public.order_confirmations'),
    ('orders', 'orders_user_id_fkey', 'auth.users'),
    ('orders', 'orders_confirmation_id_fkey', 'public.order_confirmations'),
    ('orders', 'orders_restaurant_id_fkey', 'public.restaurants'),
    ('order_items', 'order_items_owner_fk', 'public.orders'),
    ('order_items', 'order_items_dish_id_fkey', 'public.dishes'),
    ('conversations', 'conversations_user_id_fkey', 'auth.users'),
    ('chat_messages', 'chat_messages_conversation_id_fkey', 'public.conversations'),
    ('chat_messages', 'chat_messages_user_id_fkey', 'auth.users'),
    ('chat_messages', 'chat_messages_reply_to_fkey', 'public.chat_messages'),
    ('chat_pending_actions', 'chat_pending_actions_conversation_id_fkey', 'public.conversations'),
    ('chat_pending_actions', 'chat_pending_actions_user_id_fkey', 'auth.users')
),
expected_table_privileges(table_name, privilege, role_name, expected) as (
  values
    ('profiles', 'SELECT', 'authenticated', true),
    ('profiles', 'INSERT', 'authenticated', true),
    ('profiles', 'UPDATE', 'authenticated', true),
    ('profiles', 'DELETE', 'authenticated', false),
    ('restaurants', 'SELECT', 'authenticated', true),
    ('restaurants', 'INSERT', 'authenticated', false),
    ('restaurants', 'UPDATE', 'authenticated', false),
    ('restaurants', 'DELETE', 'authenticated', false),
    ('dishes', 'SELECT', 'authenticated', true),
    ('dishes', 'INSERT', 'authenticated', false),
    ('dishes', 'UPDATE', 'authenticated', false),
    ('dishes', 'DELETE', 'authenticated', false),
    ('carts', 'SELECT', 'authenticated', true),
    ('carts', 'INSERT', 'authenticated', false),
    ('carts', 'UPDATE', 'authenticated', false),
    ('carts', 'DELETE', 'authenticated', false),
    ('cart_items', 'SELECT', 'authenticated', true),
    ('cart_items', 'INSERT', 'authenticated', false),
    ('cart_items', 'UPDATE', 'authenticated', false),
    ('cart_items', 'DELETE', 'authenticated', false),
    ('cart_mutations', 'SELECT', 'authenticated', false),
    ('cart_mutations', 'INSERT', 'authenticated', false),
    ('cart_mutations', 'UPDATE', 'authenticated', false),
    ('cart_mutations', 'DELETE', 'authenticated', false),
    ('order_confirmations', 'SELECT', 'authenticated', false),
    ('order_confirmations', 'INSERT', 'authenticated', false),
    ('order_confirmations', 'UPDATE', 'authenticated', false),
    ('order_confirmations', 'DELETE', 'authenticated', false),
    ('orders', 'SELECT', 'authenticated', true),
    ('orders', 'INSERT', 'authenticated', false),
    ('orders', 'UPDATE', 'authenticated', false),
    ('orders', 'DELETE', 'authenticated', false),
    ('order_items', 'SELECT', 'authenticated', true),
    ('order_items', 'INSERT', 'authenticated', false),
    ('order_items', 'UPDATE', 'authenticated', false),
    ('order_items', 'DELETE', 'authenticated', false),
    ('conversations', 'SELECT', 'authenticated', true),
    ('conversations', 'INSERT', 'authenticated', false),
    ('conversations', 'UPDATE', 'authenticated', false),
    ('conversations', 'DELETE', 'authenticated', false),
    ('chat_messages', 'SELECT', 'authenticated', true),
    ('chat_messages', 'INSERT', 'authenticated', false),
    ('chat_messages', 'UPDATE', 'authenticated', false),
    ('chat_messages', 'DELETE', 'authenticated', false),
    ('chat_pending_actions', 'SELECT', 'authenticated', false),
    ('chat_pending_actions', 'INSERT', 'authenticated', false),
    ('chat_pending_actions', 'UPDATE', 'authenticated', false),
    ('chat_pending_actions', 'DELETE', 'authenticated', false),
    ('profiles', 'SELECT', 'anon', false),
    ('restaurants', 'SELECT', 'anon', false),
    ('dishes', 'SELECT', 'anon', false),
    ('carts', 'SELECT', 'anon', false),
    ('cart_items', 'SELECT', 'anon', false),
    ('cart_mutations', 'SELECT', 'anon', false),
    ('order_confirmations', 'SELECT', 'anon', false),
    ('orders', 'SELECT', 'anon', false),
    ('order_items', 'SELECT', 'anon', false),
    ('conversations', 'SELECT', 'anon', false),
    ('chat_messages', 'SELECT', 'anon', false),
    ('chat_pending_actions', 'SELECT', 'anon', false)
),
expected_function_privileges(function_name, arguments, role_name, expected) as (
  values
    ('apply_cart_mutation', 'text, jsonb, text, text', 'authenticated', true),
    ('create_order_confirmation', 'text, integer, jsonb', 'authenticated', true),
    ('place_order', 'text, text', 'authenticated', true),
    ('get_order', 'uuid', 'authenticated', true),
    ('list_orders', '', 'authenticated', true),
    ('cancel_order', 'uuid', 'authenticated', true),
    ('begin_chat_turn', 'uuid, text, text', 'authenticated', true),
    ('append_chat_assistant_message', 'uuid, uuid, text', 'authenticated', true),
    ('save_chat_pending_action', 'uuid, text, text, integer, jsonb', 'authenticated', true),
    ('claim_chat_pending_action', 'uuid', 'authenticated', true),
    ('finish_chat_pending_action', 'uuid, text', 'authenticated', true),
    ('cancel_chat_pending_actions', 'uuid', 'authenticated', true),
    ('normalize_allergens', 'text[]', 'authenticated', true),
    ('normalize_allergens', 'text[]', 'anon', false),
    ('allergens_are_valid', 'text[]', 'authenticated', true),
    ('allergens_are_valid', 'text[]', 'anon', false),
    ('normalize_profile_allergens', '', 'authenticated', false),
    ('set_profile_timestamps', '', 'authenticated', false),
    ('handle_new_user', '', 'authenticated', false),
    ('enforce_cart_item_restaurant', '', 'authenticated', false),
    ('cart_diet_allows', 'dish_veg_type, boolean, diet_type', 'authenticated', false),
    ('cart_allergen_terms', 'text[], boolean', 'authenticated', false),
    ('cart_dish_is_safe', 'dish_veg_type, boolean, text[], diet_type, text[], diet_type, text[], boolean', 'authenticated', false),
    ('order_items_are_immutable', '', 'authenticated', false),
    ('protect_order_fields', '', 'authenticated', false),
    ('eta_haversine_km', 'double precision, double precision, double precision, double precision', 'authenticated', false),
    ('order_status_at', 'timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone', 'authenticated', false),
    ('order_json', 'orders, timestamp with time zone', 'authenticated', false),
    ('order_snapshot_valid', 'jsonb', 'authenticated', false),
    ('apply_cart_mutation', 'text, jsonb, text, text', 'anon', false),
    ('place_order', 'text, text', 'anon', false),
    ('create_order_confirmation', 'text, integer, jsonb', 'anon', false),
    ('begin_chat_turn', 'uuid, text, text', 'anon', false),
    ('save_chat_pending_action', 'uuid, text, text, integer, jsonb', 'anon', false),
    ('claim_chat_pending_action', 'uuid', 'anon', false),
    ('order_snapshot_valid', 'jsonb', 'anon', false)
),
checks(section, object_name, status, detail) as (
  select 'table', e.table_name,
    case when c.oid is not null and c.relrowsecurity then 'OK' else 'MISSING' end,
    case when c.oid is null then 'table not found'
         when not c.relrowsecurity then 'RLS is disabled'
         else 'RLS enabled' end
  from expected_tables e
  left join pg_class c on c.oid = to_regclass('public.' || e.table_name)

  union all
  select 'column', e.table_name || '.' || e.column_name,
    case when a.attname is not null then 'OK' else 'MISSING' end,
    case when a.attname is null then 'column not found'
         else format_type(a.atttypid, a.atttypmod) end
  from expected_columns e
  left join pg_attribute a
    on a.attrelid = to_regclass('public.' || e.table_name)
   and a.attname = e.column_name
   and a.attnum > 0
   and not a.attisdropped

  union all
  select 'index', e.table_name || '.' || e.index_name,
    case when ic.oid is not null and i.indexrelid is not null
              and (not e.must_be_unique or i.indisunique)
         then 'OK' else 'MISSING' end,
    case when ic.oid is null then 'index not found'
         when i.indexrelid is null then 'index is not on the expected table'
         when e.must_be_unique and not i.indisunique then 'index is not unique'
         else 'unique=' || i.indisunique::text end
  from expected_indexes e
  left join pg_class ic
    on ic.relname = e.index_name
   and ic.relnamespace = (select oid from pg_namespace where nspname = 'public')
   and ic.relkind = 'i'
  left join pg_index i
    on i.indexrelid = ic.oid
   and i.indrelid = to_regclass('public.' || e.table_name)

  union all
  select 'function', e.function_name || '(' || e.arguments || ')',
    case when p.oid is not null then 'OK' else 'MISSING' end,
    case when p.oid is null then 'function not found'
         else 'security_definer=' || p.prosecdef::text end
  from expected_functions e
  left join pg_proc p
    on p.proname = e.function_name
   and p.pronamespace = (select oid from pg_namespace where nspname = 'public')
   and oidvectortypes(p.proargtypes) = e.arguments

  union all
  select 'trigger', e.table_name || '.' || e.trigger_name,
    case when t.oid is not null and t.tgenabled <> 'D' then 'OK' else 'MISSING' end,
    case when t.oid is null then 'trigger not found'
         when t.tgenabled = 'D' then 'trigger is disabled'
         else 'enabled' end
  from expected_triggers e
  left join pg_trigger t
    on t.tgrelid = to_regclass(e.table_name)
   and t.tgname = e.trigger_name
   and not t.tgisinternal

  union all
  select 'policy', e.table_name || '.' || e.policy_name,
    case when pol.oid is not null then 'OK' else 'MISSING' end,
    case when pol.oid is null then 'policy not found'
         else 'command=' || pol.polcmd::text end
  from expected_policies e
  left join pg_policy pol
    on pol.polrelid = to_regclass('public.' || e.table_name)
   and pol.polname = e.policy_name

  union all
  select 'foreign_key', e.table_name || '.' || e.constraint_name,
    case when con.oid is not null and con.confrelid = to_regclass(e.referenced_table)
         then 'OK' else 'MISSING' end,
    case when con.oid is null then 'foreign key not found'
         else 'references ' || con.confrelid::regclass::text end
  from expected_foreign_keys e
  left join pg_constraint con
    on con.conrelid = to_regclass('public.' || e.table_name)
   and con.conname = e.constraint_name
   and con.contype = 'f'

  union all
  select 'permission', e.role_name || ' ' || e.privilege || ' public.' || e.table_name,
    case
      when to_regclass('public.' || e.table_name) is null then 'MISSING'
      when has_table_privilege(e.role_name, 'public.' || e.table_name, e.privilege) = e.expected
        then 'OK'
      else 'MISSING'
    end,
    'expected=' || e.expected::text
  from expected_table_privileges e

  union all
  select 'permission', e.role_name || ' EXECUTE ' || e.function_name || '(' || e.arguments || ')',
    case
      when fp.oid is null then 'MISSING'
      when has_function_privilege(e.role_name, fp.oid, 'EXECUTE') = e.expected then 'OK'
      else 'MISSING'
    end,
    case when fp.oid is null then 'function not found'
         else 'expected=' || e.expected::text end
  from expected_function_privileges e
  left join pg_proc fp
    on fp.proname = e.function_name
   and fp.pronamespace = (select oid from pg_namespace where nspname = 'public')
   and oidvectortypes(fp.proargtypes) = e.arguments

  union all
  select 'permission', 'PUBLIC EXECUTE on public functions',
    case when exists (
      select 1
      from pg_proc fp
      cross join lateral aclexplode(coalesce(fp.proacl, acldefault('f', fp.proowner))) a
      where fp.pronamespace = (select oid from pg_namespace where nspname = 'public')
        and fp.proname in (select function_name from expected_functions)
        and a.grantee = 0
        and a.privilege_type = 'EXECUTE'
    ) then 'MISSING' else 'OK' end,
    'no PUBLIC EXECUTE grant on application functions'
)
select section, object_name, status, detail
from (
  select * from checks
  union all
  select 'summary', 'all expected schema objects present',
    case when exists (select 1 from checks where status = 'MISSING') then 'MISSING' else 'OK' end,
    count(*)::text || ' checks, '
      || count(*) filter (where status = 'MISSING')::text || ' problem(s)'
  from checks
) results
order by case status when 'MISSING' then 0 else 1 end, section, object_name;
