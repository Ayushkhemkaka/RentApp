-- Rent Tracker: core schema (build steps 1-2 plus the ledger tables).
-- Money is stored as bigint paise. RLS is enabled on every table.

create extension if not exists postgis;

-- ---------- enums ----------
create type kyc_status as enum ('none', 'pending', 'verified', 'rejected');
create type property_category as enum ('residential', 'commercial', 'agricultural');
create type property_type as enum (
  '1rk', 'studio', '1bhk', '2bhk', '3bhk_plus', 'independent_house', 'pg_room',
  'shop', 'office', 'warehouse', 'godown', 'parking', 'open_land',
  'agricultural_land', 'garden', 'other'
);
create type property_status as enum ('vacant', 'occupied', 'under_notice');
create type area_unit as enum ('sqft', 'acre');
create type furnishing as enum ('unfurnished', 'semi', 'full');
create type tenancy_status as enum (
  'invited', 'kyc_pending', 'terms_draft', 'awaiting_acceptance',
  'active', 'notice_given', 'settlement', 'closed'
);
create type charge_type as enum (
  'deposit', 'rent', 'electricity', 'water', 'maintenance', 'late_fee', 'damage', 'other'
);
create type payment_method as enum ('razorpay', 'upi', 'cash', 'bank');
create type payment_status as enum ('pending', 'confirmed', 'rejected');

-- ---------- profiles ----------
create table profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '',
  phone text,
  email text,
  roles text[] not null default '{}' check (roles <@ array['landlord', 'tenant']),
  upi_vpa text,
  kyc_status kyc_status not null default 'none',
  kyc_method text,
  masked_id text check (masked_id is null or masked_id ~ '^X{8}[0-9]{4}$'),
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'name', ''));
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- ---------- properties ----------
create table properties (
  id uuid primary key default gen_random_uuid(),
  landlord_id uuid not null references profiles (id) on delete cascade,
  title text not null,
  category property_category not null,
  type property_type not null,
  address text not null default '',
  locality text not null default '',
  city text not null default '',
  state text not null default '',
  location geography(Point, 4326),
  lat double precision generated always as (st_y(location::geometry)) stored,
  lng double precision generated always as (st_x(location::geometry)) stored,
  area numeric,
  area_unit area_unit not null default 'sqft',
  furnishing furnishing,
  amenities jsonb not null default '[]',
  description text not null default '',
  expected_rent bigint check (expected_rent >= 0),
  expected_deposit bigint check (expected_deposit >= 0),
  status property_status not null default 'vacant',
  listed_publicly boolean not null default false,
  created_at timestamptz not null default now()
);
create index properties_landlord_idx on properties (landlord_id);
create index properties_location_idx on properties using gist (location);

create table property_photos (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references properties (id) on delete cascade,
  storage_path text not null,
  sort_order int not null default 0
);

-- ---------- tenancies ----------
create table tenancies (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references properties (id) on delete cascade,
  tenant_id uuid references profiles (id),
  invite_contact text not null,
  status tenancy_status not null default 'invited',
  start_date date,
  end_date date,
  terms_version int not null default 0,
  created_at timestamptz not null default now()
);
create index tenancies_property_idx on tenancies (property_id);
create index tenancies_tenant_idx on tenancies (tenant_id);

create table tenancy_terms (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references tenancies (id) on delete cascade,
  version int not null,
  monthly_rent bigint not null check (monthly_rent >= 0),
  due_day int not null check (due_day between 1 and 28),
  security_deposit bigint not null default 0,
  maintenance bigint not null default 0,
  electricity_rule jsonb not null default '{"kind":"actual"}',
  water_rule jsonb not null default '{"kind":"actual"}',
  late_fee bigint not null default 0,
  notice_period_days int not null default 30,
  lock_in_months int not null default 0,
  escalation_pct numeric not null default 0,
  custom_clauses text[] not null default '{}',
  accepted_by_tenant_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenancy_id, version)
);

create table charges (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references tenancies (id) on delete cascade,
  type charge_type not null,
  period date,
  amount bigint not null check (amount > 0),
  due_date date not null,
  description text not null default '',
  created_at timestamptz not null default now()
);
-- idempotency for the monthly cron job
create unique index charges_period_uniq on charges (tenancy_id, period, type)
  where period is not null and type in ('rent', 'maintenance');

create table payments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid unique, -- offline replay de-duplication
  tenancy_id uuid not null references tenancies (id) on delete cascade,
  amount bigint not null check (amount > 0),
  method payment_method not null,
  paid_on date not null default current_date,
  razorpay_order_id text,
  razorpay_payment_id text,
  reference text,
  screenshot_path text,
  status payment_status not null default 'pending',
  reviewed_by uuid references profiles (id),
  note text,
  created_at timestamptz not null default now()
);

-- ---------- access helpers ----------
create function is_landlord_of_property(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from properties where id = p and landlord_id = auth.uid())
$$;

create function is_party_to_tenancy(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from tenancies tn join properties p on p.id = tn.property_id
    where tn.id = t and (tn.tenant_id = auth.uid() or p.landlord_id = auth.uid())
  )
