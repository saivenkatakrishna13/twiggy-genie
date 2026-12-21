-- Repeatable ownership test for public.profiles.
-- Run only on a disposable Supabase database that has the Task 01 migration:
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/profiles_rls.sql
-- The script runs in one transaction and rolls everything back.

\set ON_ERROR_STOP on

begin;

-- Trigger fixtures. All values are fake and local to this transaction.
insert into auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
values
  (
    '00000000-0000-0000-0000-000000000000',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'authenticated',
    'authenticated',
    'user-a@example.test',
    '',
    now(),
    '{"provider":"email","providers":["email"]}',
    '{}',
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'authenticated',
    'authenticated',
    'user-b@example.test',
    '',
    now(),
    '{"provider":"email","providers":["email"]}',
    '{}',
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'authenticated',
    'authenticated',
    'user-c@example.test',
    '',
    now(),
    '{"provider":"email","providers":["email"]}',
    '{}',
    now(),
    now()
  );

-- The signup trigger must create empty profiles and must not assume a diet.
do $$
begin
  if (
    select count(*)
    from public.profiles
    where id in (
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    )
  ) <> 2 then
    raise exception 'FAIL: signup trigger did not create profiles';
  end if;

  if exists (
    select 1
    from public.profiles
    where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
      and (
        city is not null
        or address is not null
        or diet is not null
        or default_budget_inr is not null
        or allergens <> '{}'::text[]
      )
  ) then
    raise exception 'FAIL: new profile is not incomplete by default';
  end if;
end;
$$;

-- User C exists as an auth user, but has no profile row. This lets user A try
-- to create a row for another user id.
delete from public.profiles where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

-- Seed user B with an allergen list that needs normalization.
update public.profiles
set
  city = 'Pune',
  address = 'B secret address',
  diet = 'veg',
  allergens = array['Nuts', 'dairy', 'nuts'],
  default_budget_inr = 500
where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

do $$
begin
  if (
    select allergens
    from public.profiles
    where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  ) <> array['dairy', 'nuts'] then
    raise exception 'FAIL: allergens were not normalized';
  end if;
end;
$$;

-- Become user A through the same JWT claims that Supabase reads.
select set_config(
  'request.jwt.claims',
  '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}',
  true
);
select set_config(
  'request.jwt.claim.sub',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  true
);
set local role authenticated;

do $$
declare
  visible integer;
  affected integer;
begin
  -- A cannot read B.
  select count(*) into visible
  from public.profiles
  where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  if visible <> 0 then
    raise exception 'FAIL: user A can read user B profile';
  end if;

  -- A can read own row.
  select count(*) into visible
  from public.profiles
  where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  if visible <> 1 then
    raise exception 'FAIL: user A cannot read own profile';
  end if;

  -- A cannot edit B. RLS filters the row out, so zero rows are affected.
  update public.profiles
  set city = 'Hacked'
  where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  get diagnostics affected = row_count;
  if affected <> 0 then
    raise exception 'FAIL: user A updated user B profile';
  end if;

  -- A cannot insert a profile for another user id.
  begin
    insert into public.profiles (id, city)
    values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Delhi');
    raise exception 'FAIL: user A inserted a profile for user C';
  exception
    when insufficient_privilege then null;
  end;

  -- A cannot move own row to another user id (new-row ownership check).
  begin
    update public.profiles
    set id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    raise exception 'FAIL: user A moved own profile to user C id';
  exception
    when insufficient_privilege then null;
  end;

  -- A can update own row, and allergens normalize again.
  update public.profiles
  set
    city = 'Mumbai',
    address = null,
    diet = 'jain',
    allergens = array[E'\t Peanut \n'],
    default_budget_inr = 750
  where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'FAIL: user A cannot update own profile';
  end if;

  -- Match the API's partial upsert on an existing row.
  insert into public.profiles (id, city)
  values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Mumbai')
  on conflict (id) do update set city = excluded.city;

  begin
    update public.profiles set allergens = array_fill('nuts'::text, array[21]);
    raise exception 'FAIL: more than 20 raw allergens allowed';
  exception when check_violation then null;
  end;
  begin
    update public.profiles set allergens = array[E'\t'];
    raise exception 'FAIL: blank allergen allowed';
  exception when check_violation then null;
  end;
  begin
    delete from public.profiles;
    raise exception 'FAIL: user can delete own profile';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- Check stored state as the table owner.
reset role;

do $$
begin
  if (
    select city
    from public.profiles
    where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  ) <> 'Pune' or (
    select address
    from public.profiles
    where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  ) <> 'B secret address' then
    raise exception 'FAIL: user B profile changed';
  end if;

  if (
    select city
    from public.profiles
    where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  ) <> 'Mumbai' or (
    select allergens
    from public.profiles
    where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  ) <> array['peanut'] then
    raise exception 'FAIL: user A own update was not stored';
  end if;

  if exists (
    select 1
    from public.profiles
    where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  ) then
    raise exception 'FAIL: user C profile exists';
  end if;
end;
$$;

-- Anonymous callers have no table permission and no policy.
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select set_config('request.jwt.claim.sub', '', true);
set local role anon;

do $$
begin
  begin
    perform 1 from public.profiles;
    raise exception 'FAIL: anonymous user read profiles';
  exception
    when insufficient_privilege then null;
  end;

  begin
    update public.profiles
    set city = 'Hacked'
    where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    raise exception 'FAIL: anonymous user updated profiles';
  exception
    when insufficient_privilege then null;
  end;
end;
$$;

reset role;
delete from auth.users where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
do $$
begin
  if exists (select 1 from public.profiles where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') then
    raise exception 'FAIL: deleting auth user did not remove profile';
  end if;
end;
$$;
rollback;

\echo 'profiles RLS test passed'
