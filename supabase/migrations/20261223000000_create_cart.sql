-- Task 04: one persistent single-restaurant cart per verified user.
--
-- Authenticated users can read only their own cart and lines. There are no
-- direct insert, update or delete grants on the cart tables. Every mutation
-- goes through the narrow security-definer function apply_cart_mutation,
-- which checks ownership, version, quantities, dish/restaurant availability,
-- profile diet and allergies, request restrictions and the explicit budget cap.
-- Prices are never stored in cart rows; totals are always computed from the
-- catalogue by the server.

create table public.carts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  restaurant_id text references public.restaurants (id) on delete restrict,
  explicit_budget_inr integer,
  request_diet public.diet_type,
  request_allergens text[] not null default '{}'::text[],
  request_vegetarian_only boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint carts_version_valid check (version >= 1),
  constraint carts_budget_valid check (
    explicit_budget_inr is null or explicit_budget_inr between 1 and 100000
  ),
  constraint carts_request_allergens_valid check (
    request_allergens = public.normalize_allergens(request_allergens)
    and public.allergens_are_valid(request_allergens)
  ),
  constraint carts_id_user_unique unique (id, user_id)
);

create table public.cart_items (
  cart_id uuid not null,
  user_id uuid not null,
  dish_id text not null references public.dishes (id) on delete restrict,
  quantity integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (cart_id, dish_id),
  constraint cart_items_cart_owner_fk foreign key (cart_id, user_id)
    references public.carts (id, user_id) on delete cascade,
  constraint cart_items_quantity_valid check (quantity between 1 and 99)
);

create index cart_items_user_id_idx on public.cart_items (user_id);
create index cart_items_dish_id_idx on public.cart_items (dish_id);

-- Every line must belong to the cart's single restaurant.
create function public.enforce_cart_item_restaurant()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_restaurant_id text;
begin
  select c.restaurant_id into v_restaurant_id
  from public.carts c
  where c.id = new.cart_id and c.user_id = new.user_id;

  if v_restaurant_id is null then
    raise check_violation using message = 'Cart has no restaurant';
  end if;
  if not exists (
    select 1 from public.dishes d
    where d.id = new.dish_id and d.restaurant_id = v_restaurant_id
  ) then
    raise check_violation using message = 'Dish does not belong to cart restaurant';
  end if;
  return new;
end;
$$;

create trigger cart_items_enforce_restaurant
before insert or update of dish_id, cart_id, user_id on public.cart_items
for each row
execute function public.enforce_cart_item_restaurant();

-- Idempotency records for cart mutations, scoped to the user and operation.
create table public.cart_mutations (
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null,
  operation text not null,
  request_hash text not null,
  state jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, idempotency_key),
  constraint cart_mutations_key_valid check (
    char_length(idempotency_key) between 1 and 100
  )
);

-- Least privilege: read-only own rows for signed-in users; no direct writes.
alter table public.carts enable row level security;
alter table public.cart_items enable row level security;
alter table public.cart_mutations enable row level security;

revoke all on table public.carts, public.cart_items, public.cart_mutations
  from public, anon, authenticated;
grant select on table public.carts to authenticated;
grant select on table public.cart_items to authenticated;

create policy "carts_select_own"
on public.carts
for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "cart_items_select_own"
on public.cart_items
for select
to authenticated
using ((select auth.uid()) = user_id);

