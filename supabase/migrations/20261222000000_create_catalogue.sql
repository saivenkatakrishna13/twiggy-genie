-- Task 03: official Twiggy catalogue (restaurants and dishes).
--
-- Catalogue data is read-only for signed-in application users. Only the
-- database owner (used by the offline import script) can write rows.
-- Raw restaurant descriptions stay in the table for admin use but are never
-- selected by model-facing services.

create type public.dish_veg_type as enum ('veg', 'egg', 'nonveg');

create table public.restaurants (
  id text primary key,
  name text not null,
  city text not null,
  city_normalized text not null,
  cuisine text not null,
  description text not null default '',
  lat double precision not null,
  lng double precision not null,
  rating double precision not null,
  open_hours text not null,
  is_open boolean not null,
  price_band smallint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint restaurants_id_valid check (
    id = btrim(id) and char_length(id) between 1 and 32
  ),
  constraint restaurants_name_valid check (
    name !~ '^[[:space:]]' and name !~ '[[:space:]]$' and char_length(name) between 1 and 200
  ),
  constraint restaurants_city_valid check (
    city !~ '^[[:space:]]' and city !~ '[[:space:]]$' and char_length(city) between 1 and 100
  ),
  constraint restaurants_city_normalized_valid check (
    city_normalized !~ '^[[:space:]]' and city_normalized !~ '[[:space:]]$'
    and char_length(city_normalized) between 1 and 100
  ),
  constraint restaurants_cuisine_valid check (
    cuisine !~ '^[[:space:]]' and cuisine !~ '[[:space:]]$' and char_length(cuisine) between 1 and 100
  ),
  constraint restaurants_description_valid check (
    char_length(description) <= 2000
  ),
  constraint restaurants_coordinates_valid check (
    lat between -90 and 90 and lng between -180 and 180
  ),
  constraint restaurants_rating_valid check (
    rating >= 0 and rating <= 5
  ),
  constraint restaurants_open_hours_valid check (
    open_hours ~ '^([01][0-9]|2[0-3]):[0-5][0-9]-([01][0-9]|2[0-3]):[0-5][0-9]$'
    and split_part(open_hours, '-', 1) <> split_part(open_hours, '-', 2)
  ),
  constraint restaurants_price_band_valid check (
    price_band between 1 and 4
  )
);

create table public.dishes (
  id text primary key,
  restaurant_id text not null references public.restaurants (id) on delete restrict,
  name text not null,
  veg_type public.dish_veg_type not null,
  jain_friendly boolean not null,
  spice_level smallint not null,
  allergens text[] not null default '{}'::text[],
  price_inr integer not null,
  prep_minutes integer not null,
  rating double precision not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dishes_id_valid check (
    id = btrim(id) and char_length(id) between 1 and 32
  ),
  constraint dishes_name_valid check (
    name !~ '^[[:space:]]' and name !~ '[[:space:]]$' and char_length(name) between 1 and 200
  ),
  constraint dishes_spice_level_valid check (
    spice_level between 0 and 5
  ),
  constraint dishes_allergens_valid check (
    (array_ndims(allergens) is null or array_ndims(allergens) = 1)
    and cardinality(allergens) <= 7
    and allergens <@ array['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut']::text[]
  ),
  constraint dishes_price_valid check (
    price_inr between 1 and 100000
  ),
  constraint dishes_prep_minutes_valid check (
    prep_minutes between 0 and 300
  ),
  constraint dishes_rating_valid check (
    rating >= 0 and rating <= 5
  )
);

create index restaurants_city_open_idx on public.restaurants (city_normalized, is_open);
create index dishes_restaurant_id_price_idx on public.dishes (restaurant_id, price_inr);

-- Least privilege: catalogues are readable by signed-in users only.
-- No insert, update or delete grant exists for application roles.
alter table public.restaurants enable row level security;
alter table public.dishes enable row level security;

revoke all on table public.restaurants from public, anon, authenticated;
revoke all on table public.dishes from public, anon, authenticated;

-- The profile trigger and CHECK run with the signed-in user’s permissions.
-- These pure validators have no table access.
revoke all on function public.normalize_allergens(text[]) from public, anon, authenticated;
revoke all on function public.allergens_are_valid(text[]) from public, anon, authenticated;
grant execute on function public.normalize_allergens(text[]) to authenticated;
grant execute on function public.allergens_are_valid(text[]) to authenticated;
grant select on table public.restaurants to authenticated;
grant select on table public.dishes to authenticated;

create policy "restaurants_select_authenticated"
on public.restaurants
for select
to authenticated
using (true);

create policy "dishes_select_authenticated"
on public.dishes
for select
to authenticated
using (true);