$$;

create function is_landlord_of_tenancy(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from tenancies tn join properties p on p.id = tn.property_id
    where tn.id = t and p.landlord_id = auth.uid()
  )
$$;

-- ---------- RLS ----------
alter table profiles enable row level security;
alter table properties enable row level security;
alter table property_photos enable row level security;
alter table tenancies enable row level security;
alter table tenancy_terms enable row level security;
alter table charges enable row level security;
alter table payments enable row level security;

create policy "own profile" on profiles for select using (id = auth.uid());
create policy "counterparty profile" on profiles for select using (
  exists (
    select 1 from tenancies tn join properties p on p.id = tn.property_id
    where (tn.tenant_id = profiles.id and p.landlord_id = auth.uid())
       or (p.landlord_id = profiles.id and tn.tenant_id = auth.uid())
  )
);
create policy "update own profile" on profiles for update using (id = auth.uid())
  with check (id = auth.uid());
-- KYC fields are only written by trusted server code (security definer RPCs):
-- users may update only these columns of their own row.
revoke update on profiles from anon, authenticated;
grant update (name, phone, roles, upi_vpa) on profiles to authenticated;

create policy "landlord manages properties" on properties for all
  using (landlord_id = auth.uid()) with check (landlord_id = auth.uid());
create policy "tenant reads rented property" on properties for select using (
  exists (select 1 from tenancies where property_id = properties.id and tenant_id = auth.uid())
);
-- Public listings go through the nearby_properties() RPC, which hides the exact address.

create policy "photos follow property" on property_photos for all
  using (is_landlord_of_property(property_id)) with check (is_landlord_of_property(property_id));
create policy "tenant sees photos" on property_photos for select using (
  exists (select 1 from tenancies where property_id = property_photos.property_id and tenant_id = auth.uid())
);

create policy "parties read tenancy" on tenancies for select using (is_party_to_tenancy(id));
create policy "landlord creates tenancy" on tenancies for insert
  with check (is_landlord_of_property(property_id));
-- status changes go through RPCs

create policy "parties read terms" on tenancy_terms for select using (is_party_to_tenancy(tenancy_id));
create policy "landlord writes terms" on tenancy_terms for insert
  with check (is_landlord_of_tenancy(tenancy_id));

create policy "parties read charges" on charges for select using (is_party_to_tenancy(tenancy_id));
create policy "landlord writes charges" on charges for insert
  with check (is_landlord_of_tenancy(tenancy_id));

create policy "parties read payments" on payments for select using (is_party_to_tenancy(tenancy_id));
create policy "party records pending payment" on payments for insert
  with check (is_party_to_tenancy(tenancy_id) and status = 'pending' and reviewed_by is null);

-- ---------- RPCs ----------
create function confirm_payment(payment_id uuid, approve boolean, review_note text default null)
returns payments language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  select * into p from payments where id = payment_id for update;
  if p is null or not is_landlord_of_tenancy(p.tenancy_id) then
    raise exception 'not allowed';
  end if;
  if p.status <> 'pending' then raise exception 'payment already reviewed'; end if;
  update payments
     set status = case when approve then 'confirmed'::payment_status else 'rejected' end,
         reviewed_by = auth.uid(), note = coalesce(review_note, note)
   where id = payment_id returning * into p;
  return p;
end $$;

create function nearby_properties(
  lat double precision, lng double precision, radius_km double precision default 5,
  p_type property_type default null, min_rent bigint default null, max_rent bigint default null
) returns table (
  id uuid, title text, type property_type, category property_category, locality text,
  city text, expected_rent bigint, distance_km double precision
) language sql stable security definer set search_path = public as $$
  select p.id, p.title, p.type, p.category, p.locality, p.city, p.expected_rent,
         st_distance(p.location, st_makepoint(lng, lat)::geography) / 1000
    from properties p
   where p.status = 'vacant' and p.listed_publicly and p.location is not null
     and st_dwithin(p.location, st_makepoint(lng, lat)::geography, radius_km * 1000)
     and (p_type is null or p.type = p_type)
     and (min_rent is null or p.expected_rent >= min_rent)
     and (max_rent is null or p.expected_rent <= max_rent)
   order by 8
$$;

-- ---------- storage ----------
insert into storage.buckets (id, name, public) values
  ('property-photos', 'property-photos', true),
  ('payments', 'payments', false)
on conflict do nothing;

-- object paths: <landlord uid>/<property id>/<file>
create policy "landlord uploads photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'property-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "landlord deletes photos" on storage.objects for delete to authenticated
  using (bucket_id = 'property-photos' and (storage.foldername(name))[1] = auth.uid()::text);
-- payment proofs: <tenancy id>/<file>
create policy "party uploads proof" on storage.objects for insert to authenticated
  with check (bucket_id = 'payments' and is_party_to_tenancy(((storage.foldername(name))[1])::uuid));
create policy "party reads proof" on storage.objects for select to authenticated
  using (bucket_id = 'payments' and is_party_to_tenancy(((storage.foldername(name))[1])::uuid));