-- Internal safety helpers. Mirrors src/lib/commerce/safety.ts so direct RPC
-- calls cannot add unsafe dishes either.
create function public.cart_diet_allows(
  p_veg_type public.dish_veg_type,
  p_jain_friendly boolean,
  p_diet public.diet_type
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_diet
    when 'nonveg' then p_veg_type is not null
    when 'eggetarian' then p_veg_type in ('veg', 'egg')
    when 'veg' then p_veg_type = 'veg'
    when 'jain' then p_veg_type = 'veg' and p_jain_friendly is true
    else false
  end;
$$;

create function public.cart_allergen_terms(
  p_items text[],
  p_include_egg boolean default false
)
returns table (term text)
language sql
immutable
set search_path = ''
as $$
  with raw as (
    select lower(btrim(item)) as value
    from unnest(coalesce(p_items, '{}'::text[])) as item
    union all
    select 'egg' where p_include_egg
  ), mapped as (
    select case
      when value in ('peanut', 'peanuts', 'groundnut', 'groundnuts') then 'peanut'
      when value in ('tree_nut', 'tree_nuts', 'tree nut', 'tree nuts', 'tree-nut', 'tree-nuts', 'treenut', 'treenuts') then 'tree_nut'
      when value in ('egg', 'eggs') then 'egg'
      when value in ('dairy', 'milk') then 'dairy'
      when value in ('soy', 'soya', 'soybean', 'soybeans') then 'soy'
      when value in ('nut', 'nuts') then 'peanut'
      else value
    end as term
    from raw
    union all
    select 'tree_nut'
    from raw
    where value in ('nut', 'nuts')
  )
  select distinct term from mapped where term <> '';
$$;

create function public.cart_dish_is_safe(
  p_veg_type public.dish_veg_type,
  p_jain_friendly boolean,
  p_allergens text[],
  p_profile_diet public.diet_type,
  p_profile_allergens text[],
  p_request_diet public.diet_type,
  p_request_allergens text[],
  p_request_vegetarian_only boolean
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select
    p_profile_diet is not null
    and p_allergens is not null
    and p_profile_allergens is not null
    and p_veg_type is not null
    and public.cart_diet_allows(p_veg_type, p_jain_friendly, p_profile_diet)
    and (
      p_request_diet is null
      or public.cart_diet_allows(p_veg_type, p_jain_friendly, p_request_diet)
    )
    and (
      not coalesce(p_request_vegetarian_only, false)
      or p_veg_type = 'veg'
    )
    and not exists (
      select 1
      from public.cart_allergen_terms(p_allergens, p_veg_type = 'egg') as dish_terms
      join public.cart_allergen_terms(
        coalesce(p_profile_allergens, '{}'::text[])
          || coalesce(p_request_allergens, '{}'::text[]),
        false
      ) as restriction_terms
        on restriction_terms.term = dish_terms.term
    );
$$;

revoke all on function public.cart_diet_allows(public.dish_veg_type, boolean, public.diet_type)
  from public, anon, authenticated;
revoke all on function public.cart_allergen_terms(text[], boolean)
  from public, anon, authenticated;
revoke all on function public.cart_dish_is_safe(
  public.dish_veg_type, boolean, text[], public.diet_type, text[], public.diet_type, text[], boolean
) from public, anon, authenticated;
revoke all on function public.enforce_cart_item_restaurant()
  from public, anon, authenticated;

create function public.apply_cart_mutation(
  p_operation text,
  p_payload jsonb,
  p_idempotency_key text default null,
  p_request_hash text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_cart public.carts%rowtype;
  v_exists boolean := false;
  v_idem public.cart_mutations%rowtype;
  v_operation text := p_operation;
  v_expected integer;
  v_dish_id text;
  v_quantity integer;
  v_has_budget boolean := false;
  v_budget integer;
  v_restrictions jsonb;
  v_req_diet public.diet_type;
  v_req_allergens text[] := '{}'::text[];
  v_req_veg boolean;
  v_new_restaurant text;
  v_new_diet public.diet_type;
  v_new_allergens text[];
  v_new_veg boolean;
  v_new_budget integer;
  v_items jsonb := '{}'::jsonb;
  v_new_qty integer;
  v_total integer := 0;
  v_total_units integer := 0;
  v_state jsonb;
  v_dish record;
  v_profile record;
  v_cap integer;
  v_city text;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'unauthenticated');
  end if;
  if v_operation is null
     or v_operation not in ('add', 'set_quantity', 'remove', 'clear', 'swap', 'set_budget') then
    return jsonb_build_object('ok', false, 'code', 'invalid_operation');
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    return jsonb_build_object('ok', false, 'code', 'invalid_payload');
  end if;
  if not (p_payload ? 'expected_version')
     or jsonb_typeof(p_payload->'expected_version') <> 'number'
     or (p_payload->>'expected_version') !~ '^[0-9]+$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_payload');
  end if;
  v_expected := (p_payload->>'expected_version')::integer;

  if p_idempotency_key is not null then
    if char_length(p_idempotency_key) not between 1 and 100
       or p_request_hash is null
       or char_length(p_request_hash) not between 1 and 200 then
      return jsonb_build_object('ok', false, 'code', 'invalid_payload');
    end if;
    -- Serialize duplicate requests even when the user has no cart row yet.
    perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':' || p_idempotency_key, 0));
    -- Bind the caller's fingerprint to the actual edit as well. The service
    -- can infer a different version on retry, so only its fingerprint binds
    -- a version explicitly supplied by the client.
    p_request_hash := encode(sha256(convert_to(
      jsonb_build_array(p_request_hash, p_payload - 'expected_version')::text, 'UTF8'
    )), 'hex');
    select * into v_idem
    from public.cart_mutations cm
    where cm.user_id = v_user and cm.idempotency_key = p_idempotency_key;
    if found then
      if v_idem.operation <> v_operation or v_idem.request_hash <> p_request_hash then
        return jsonb_build_object('ok', false, 'code', 'idempotency_conflict');
      end if;
      return jsonb_build_object('ok', true, 'replayed', true, 'state', v_idem.state);
    end if;
  end if;

  if v_operation in ('add', 'set_quantity', 'remove', 'swap') then
    if jsonb_typeof(p_payload->'dish_id') is distinct from 'string'
       or char_length(btrim(p_payload->>'dish_id')) not between 1 and 32 then
      return jsonb_build_object('ok', false, 'code', 'invalid_payload');
    end if;
    v_dish_id := btrim(p_payload->>'dish_id');
  end if;

  if v_operation in ('add', 'swap') then
    if p_payload ? 'quantity' then
      if jsonb_typeof(p_payload->'quantity') <> 'number'
         or (p_payload->>'quantity') !~ '^[0-9]+$' then
        return jsonb_build_object('ok', false, 'code', 'invalid_quantity');
      end if;
      v_quantity := (p_payload->>'quantity')::integer;
    else
      v_quantity := 1;
    end if;
    if v_quantity is null or v_quantity < 1 or v_quantity > 99 then
      return jsonb_build_object('ok', false, 'code', 'invalid_quantity');
    end if;
  elsif v_operation = 'set_quantity' then
    if jsonb_typeof(p_payload->'quantity') is distinct from 'number'
       or (p_payload->>'quantity') !~ '^[0-9]+$' then
      return jsonb_build_object('ok', false, 'code', 'invalid_quantity');
    end if;
    v_quantity := (p_payload->>'quantity')::integer;
    if v_quantity is null or v_quantity < 1 or v_quantity > 99 then
      return jsonb_build_object('ok', false, 'code', 'invalid_quantity');
    end if;
  end if;

  if p_payload ? 'explicit_budget_inr' then
    v_has_budget := true;
    if jsonb_typeof(p_payload->'explicit_budget_inr') = 'null' then
      v_budget := null;
    elsif jsonb_typeof(p_payload->'explicit_budget_inr') = 'number'
          and (p_payload->>'explicit_budget_inr') ~ '^[0-9]+$' then
      v_budget := (p_payload->>'explicit_budget_inr')::integer;
      if v_budget < 1 or v_budget > 100000 then
        return jsonb_build_object('ok', false, 'code', 'invalid_budget');
      end if;
    else
      return jsonb_build_object('ok', false, 'code', 'invalid_budget');
    end if;
  end if;
  if v_operation = 'set_budget' and not v_has_budget then
    return jsonb_build_object('ok', false, 'code', 'invalid_payload');
  end if;

  v_restrictions := p_payload->'restrictions';
  if v_restrictions is not null and jsonb_typeof(v_restrictions) <> 'null' then
    if jsonb_typeof(v_restrictions) <> 'object' then
      return jsonb_build_object('ok', false, 'code', 'invalid_restrictions');
    end if;
    if exists (
      select 1 from jsonb_object_keys(v_restrictions) as k
      where k not in ('diet', 'exclude_allergens', 'vegetarian_only')
    ) then
      return jsonb_build_object('ok', false, 'code', 'invalid_restrictions');
    end if;
    if v_restrictions ? 'diet' and jsonb_typeof(v_restrictions->'diet') <> 'null' then
      if jsonb_typeof(v_restrictions->'diet') <> 'string'
         or (v_restrictions->>'diet') not in ('veg', 'jain', 'eggetarian', 'nonveg') then
        return jsonb_build_object('ok', false, 'code', 'invalid_restrictions');
      end if;
      v_req_diet := (v_restrictions->>'diet')::public.diet_type;
    end if;
    if v_restrictions ? 'vegetarian_only'
       and jsonb_typeof(v_restrictions->'vegetarian_only') <> 'null' then
      if jsonb_typeof(v_restrictions->'vegetarian_only') <> 'boolean' then
        return jsonb_build_object('ok', false, 'code', 'invalid_restrictions');
      end if;
      v_req_veg := (v_restrictions->>'vegetarian_only')::boolean;
    end if;
    if v_restrictions ? 'exclude_allergens'
       and jsonb_typeof(v_restrictions->'exclude_allergens') <> 'null' then
      if jsonb_typeof(v_restrictions->'exclude_allergens') <> 'array'
         or jsonb_array_length(v_restrictions->'exclude_allergens') > 20 then
        return jsonb_build_object('ok', false, 'code', 'invalid_restrictions');
      end if;
      if exists (
        select 1 from jsonb_array_elements(v_restrictions->'exclude_allergens') as e
        where jsonb_typeof(e) <> 'string'
           or char_length(e #>> '{}') not between 1 and 50
      ) then
        return jsonb_build_object('ok', false, 'code', 'invalid_restrictions');
      end if;
      select coalesce(array_agg(e #>> '{}'), '{}'::text[])
        into v_req_allergens
      from jsonb_array_elements(v_restrictions->'exclude_allergens') as e;
      v_req_allergens := public.normalize_allergens(v_req_allergens);
      if not public.allergens_are_valid(v_req_allergens) then
        return jsonb_build_object('ok', false, 'code', 'invalid_restrictions');
      end if;
    end if;
  end if;

  select * into v_cart
  from public.carts c
  where c.user_id = v_user
  for update;
  v_exists := found;

  if v_exists then
    if v_expected <> v_cart.version then
      return jsonb_build_object('ok', false, 'code', 'version_conflict', 'current_version', v_cart.version);
    end if;
  else
    if v_expected <> 0 then
      return jsonb_build_object('ok', false, 'code', 'version_conflict', 'current_version', 0);
    end if;
  end if;

  select p.diet, p.allergens, p.city
    into v_profile
  from public.profiles p
  where p.id = v_user
  for share;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'profile_not_found');
  end if;
  if v_operation in ('add', 'swap') then
    if v_profile.diet is null then
      return jsonb_build_object('ok', false, 'code', 'profile_incomplete', 'missing_fields', jsonb_build_array('diet'));
    end if;
    if v_profile.city is null or btrim(v_profile.city) = '' then
      return jsonb_build_object('ok', false, 'code', 'profile_incomplete', 'missing_fields', jsonb_build_array('city'));
    end if;
  end if;

  if v_exists then
    v_new_restaurant := v_cart.restaurant_id;
    v_new_diet := v_cart.request_diet;
    v_new_allergens := v_cart.request_allergens;
    v_new_veg := v_cart.request_vegetarian_only;
    v_new_budget := v_cart.explicit_budget_inr;
    select coalesce(jsonb_object_agg(ci.dish_id, ci.quantity), '{}'::jsonb)
      into v_items
    from public.cart_items ci
    where ci.cart_id = v_cart.id;
  else
    v_new_restaurant := null;
    v_new_diet := null;
    v_new_allergens := '{}'::text[];
    v_new_veg := false;
    v_new_budget := null;
    v_items := '{}'::jsonb;
  end if;

  if v_req_diet is not null then
    if v_new_diet is null then
      v_new_diet := v_req_diet;
    elsif (
      case v_req_diet
        when 'nonveg' then 0 when 'eggetarian' then 1 when 'veg' then 2 when 'jain' then 3
      end
    ) > (
      case v_new_diet
        when 'nonveg' then 0 when 'eggetarian' then 1 when 'veg' then 2 when 'jain' then 3
      end
    ) then
      v_new_diet := v_req_diet;
    end if;
  end if;
  if v_req_veg is true then
    v_new_veg := true;
  end if;
  if cardinality(v_req_allergens) > 0 then
    v_new_allergens := public.normalize_allergens(v_new_allergens || v_req_allergens);
    if cardinality(v_new_allergens) > 20 or not public.allergens_are_valid(v_new_allergens) then
      return jsonb_build_object('ok', false, 'code', 'invalid_restrictions');
    end if;
  end if;
  if v_has_budget then
    v_new_budget := v_budget;
  end if;

  if v_operation in ('add', 'set_quantity', 'remove', 'swap') then
    select d.id as dish_id, d.restaurant_id, d.veg_type, d.jain_friendly,
           d.allergens, d.price_inr, r.is_open as restaurant_is_open,
           r.city_normalized
      into v_dish
    from public.dishes d
    join public.restaurants r on r.id = d.restaurant_id
    where d.id = v_dish_id
    for share of d, r;
    if not found then
      if v_operation in ('set_quantity', 'remove') then
        return jsonb_build_object('ok', false, 'code', 'item_not_found');
      end if;
      return jsonb_build_object('ok', false, 'code', 'dish_not_found');
    end if;
  end if;

  v_city := regexp_replace(lower(btrim(coalesce(v_profile.city, ''))), '[[:space:]]+', ' ', 'g');

  if v_operation = 'add' then
    if v_new_restaurant is not null and v_new_restaurant <> v_dish.restaurant_id then
      return jsonb_build_object('ok', false, 'code', 'restaurant_conflict');
    end if;
    if not v_dish.restaurant_is_open then
      return jsonb_build_object('ok', false, 'code', 'restaurant_closed');
    end if;
    if v_city <> v_dish.city_normalized then
      return jsonb_build_object('ok', false, 'code', 'out_of_city');
    end if;
    if not public.cart_dish_is_safe(
      v_dish.veg_type, v_dish.jain_friendly, v_dish.allergens,
      v_profile.diet, v_profile.allergens, v_new_diet, v_new_allergens, v_new_veg
    ) then
      return jsonb_build_object('ok', false, 'code', 'unsafe_dish');
    end if;
    v_new_restaurant := v_dish.restaurant_id;
    v_new_qty := coalesce((v_items->>v_dish_id)::integer, 0) + v_quantity;
    if v_new_qty > 99 then
      return jsonb_build_object('ok', false, 'code', 'quantity_limit_exceeded');
    end if;
    v_items := jsonb_set(v_items, array[v_dish_id], to_jsonb(v_new_qty), true);
  elsif v_operation = 'swap' then
    if not v_dish.restaurant_is_open then
      return jsonb_build_object('ok', false, 'code', 'restaurant_closed');
    end if;
    if v_city <> v_dish.city_normalized then
      return jsonb_build_object('ok', false, 'code', 'out_of_city');
    end if;
    if not public.cart_dish_is_safe(
      v_dish.veg_type, v_dish.jain_friendly, v_dish.allergens,
      v_profile.diet, v_profile.allergens, v_new_diet, v_new_allergens, v_new_veg
    ) then
      return jsonb_build_object('ok', false, 'code', 'unsafe_dish');
    end if;
    v_new_restaurant := v_dish.restaurant_id;
    v_items := jsonb_build_object(v_dish_id, v_quantity);
  elsif v_operation = 'set_quantity' then
    if not (v_items ? v_dish_id) then
      return jsonb_build_object('ok', false, 'code', 'item_not_found');
    end if;
    if not v_dish.restaurant_is_open then
      return jsonb_build_object('ok', false, 'code', 'restaurant_closed');
    end if;
    if v_city <> v_dish.city_normalized then
      return jsonb_build_object('ok', false, 'code', 'out_of_city');
    end if;
    if not public.cart_dish_is_safe(
      v_dish.veg_type, v_dish.jain_friendly, v_dish.allergens,
      v_profile.diet, v_profile.allergens, v_new_diet, v_new_allergens, v_new_veg
    ) then
      return jsonb_build_object('ok', false, 'code', 'unsafe_dish');
    end if;
    v_items := jsonb_set(v_items, array[v_dish_id], to_jsonb(v_quantity), true);
  elsif v_operation = 'remove' then
    if not (v_items ? v_dish_id) then
      return jsonb_build_object('ok', false, 'code', 'item_not_found');
    end if;
    v_items := v_items - v_dish_id;
    if v_items = '{}'::jsonb then
      v_new_restaurant := null;
    end if;
  elsif v_operation = 'clear' then
    -- Clear starts a new request. The separate profile still applies.
    v_items := '{}'::jsonb;
    v_new_restaurant := null;
    v_new_diet := null;
    v_new_allergens := '{}'::text[];
    v_new_veg := false;
    v_new_budget := null;
  end if;

  select coalesce(sum((e.value)::integer), 0)
    into v_total_units
  from jsonb_each_text(v_items) as e;
  if v_total_units > 200 then
    return jsonb_build_object('ok', false, 'code', 'quantity_limit_exceeded');
  end if;

  select coalesce(sum((e.value)::integer * d.price_inr), 0)
    into v_total
  from jsonb_each_text(v_items) as e
  join public.dishes d on d.id = e.key;
  if (select count(*) from jsonb_object_keys(v_items)) <> (
    select count(*) from jsonb_each_text(v_items) as e
    join public.dishes d on d.id = e.key
  ) then
    return jsonb_build_object('ok', false, 'code', 'dish_not_found');
  end if;

  v_cap := v_new_budget;
  -- Price increases must not prevent removal of individual items.
  if v_operation <> 'remove' and v_cap is not null and v_total > v_cap then
    return jsonb_build_object('ok', false, 'code', 'budget_exceeded', 'cap_inr', v_cap);
  end if;

  if (not v_exists) and (
    v_operation = 'clear'
    or (v_operation = 'set_budget' and v_new_budget is null
        and v_new_diet is null and cardinality(v_new_allergens) = 0 and not v_new_veg)
  ) then
    v_state := jsonb_build_object(
      'cart_id', null,
      'restaurant_id', null,
      'version', 0,
      'explicit_budget_inr', null,
      'request_diet', null,
      'request_allergens', '[]'::jsonb,
      'request_vegetarian_only', false,
      'items', '[]'::jsonb
    );
    if p_idempotency_key is not null then
      insert into public.cart_mutations (user_id, idempotency_key, operation, request_hash, state)
      values (v_user, p_idempotency_key, v_operation, p_request_hash, v_state)
      on conflict do nothing;
    end if;
    return jsonb_build_object('ok', true, 'replayed', false, 'state', v_state);
  end if;

  if v_operation in ('remove', 'set_quantity') and not v_exists then
    return jsonb_build_object('ok', false, 'code', 'item_not_found');
  end if;

  if v_exists then
    update public.carts
    set restaurant_id = v_new_restaurant,
        explicit_budget_inr = v_new_budget,
        request_diet = v_new_diet,
        request_allergens = v_new_allergens,
        request_vegetarian_only = v_new_veg,
        version = v_cart.version + 1,
        updated_at = now()
    where id = v_cart.id
    returning * into v_cart;
  else
    insert into public.carts (
      user_id, restaurant_id, explicit_budget_inr, request_diet,
      request_allergens, request_vegetarian_only, version
    ) values (
      v_user, v_new_restaurant, v_new_budget, v_new_diet,
      v_new_allergens, v_new_veg, 1
    )
    on conflict (user_id) do nothing
    returning * into v_cart;
    if not found then
      return jsonb_build_object(
        'ok', false, 'code', 'version_conflict',
        'current_version', (select c.version from public.carts c where c.user_id = v_user)
      );
    end if;
  end if;

  delete from public.cart_items ci where ci.cart_id = v_cart.id;
  if v_items <> '{}'::jsonb then
    insert into public.cart_items (cart_id, user_id, dish_id, quantity)
    select v_cart.id, v_user, e.key, (e.value)::integer
    from jsonb_each_text(v_items) as e;
  end if;

  v_state := jsonb_build_object(
    'cart_id', v_cart.id,
    'restaurant_id', v_cart.restaurant_id,
    'version', v_cart.version,
    'explicit_budget_inr', v_cart.explicit_budget_inr,
    'request_diet', v_cart.request_diet,
    'request_allergens', to_jsonb(v_cart.request_allergens),
    'request_vegetarian_only', v_cart.request_vegetarian_only,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('dish_id', ci.dish_id, 'quantity', ci.quantity) order by ci.dish_id)
      from public.cart_items ci
      where ci.cart_id = v_cart.id
    ), '[]'::jsonb)
  );

  if p_idempotency_key is not null then
    insert into public.cart_mutations (user_id, idempotency_key, operation, request_hash, state)
    values (v_user, p_idempotency_key, v_operation, p_request_hash, v_state);
  end if;

  return jsonb_build_object('ok', true, 'replayed', false, 'state', v_state);
end;
$$;

revoke all on function public.apply_cart_mutation(text, jsonb, text, text)
  from public, anon, authenticated;
grant execute on function public.apply_cart_mutation(text, jsonb, text, text)
  to authenticated;
