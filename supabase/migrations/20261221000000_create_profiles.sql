-- Task 01: account profiles with ownership enforced by row-level security.
--
-- The profiles table is keyed by auth.users.id and is deleted with the user.
-- city, address, diet and default_budget_inr are nullable so onboarding can
-- stop early without silently assuming a diet.
-- Future evaluation users can omit an address: insert a profile with
-- address = null and fill it later. Checkout can require an address when it
-- needs one.

create type public.diet_type as enum ('veg', 'jain', 'eggetarian', 'nonveg');

-- Normalize an allergen list the same way the API schema does:
-- trim, lowercase, remove duplicates and sort. Null elements stay in place
-- so the validity check below rejects them instead of dropping them.
create function public.normalize_allergens(items text[])
returns text[]
language sql
immutable
strict
set search_path = ''
as $$
  select coalesce(array_agg(distinct normalized order by normalized), '{}'::text[])
  from (
    select lower(regexp_replace(item, '^[[:space:]]+|[[:space:]]+$', '', 'g')) as normalized
    from unnest(items) as item
  ) as normalized_items;
$$;

create function public.allergens_are_valid(items text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select
    coalesce(cardinality(items), 0) <= 20
    and coalesce(
      (
        select bool_and(item is not null and char_length(item) between 1 and 50)
        from unnest(items) as item
      ),
      true
    );
$$;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  city text,
  address text,
  diet public.diet_type,
  allergens text[] not null default '{}'::text[],
  default_budget_inr integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_city_valid check (
    city is null or (city !~ '^[[:space:]]|[[:space:]]$' and char_length(city) between 1 and 100)
  ),
  constraint profiles_address_valid check (
    address is null or (address !~ '^[[:space:]]|[[:space:]]$' and char_length(address) between 1 and 500)
  ),
  constraint profiles_budget_valid check (
    default_budget_inr is null or default_budget_inr between 1 and 100000
  ),
  constraint profiles_allergens_valid check (
    allergens = public.normalize_allergens(allergens)
    and public.allergens_are_valid(allergens)
  )
);

-- Keep stored allergens normalized even when a client writes directly to the
-- database API. The check constraint above remains the final guard.
create function public.normalize_profile_allergens()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if cardinality(new.allergens) > 20 or array_ndims(new.allergens) > 1 then
    raise check_violation using message = 'Invalid allergen list';
  end if;
  new.allergens := public.normalize_allergens(new.allergens);
  return new;
end;
$$;

create trigger profiles_normalize_allergens
before insert or update of allergens on public.profiles
for each row
execute function public.normalize_profile_allergens();

create function public.set_profile_timestamps()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_set_timestamps
before update on public.profiles
for each row
execute function public.set_profile_timestamps();

-- Create an empty profile for every new auth user. Address and diet stay null.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id)
  values (new.id)
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.normalize_profile_allergens() from public, anon, authenticated;
revoke all on function public.set_profile_timestamps() from public, anon, authenticated;

create trigger on_auth_user_created
after insert on auth.users
for each row
execute function public.handle_new_user();

-- Row-level security: one row per user, visible and writable only by that user.
alter table public.profiles enable row level security;

-- Start from no table privileges, then grant only what signed-in users need.
-- There is no delete grant: deletion happens only with auth.users cascade.
revoke all on table public.profiles from public, anon, authenticated;
grant select, insert, update on table public.profiles to authenticated;

create policy "profiles_select_own"
on public.profiles
for select
to authenticated
using ((select auth.uid()) = id);

create policy "profiles_insert_own"
on public.profiles
for insert
to authenticated
with check ((select auth.uid()) = id);

create policy "profiles_update_own"
on public.profiles
for update
to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);
