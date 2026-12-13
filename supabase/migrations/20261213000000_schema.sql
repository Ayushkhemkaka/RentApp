-- =====================================================================
-- Rent Tracker database schema (PostgreSQL / Supabase), in 3NF.
--
-- Every stored attribute depends on the key, the whole key and nothing
-- but the key. Values that can be derived (property status, current terms
-- version, KYC status, refund, notice shortfall, ...) are NOT stored; they
-- are exposed as PostgREST "computed fields": functions taking a row,
-- e.g. properties.status => status(properties).
--
-- Money is bigint paise. Row Level Security is enabled on every table.
-- Run once on an empty project (SQL Editor or `supabase db push`).
-- =====================================================================

create extension if not exists postgis;
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- =====================================================================
-- 1. Enumerations (closed domains)
-- =====================================================================
create type app_role          as enum ('landlord', 'tenant');
create type kyc_status        as enum ('none', 'pending', 'verified', 'rejected');
create type property_category as enum ('residential', 'commercial', 'agricultural');
create type property_status   as enum ('vacant', 'occupied', 'under_notice');
create type area_unit         as enum ('sqft', 'acre');
create type furnishing        as enum ('unfurnished', 'semi', 'full');
create type tenancy_status    as enum ('invited', 'kyc_pending', 'terms_draft', 'awaiting_acceptance',
                                       'active', 'notice_given', 'settlement', 'closed');
create type utility           as enum ('electricity', 'water');
create type utility_kind      as enum ('actual', 'fixed', 'per_unit', 'included');
create type charge_type       as enum ('deposit', 'rent', 'electricity', 'water', 'maintenance', 'late_fee', 'damage', 'other');
create type payment_method    as enum ('razorpay', 'upi', 'cash', 'bank');
create type payment_status    as enum ('pending', 'confirmed', 'rejected');
create type issue_status      as enum ('open', 'acknowledged', 'in_progress', 'resolved', 'closed');
create type issue_priority    as enum ('low', 'normal', 'urgent');
create type inspection_kind   as enum ('move_in', 'move_out');
create type item_condition    as enum ('good', 'fair', 'damaged', 'missing');

-- =====================================================================
-- 2. Lookup tables (open domains with attributes)
-- =====================================================================
-- type -> category is a functional dependency, so category lives here, not on properties.
create table property_types (
  code     text primary key,
  label    text not null,
  category property_category not null
);
insert into property_types (code, label, category) values
  ('1rk', '1RK', 'residential'), ('studio', 'Studio', 'residential'), ('1bhk', '1BHK', 'residential'),
  ('2bhk', '2BHK', 'residential'), ('3bhk_plus', '3BHK+', 'residential'),
  ('independent_house', 'Independent house', 'residential'), ('pg_room', 'PG room', 'residential'),
  ('shop', 'Shop', 'commercial'), ('office', 'Office', 'commercial'), ('warehouse', 'Warehouse', 'commercial'),
  ('godown', 'Godown', 'commercial'), ('parking', 'Parking', 'commercial'),
  ('open_land', 'Open land', 'agricultural'), ('agricultural_land', 'Agricultural land', 'agricultural'),
  ('garden', 'Garden', 'agricultural'), ('other', 'Other', 'agricultural');

create table amenities (
  code  text primary key,
  label text not null
);
insert into amenities (code, label) values
  ('parking', 'Parking'), ('lift', 'Lift'), ('power_backup', 'Power backup'), ('water_247', '24×7 water'),
  ('security', 'Security'), ('gym', 'Gym'), ('ac', 'Air conditioning'), ('wifi', 'Wi-Fi');

create table issue_categories (
  code  text primary key,
  label text not null
);
insert into issue_categories (code, label) values
  ('plumbing', 'Plumbing'), ('electrical', 'Electrical'), ('appliance', 'Appliance'), ('structural', 'Structural'),
  ('pest', 'Pest'), ('neighbour', 'Neighbour'), ('payment', 'Payment'), ('other', 'Other');

create table expense_categories (
  code  text primary key,
  label text not null
);
insert into expense_categories (code, label) values
  ('repair', 'Repair'), ('property_tax', 'Property tax'), ('society_fee', 'Society fee'), ('insurance', 'Insurance'),
  ('utility', 'Utility'), ('brokerage', 'Brokerage'), ('other', 'Other');

create table document_kinds (
  code  text primary key,
  label text not null
);
insert into document_kinds (code, label) values
  ('agreement', 'Agreement'), ('id', 'ID proof'), ('police_verification', 'Police verification'), ('bill', 'Bill'),
  ('noc', 'NOC'), ('receipt', 'Receipt'), ('other', 'Other');

-- =====================================================================
-- 3. People
-- =====================================================================
-- Email lives in auth.users only (exposed through email(profiles)).
create table profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  name       text not null default '',
  phone      text,
  upi_vpa    text,
  push_token text,
  created_at timestamptz not null default now()
);

create table user_roles (
  user_id uuid not null references profiles (id) on delete cascade,
  role    app_role not null,
  primary key (user_id, role)
);

-- One row per verification attempt; the profile's KYC status is derived from these.
create table kyc_submissions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references profiles (id) on delete cascade,
  method      text not null default 'manual' check (method in ('manual', 'digilocker')),
  id_type     text not null check (id_type in ('aadhaar', 'pan', 'passport', 'dl')),
  id_last4    char(4) not null check (id_last4 ~ '^[0-9]{4}$'),  -- never the full number
  id_doc_path text,
  selfie_path text,
  consent_at  timestamptz not null default now(),
  status      kyc_status not null default 'pending' check (status <> 'none'),
  reviewed_by uuid references profiles (id),
  reviewed_at timestamptz,
  created_at  timestamptz not null default now()
);
create index kyc_submissions_user_idx on kyc_submissions (user_id, created_at desc);

-- =====================================================================
-- 4. Properties
-- =====================================================================
create table properties (
  id               uuid primary key default gen_random_uuid(),
  landlord_id      uuid not null references profiles (id) on delete cascade,
  title            text not null,
  type             text not null references property_types (code),
  address          text not null default '',
  locality         text not null default '',
  city             text not null default '',
  state            text not null default '',
  location         geography(Point, 4326),
  area             numeric check (area > 0),
  area_unit        area_unit not null default 'sqft',
  furnishing       furnishing,
  description      text not null default '',
  expected_rent    bigint check (expected_rent >= 0),
  expected_deposit bigint check (expected_deposit >= 0),
  listed_publicly  boolean not null default false,
  created_at       timestamptz not null default now()
);
create index properties_landlord_idx on properties (landlord_id);
create index properties_location_idx on properties using gist (location);

create table property_amenities (
  property_id uuid not null references properties (id) on delete cascade,
  amenity     text not null references amenities (code),
  primary key (property_id, amenity)
);

create table property_photos (
  id           uuid primary key default gen_random_uuid(),
  property_id  uuid not null references properties (id) on delete cascade,
  storage_path text not null unique,
  sort_order   int not null default 0
);

create table property_members (
  property_id uuid not null references properties (id) on delete cascade,
  user_id     uuid not null references profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (property_id, user_id)
);

-- =====================================================================
-- 5. Tenancies and terms
-- =====================================================================
create table tenancies (
  id             uuid primary key default gen_random_uuid(),
  property_id    uuid not null references properties (id) on delete cascade,
  tenant_id      uuid references profiles (id),
  invite_contact text not null,
  status         tenancy_status not null default 'invited',
  start_date     date,   -- actual start (set on acceptance)
  end_date       date,   -- actual end (set on closure)
  created_at     timestamptz not null default now()
);
create index tenancies_property_idx on tenancies (property_id);
create index tenancies_tenant_idx on tenancies (tenant_id);
-- at most one open tenancy per property
create unique index tenancies_one_open_per_property on tenancies (property_id) where status <> 'closed';

-- Versioned terms; the current version is the highest one.
create table tenancy_terms (
  id                    uuid primary key default gen_random_uuid(),
  tenancy_id            uuid not null references tenancies (id) on delete cascade,
  version               int not null check (version > 0),
  start_date            date,              -- proposed start / date this version takes effect
  monthly_rent          bigint not null check (monthly_rent > 0),
  due_day               int not null check (due_day between 1 and 28),
  security_deposit      bigint not null default 0 check (security_deposit >= 0),
  maintenance           bigint not null default 0 check (maintenance >= 0),
  late_fee              bigint not null default 0 check (late_fee >= 0),
  notice_period_days    int not null default 30 check (notice_period_days >= 0),
  lock_in_months        int not null default 0 check (lock_in_months >= 0),
  escalation_pct        numeric not null default 0 check (escalation_pct between 0 and 50),
  accepted_by_tenant_at timestamptz,
  change_request        text,
  created_at            timestamptz not null default now(),
  unique (tenancy_id, version)
);

create table utility_rules (
  terms_id uuid not null references tenancy_terms (id) on delete cascade,
  utility  utility not null,
  kind     utility_kind not null,
  amount   bigint check (amount >= 0),
  primary key (terms_id, utility),
  check ((kind in ('fixed', 'per_unit')) = (amount is not null))
);

create table terms_clauses (
  terms_id uuid not null references tenancy_terms (id) on delete cascade,
  position int not null,
  body     text not null,
  primary key (terms_id, position)
);

-- =====================================================================
-- 6. Money
-- =====================================================================
create table charges (
  id          uuid primary key default gen_random_uuid(),
  tenancy_id  uuid not null references tenancies (id) on delete cascade,
  type        charge_type not null,
  period      date,         -- first day of the month the charge belongs to (recurring charges)
  amount      bigint not null check (amount > 0),
  due_date    date not null,
  description text not null default '',
  created_at  timestamptz not null default now()
);
create index charges_tenancy_idx on charges (tenancy_id, due_date);
create unique index charges_recurring_uniq on charges (tenancy_id, period, type)
  where period is not null and type in ('rent', 'maintenance', 'late_fee');

create table payments (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid unique,  -- offline replay de-duplication
  tenancy_id          uuid not null references tenancies (id) on delete cascade,
  amount              bigint not null check (amount > 0),
  method              payment_method not null,
  paid_on             date not null default current_date,
  reference           text,
  screenshot_path     text,
  razorpay_link_id    text unique,
  razorpay_payment_id text unique,
  status              payment_status not null default 'pending',
  reviewed_by         uuid references profiles (id),
  note                text,
  created_at          timestamptz not null default now()
);
create index payments_tenancy_idx on payments (tenancy_id);

-- =====================================================================
-- 7. Issues
-- =====================================================================
create table issues (
  id          uuid primary key default gen_random_uuid(),
  tenancy_id  uuid not null references tenancies (id) on delete cascade,
  raised_by   uuid not null references profiles (id),
  category    text not null references issue_categories (code),
  priority    issue_priority not null default 'normal',
  title       text not null,
  description text not null default '',
  status      issue_status not null default 'open',
  created_at  timestamptz not null default now()
);
create index issues_tenancy_idx on issues (tenancy_id);

create table issue_events (
  id         uuid primary key default gen_random_uuid(),
  issue_id   uuid not null references issues (id) on delete cascade,
  author_id  uuid not null default auth.uid() references profiles (id),
  kind       text not null check (kind in ('comment', 'status', 'photo')),
  body       text,
  status     issue_status,
  photo_path text,
  created_at timestamptz not null default now(),
  check ((kind = 'status') = (status is not null)),
  check ((kind = 'photo') = (photo_path is not null))
);
create index issue_events_issue_idx on issue_events (issue_id, created_at);

create table vendors (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default auth.uid() references profiles (id) on delete cascade,
  name       text not null,
  phone      text not null,
  category   text not null references issue_categories (code),
  note       text,
  created_at timestamptz not null default now()
);

-- =====================================================================
-- 8. Move-out
-- =====================================================================
create table move_out_notices (
  tenancy_id           uuid primary key references tenancies (id) on delete cascade,
  given_on             date not null default current_date,
  intended_vacate_date date not null,
  reason               text,
  check (intended_vacate_date >= given_on)
);

-- deposit_held and unpaid_dues are snapshots taken when the settlement was prepared.
create table settlements (
  tenancy_id            uuid primary key references tenancies (id) on delete cascade,
  deposit_held          bigint not null check (deposit_held >= 0),
  unpaid_dues           bigint not null check (unpaid_dues >= 0),
  damages               bigint not null default 0 check (damages >= 0),
  damages_note          text,
  landlord_confirmed_at timestamptz,
  tenant_confirmed_at   timestamptz,
  created_at            timestamptz not null default now()
);

-- =====================================================================
-- 9. Agreements, inspections, documents
-- =====================================================================
create table agreements (
  id                 uuid primary key default gen_random_uuid(),
  terms_id           uuid not null references tenancy_terms (id) on delete cascade,
  template_version   text not null,
  pdf_path           text not null,
  sha256             char(64) not null,
  starts_on          date not null,
  ends_on            date not null check (ends_on > starts_on),
  landlord_signed_at timestamptz,
  landlord_signature text,
  tenant_signed_at   timestamptz,
  tenant_signature   text,
  superseded_at      timestamptz,
  created_at         timestamptz not null default now(),
  check ((landlord_signed_at is null) = (landlord_signature is null)),
  check ((tenant_signed_at is null) = (tenant_signature is null))
);

create table agreement_witnesses (
  agreement_id uuid not null references agreements (id) on delete cascade,
  position     int not null,
  name         text not null,
  address      text not null default '',
  primary key (agreement_id, position)
);

create table inspections (
  id                 uuid primary key default gen_random_uuid(),
  tenancy_id         uuid not null references tenancies (id) on delete cascade,
  kind               inspection_kind not null,
  landlord_signed_at timestamptz,
  tenant_signed_at   timestamptz,
  created_at         timestamptz not null default now(),
  unique (tenancy_id, kind)
);

create table inspection_items (
  id            uuid primary key default gen_random_uuid(),
  inspection_id uuid not null references inspections (id) on delete cascade,
  room          text not null,
  item          text not null,
  condition     item_condition not null default 'good',
  note          text,
  photo_path    text,
  sort_order    int not null default 0
);

create table documents (
  id           uuid primary key default gen_random_uuid(),
  tenancy_id   uuid not null references tenancies (id) on delete cascade,
  uploaded_by  uuid not null default auth.uid() references profiles (id),
  kind         text not null references document_kinds (code),
  title        text not null,
  storage_path text not null,
  created_at   timestamptz not null default now()
);

-- =====================================================================
-- 10. Communication, owner records, ratings
-- =====================================================================
create table messages (
  id         uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references tenancies (id) on delete cascade,
  sender_id  uuid not null default auth.uid() references profiles (id),
  body       text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index messages_tenancy_idx on messages (tenancy_id, created_at);

create table notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references profiles (id) on delete cascade,
  title      text not null,
  body       text not null,
  data       jsonb not null default '{}',  -- deep-link target, opaque to the database
  sent_at    timestamptz,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on notifications (user_id, created_at desc);

create table expenses (
  id          uuid primary key default gen_random_uuid(),
  property_id uuid not null references properties (id) on delete cascade,
  category    text not null references expense_categories (code),
  amount      bigint not null check (amount > 0),
  spent_on    date not null default current_date,
  note        text,
  created_at  timestamptz not null default now()
);

create table ratings (
  tenancy_id uuid not null references tenancies (id) on delete cascade,
  rater_id   uuid not null default auth.uid() references profiles (id),
  ratee_id   uuid not null references profiles (id),
  stars      int not null check (stars between 1 and 5),
  comment    text,
  created_at timestamptz not null default now(),
  primary key (tenancy_id, rater_id),
  check (rater_id <> ratee_id)
);

-- =====================================================================
-- 11. Derived values (computed fields)
-- =====================================================================
create function roles(profiles) returns app_role[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(role order by role), '{}') from user_roles where user_id = $1.id
$$;

create function email(profiles) returns text
language sql stable security definer set search_path = public as $$
  select email::text from auth.users where id = $1.id
$$;

-- verified once => verified; otherwise the latest attempt; otherwise none
create function kyc_status(profiles) returns kyc_status
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select 'verified'::kyc_status from kyc_submissions where user_id = $1.id and status = 'verified' limit 1),
    (select status from kyc_submissions where user_id = $1.id order by created_at desc limit 1),
    'none')
$$;

create function kyc_record(p_user uuid) returns kyc_submissions
language sql stable security definer set search_path = public as $$
  select * from kyc_submissions where user_id = p_user
   order by (status = 'verified') desc, created_at desc limit 1
$$;

create function masked_id(profiles) returns text
language sql stable security definer set search_path = public as $$
  select 'XXXXXXXX' || (kyc_record($1.id)).id_last4
$$;
create function masked_id(kyc_submissions) returns text
language sql immutable as $$ select 'XXXXXXXX' || $1.id_last4 $$;

create function verified_at(profiles) returns timestamptz
language sql stable security definer set search_path = public as $$
  select reviewed_at from kyc_submissions where user_id = $1.id and status = 'verified' order by reviewed_at limit 1
$$;

create function category(properties) returns property_category
language sql stable as $$ select category from public.property_types where code = $1.type $$;

create function lat(properties) returns double precision
language sql immutable as $$ select st_y($1.location::geometry) $$;
create function lng(properties) returns double precision
language sql immutable as $$ select st_x($1.location::geometry) $$;

create function property_status_of(p uuid) returns property_status
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from tenancies where property_id = p and status in ('notice_given', 'settlement')) then 'under_notice'::property_status
    when exists (select 1 from tenancies where property_id = p and status = 'active') then 'occupied'
    else 'vacant' end
$$;
create function status(properties) returns property_status
language sql stable as $$ select public.property_status_of($1.id) $$;

create function current_terms(p_tenancy uuid) returns tenancy_terms
language sql stable security definer set search_path = public as $$
  select * from tenancy_terms where tenancy_id = p_tenancy order by version desc limit 1
$$;
create function terms_version(tenancies) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(max(version), 0) from tenancy_terms where tenancy_id = $1.id
$$;

create function utility_rule_json(p_terms uuid, p_utility utility) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_strip_nulls(jsonb_build_object('kind', kind, 'amount', amount)) from utility_rules
      where terms_id = p_terms and utility = p_utility),
    '{"kind":"actual"}')
$$;
create function electricity_rule(tenancy_terms) returns jsonb
language sql stable as $$ select public.utility_rule_json($1.id, 'electricity') $$;
create function water_rule(tenancy_terms) returns jsonb
language sql stable as $$ select public.utility_rule_json($1.id, 'water') $$;
create function custom_clauses(tenancy_terms) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(body order by position), '{}') from terms_clauses where terms_id = $1.id
$$;

create function notice_short_by_days(move_out_notices) returns int
language sql stable security definer set search_path = public as $$
  select greatest(0, (current_terms($1.tenancy_id)).notice_period_days - ($1.intended_vacate_date - $1.given_on))
$$;

create function notice_shortfall(settlements) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(round((current_terms($1.tenancy_id)).monthly_rent / 30.0 *
         (select notice_short_by_days(n) from move_out_notices n where n.tenancy_id = $1.tenancy_id)), 0)::bigint
$$;
create function refund(settlements) returns bigint
language sql stable as $$ select $1.deposit_held - $1.unpaid_dues - $1.damages - public.notice_shortfall($1) $$;

create function resolved_at(issues) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case when $1.status in ('resolved', 'closed') then
    (select max(created_at) from issue_events where issue_id = $1.id and kind = 'status' and status in ('resolved', 'closed'))
  end
$$;

create function tenancy_id(agreements) returns uuid
language sql stable security definer set search_path = public as $$
  select tenancy_id from tenancy_terms where id = $1.terms_id
$$;
create function terms_version(agreements) returns int
language sql stable security definer set search_path = public as $$
  select version from tenancy_terms where id = $1.terms_id
$$;
create function status(agreements) returns text
language sql immutable as $$
  select case when $1.superseded_at is not null then 'expired'
              when $1.landlord_signed_at is not null and $1.tenant_signed_at is not null then 'signed'
              else 'draft' end
$$;
create function witnesses(agreements) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'address', address) order by position), '[]')
    from agreement_witnesses where agreement_id = $1.id
$$;

-- Balance owed excluding the deposit (deposit is paid first from confirmed payments).
create function tenancy_balance(p_tenancy uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(amount) from charges where tenancy_id = p_tenancy and type <> 'deposit'), 0)
       - greatest(0, coalesce((select sum(amount) from payments where tenancy_id = p_tenancy and status = 'confirmed'), 0)
                   - coalesce((select sum(amount) from charges where tenancy_id = p_tenancy and type = 'deposit'), 0))
$$;

-- =====================================================================
-- 12. Access helpers
-- =====================================================================
create function my_email() returns text
language sql stable security definer set search_path = public as $$
  select lower(email) from auth.users where id = auth.uid()
$$;

create function my_contact_matches(contact text) returns boolean
language sql stable security definer set search_path = public as $$
  select lower(trim(contact)) = my_email()
      or exists (select 1 from profiles where id = auth.uid() and phone is not null and phone = trim(contact))
$$;

create function is_landlord_of_property(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from properties where id = p and landlord_id = auth.uid())
$$;

create function can_manage_property(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from properties where id = p and landlord_id = auth.uid())
      or exists (select 1 from property_members where property_id = p and user_id = auth.uid())
$$;

create function is_landlord_of_tenancy(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from tenancies tn where tn.id = t and is_landlord_of_property(tn.property_id))
$$;

create function can_manage_tenancy(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from tenancies where id = t and can_manage_property(property_id))
$$;

create function is_party_to_tenancy(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from tenancies where id = t and (tenant_id = auth.uid() or can_manage_property(property_id)))
$$;

-- =====================================================================
-- 13. Row Level Security
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array[
    'property_types', 'amenities', 'issue_categories', 'expense_categories', 'document_kinds',
    'profiles', 'user_roles', 'kyc_submissions', 'properties', 'property_amenities', 'property_photos',
    'property_members', 'tenancies', 'tenancy_terms', 'utility_rules', 'terms_clauses', 'charges', 'payments',
    'issues', 'issue_events', 'vendors', 'move_out_notices', 'settlements', 'agreements', 'agreement_witnesses',
    'inspections', 'inspection_items', 'documents', 'messages', 'notifications', 'expenses', 'ratings']
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- lookups: readable by everyone
create policy "read" on property_types for select using (true);
create policy "read" on amenities for select using (true);
create policy "read" on issue_categories for select using (true);
create policy "read" on expense_categories for select using (true);
create policy "read" on document_kinds for select using (true);

-- profiles
create policy "own profile" on profiles for select using (id = auth.uid());
create policy "counterparty profile" on profiles for select using (
  exists (select 1 from tenancies t
           where (t.tenant_id = profiles.id and can_manage_property(t.property_id))
              or (t.tenant_id = auth.uid() and exists (
                    select 1 from properties p where p.id = t.property_id and p.landlord_id = profiles.id)))
);
create policy "update own profile" on profiles for update using (id = auth.uid()) with check (id = auth.uid());

create policy "own roles" on user_roles for select using (user_id = auth.uid());
create policy "add own role" on user_roles for insert with check (user_id = auth.uid());

create policy "own kyc" on kyc_submissions for select using (user_id = auth.uid());
create policy "landlord sees pending tenant kyc" on kyc_submissions for select using (
  exists (select 1 from tenancies t where t.tenant_id = kyc_submissions.user_id
            and t.status = 'kyc_pending' and is_landlord_of_property(t.property_id))
);

-- properties
create policy "owner manages" on properties for all using (landlord_id = auth.uid()) with check (landlord_id = auth.uid());
create policy "manager reads" on properties for select using (can_manage_property(id));
create policy "tenant reads rented" on properties for select using (
  exists (select 1 from tenancies where property_id = properties.id and tenant_id = auth.uid())
);
create policy "invitee reads invited" on properties for select using (
  exists (select 1 from tenancies t where t.property_id = properties.id and t.tenant_id is null
            and t.status = 'invited' and my_contact_matches(t.invite_contact))
);

create policy "owner manages" on property_amenities for all
  using (is_landlord_of_property(property_id)) with check (is_landlord_of_property(property_id));
create policy "visible with property" on property_amenities for select using (can_manage_property(property_id));

create policy "owner manages" on property_photos for all
  using (is_landlord_of_property(property_id)) with check (is_landlord_of_property(property_id));
create policy "manager or tenant reads" on property_photos for select using (
  can_manage_property(property_id)
  or exists (select 1 from tenancies where property_id = property_photos.property_id and tenant_id = auth.uid())
);

create policy "owner manages" on property_members for all
  using (is_landlord_of_property(property_id)) with check (is_landlord_of_property(property_id));
create policy "member sees own" on property_members for select using (user_id = auth.uid());

-- tenancies: state changes only through RPCs
create policy "parties read" on tenancies for select using (is_party_to_tenancy(id));
create policy "invitee reads invite" on tenancies for select
  using (tenant_id is null and status = 'invited' and my_contact_matches(invite_contact));

create policy "parties read" on tenancy_terms for select using (is_party_to_tenancy(tenancy_id));
create policy "parties read" on utility_rules for select
  using (exists (select 1 from tenancy_terms x where x.id = terms_id and is_party_to_tenancy(x.tenancy_id)));
create policy "parties read" on terms_clauses for select
  using (exists (select 1 from tenancy_terms x where x.id = terms_id and is_party_to_tenancy(x.tenancy_id)));

create policy "parties read" on charges for select using (is_party_to_tenancy(tenancy_id));
create policy "managers add" on charges for insert with check (can_manage_tenancy(tenancy_id));

create policy "parties read" on payments for select using (is_party_to_tenancy(tenancy_id));
create policy "parties record pending" on payments for insert with check (
  is_party_to_tenancy(tenancy_id) and status = 'pending' and reviewed_by is null
  and razorpay_payment_id is null and razorpay_link_id is null
);

create policy "parties read" on issues for select using (is_party_to_tenancy(tenancy_id));
create policy "parties raise" on issues for insert
  with check (is_party_to_tenancy(tenancy_id) and raised_by = auth.uid() and status = 'open');
create policy "parties read" on issue_events for select
  using (exists (select 1 from issues i where i.id = issue_id and is_party_to_tenancy(i.tenancy_id)));
create policy "parties comment" on issue_events for insert with check (
  author_id = auth.uid() and kind in ('comment', 'photo')
  and exists (select 1 from issues i where i.id = issue_id and is_party_to_tenancy(i.tenancy_id))
);

create policy "own vendors" on vendors for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create policy "parties read" on move_out_notices for select using (is_party_to_tenancy(tenancy_id));
create policy "parties read" on settlements for select using (is_party_to_tenancy(tenancy_id));

create policy "parties read" on agreements for select
  using (exists (select 1 from tenancy_terms x where x.id = terms_id and is_party_to_tenancy(x.tenancy_id)));
create policy "parties read" on agreement_witnesses for select using (
  exists (select 1 from agreements a join tenancy_terms x on x.id = a.terms_id
           where a.id = agreement_id and is_party_to_tenancy(x.tenancy_id))
);

create policy "parties read" on inspections for select using (is_party_to_tenancy(tenancy_id));
create policy "parties start" on inspections for insert
  with check (is_party_to_tenancy(tenancy_id) and landlord_signed_at is null and tenant_signed_at is null);
create policy "parties read" on inspection_items for select
  using (exists (select 1 from inspections i where i.id = inspection_id and is_party_to_tenancy(i.tenancy_id)));
create policy "parties edit unsigned" on inspection_items for all
  using (exists (select 1 from inspections i where i.id = inspection_id and is_party_to_tenancy(i.tenancy_id)
                   and i.landlord_signed_at is null and i.tenant_signed_at is null))
  with check (exists (select 1 from inspections i where i.id = inspection_id and is_party_to_tenancy(i.tenancy_id)
                   and i.landlord_signed_at is null and i.tenant_signed_at is null));

create policy "parties read" on documents for select using (is_party_to_tenancy(tenancy_id));
create policy "parties add" on documents for insert with check (is_party_to_tenancy(tenancy_id) and uploaded_by = auth.uid());
create policy "uploader deletes" on documents for delete using (uploaded_by = auth.uid() and kind <> 'agreement');

create policy "parties read" on messages for select using (is_party_to_tenancy(tenancy_id));
create policy "parties send" on messages for insert with check (is_party_to_tenancy(tenancy_id) and sender_id = auth.uid());

create policy "own" on notifications for select using (user_id = auth.uid());
create policy "mark read" on notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "owner manages" on expenses for all
  using (is_landlord_of_property(property_id)) with check (is_landlord_of_property(property_id));

create policy "parties read" on ratings for select using (is_party_to_tenancy(tenancy_id));
create policy "rate after close" on ratings for insert with check (
  rater_id = auth.uid()
  and exists (select 1 from tenancies t join properties p on p.id = t.property_id
               where t.id = tenancy_id and t.status = 'closed'
                 and ((t.tenant_id = auth.uid() and p.landlord_id = ratee_id)
                   or (p.landlord_id = auth.uid() and t.tenant_id = ratee_id)))
);

-- column-level: users may only edit these profile fields
revoke update on profiles from anon, authenticated;
grant update (name, phone, upi_vpa, push_token) on profiles to authenticated;
revoke update on notifications from anon, authenticated;
grant update (read_at) on notifications to authenticated;

-- =====================================================================
-- 14. Notifications
-- =====================================================================
create function notify_user(p_user uuid, p_title text, p_body text, p_data jsonb default '{}') returns void
language sql security definer set search_path = public as $$
  insert into notifications (user_id, title, body, data) select p_user, p_title, p_body, p_data where p_user is not null
$$;

create function notify_tenancy_landlords(p_tenancy uuid, p_title text, p_body text, p_data jsonb) returns void
language sql security definer set search_path = public as $$
  select notify_user(u, p_title, p_body, p_data) from (
    select p.landlord_id u from tenancies t join properties p on p.id = t.property_id where t.id = p_tenancy
    union select m.user_id from tenancies t join property_members m on m.property_id = t.property_id where t.id = p_tenancy
  ) x
$$;

create function inr(p bigint) returns text language sql immutable as $$ select '₹' || to_char(p / 100.0, 'FM99,99,99,990.00') $$;

-- =====================================================================
-- 15. Workflow RPCs (each checks caller and current state)
-- =====================================================================
create function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, name) values (new.id, coalesce(new.raw_user_meta_data ->> 'name', new.raw_user_meta_data ->> 'full_name', ''));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

create function my_properties() returns setof properties
language sql stable security definer set search_path = public as $$
  select * from properties where can_manage_property(id) order by created_at desc
$$;

create function add_manager(p_property uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not is_landlord_of_property(p_property) then raise exception 'only the owner can add managers'; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then raise exception 'no Rent Tracker account with that email'; end if;
  if uid = auth.uid() then raise exception 'you already own this property'; end if;
  insert into property_members (property_id, user_id) values (p_property, uid) on conflict do nothing;
  insert into user_roles (user_id, role) values (uid, 'landlord') on conflict do nothing;
end $$;

create function invite_tenant(p_property uuid, p_contact text) returns tenancies
language plpgsql security definer set search_path = public as $$
declare t tenancies;
begin
  if not is_landlord_of_property(p_property) then raise exception 'not allowed'; end if;
  if exists (select 1 from tenancies where property_id = p_property and status <> 'closed') then
    raise exception 'property already has an open tenancy';
  end if;
  insert into tenancies (property_id, invite_contact) values (p_property, trim(p_contact)) returning * into t;
  return t;
end $$;

create function cancel_invite(p_tenancy uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_landlord_of_tenancy(p_tenancy) then raise exception 'not allowed'; end if;
  delete from tenancies where id = p_tenancy and status in ('invited', 'kyc_pending', 'terms_draft', 'awaiting_acceptance');
end $$;

create function accept_invite(p_tenancy uuid) returns tenancies
language plpgsql security definer set search_path = public as $$
declare t tenancies; me profiles;
begin
  select * into t from tenancies where id = p_tenancy for update;
  if t is null or t.tenant_id is not null or t.status <> 'invited' or not my_contact_matches(t.invite_contact) then
    raise exception 'invite not found';
  end if;
  select * into me from profiles where id = auth.uid();
  insert into user_roles (user_id, role) values (auth.uid(), 'tenant') on conflict do nothing;
  update tenancies
     set tenant_id = auth.uid(),
         status = case when kyc_status(me) = 'verified' then 'terms_draft'::tenancy_status else 'kyc_pending' end
   where id = p_tenancy returning * into t;
  return t;
end $$;

create function submit_kyc(p_id_type text, p_last4 text, p_id_doc text, p_selfie text) returns void
language plpgsql security definer set search_path = public as $$
declare me profiles;
begin
  select * into me from profiles where id = auth.uid();
  if kyc_status(me) = 'verified' then return; end if;
  if kyc_status(me) = 'pending' then raise exception 'a submission is already under review'; end if;
  insert into kyc_submissions (user_id, id_type, id_last4, id_doc_path, selfie_path)
  values (auth.uid(), p_id_type, p_last4, p_id_doc, p_selfie);
end $$;

create function review_kyc(p_tenancy uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare t tenancies;
begin
  select * into t from tenancies where id = p_tenancy for update;
  if t is null or not is_landlord_of_tenancy(p_tenancy) or t.status <> 'kyc_pending' then raise exception 'not allowed'; end if;
  update kyc_submissions
     set status = case when p_approve then 'verified'::kyc_status else 'rejected' end,
         reviewed_by = auth.uid(), reviewed_at = now()
   where user_id = t.tenant_id and status = 'pending';
  if not found then raise exception 'nothing to review yet'; end if;
  if p_approve then update tenancies set status = 'terms_draft' where id = p_tenancy; end if;
end $$;

-- Writes a full terms version (with utility rules and clauses) from a JSON document.
create function insert_terms_version(p_tenancy uuid, p_version int, terms jsonb, p_accepted timestamptz) returns tenancy_terms
language plpgsql security definer set search_path = public as $$
declare tt tenancy_terms; r text; c text; i int := 0;
begin
  insert into tenancy_terms (tenancy_id, version, start_date, monthly_rent, due_day, security_deposit, maintenance,
    late_fee, notice_period_days, lock_in_months, escalation_pct, accepted_by_tenant_at)
  values (p_tenancy, p_version, (terms ->> 'start_date')::date, (terms ->> 'monthly_rent')::bigint,
    (terms ->> 'due_day')::int, coalesce((terms ->> 'security_deposit')::bigint, 0),
    coalesce((terms ->> 'maintenance')::bigint, 0), coalesce((terms ->> 'late_fee')::bigint, 0),
    coalesce((terms ->> 'notice_period_days')::int, 30), coalesce((terms ->> 'lock_in_months')::int, 0),
    coalesce((terms ->> 'escalation_pct')::numeric, 0), p_accepted)
  returning * into tt;
  foreach r in array array['electricity', 'water'] loop
    if terms ? (r || '_rule') then
      insert into utility_rules (terms_id, utility, kind, amount)
      values (tt.id, r::utility, (terms -> (r || '_rule') ->> 'kind')::utility_kind,
              case when (terms -> (r || '_rule') ->> 'kind') in ('fixed', 'per_unit')
                   then coalesce((terms -> (r || '_rule') ->> 'amount')::bigint, 0) end);
    end if;
  end loop;
  for c in select jsonb_array_elements_text(coalesce(terms -> 'custom_clauses', '[]')) loop
    i := i + 1;
    insert into terms_clauses (terms_id, position, body) values (tt.id, i, c);
  end loop;
  return tt;
end $$;
revoke execute on function insert_terms_version(uuid, int, jsonb, timestamptz) from public, anon, authenticated;

create function terms_json(p_terms uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(x) - 'id' - 'tenancy_id' - 'version' - 'created_at' - 'accepted_by_tenant_at' - 'change_request'
         || jsonb_build_object('electricity_rule', electricity_rule(x), 'water_rule', water_rule(x),
                               'custom_clauses', to_jsonb(custom_clauses(x)))
    from tenancy_terms x where x.id = p_terms
$$;

create function send_terms(p_tenancy uuid, terms jsonb) returns tenancy_terms
language plpgsql security definer set search_path = public as $$
declare t tenancies; tt tenancy_terms;
begin
  select * into t from tenancies where id = p_tenancy for update;
  if t is null or not is_landlord_of_tenancy(p_tenancy) or t.status not in ('terms_draft', 'awaiting_acceptance') then
    raise exception 'terms cannot be sent now';
  end if;
  tt := insert_terms_version(p_tenancy, terms_version(t) + 1, terms, null);
  update tenancies set status = 'awaiting_acceptance' where id = p_tenancy;
  return tt;
end $$;

create function generate_charges_for(p_tenancy uuid, on_day date) returns void
language plpgsql security definer set search_path = public as $$
declare t tenancies; tt tenancy_terms; period date; due date;
begin
  select * into t from tenancies where id = p_tenancy;
  if t.status not in ('active', 'notice_given') or on_day < coalesce(t.start_date, on_day) then return; end if;
  tt := current_terms(p_tenancy);
  period := date_trunc('month', on_day)::date;
  due := period + (tt.due_day - 1);
  insert into charges (tenancy_id, type, period, amount, due_date, description)
  values (p_tenancy, 'rent', period, tt.monthly_rent, due, 'Rent ' || to_char(period, 'Mon YYYY'))
  on conflict do nothing;
  if tt.maintenance > 0 then
    insert into charges (tenancy_id, type, period, amount, due_date, description)
    values (p_tenancy, 'maintenance', period, tt.maintenance, due, 'Maintenance ' || to_char(period, 'Mon YYYY'))
    on conflict do nothing;
  end if;
end $$;
revoke execute on function generate_charges_for(uuid, date) from public, anon, authenticated;

create function respond_terms(p_tenancy uuid, p_accept boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare t tenancies; tt tenancy_terms;
begin
  select * into t from tenancies where id = p_tenancy for update;
  if t is null or t.tenant_id <> auth.uid() or t.status <> 'awaiting_acceptance' then raise exception 'not allowed'; end if;
  tt := current_terms(p_tenancy);
  if not p_accept then
    update tenancy_terms set change_request = p_note where id = tt.id;
    update tenancies set status = 'terms_draft' where id = p_tenancy;
    return;
  end if;
  update tenancy_terms set accepted_by_tenant_at = now() where id = tt.id;
  update tenancies set status = 'active', start_date = coalesce(tt.start_date, current_date) where id = p_tenancy;
  if tt.security_deposit > 0 then
    insert into charges (tenancy_id, type, amount, due_date, description)
    values (p_tenancy, 'deposit', tt.security_deposit, coalesce(tt.start_date, current_date), 'Security deposit');
  end if;
  perform generate_charges_for(p_tenancy, greatest(current_date, coalesce(tt.start_date, current_date)));
end $$;

create function confirm_payment(payment_id uuid, approve boolean, review_note text default null) returns payments
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  select * into p from payments where id = payment_id for update;
  if p is null or not can_manage_tenancy(p.tenancy_id) then raise exception 'not allowed'; end if;
  if p.status <> 'pending' then raise exception 'payment already reviewed'; end if;
  update payments set status = case when approve then 'confirmed'::payment_status else 'rejected' end,
         reviewed_by = auth.uid(), note = coalesce(review_note, note)
   where id = payment_id returning * into p;
  return p;
end $$;

create function record_landlord_payment(p_tenancy uuid, p_amount bigint, p_method payment_method,
  p_reference text, p_client_id uuid default null) returns payments
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  if not can_manage_tenancy(p_tenancy) then raise exception 'not allowed'; end if;
  insert into payments (client_id, tenancy_id, amount, method, reference, status, reviewed_by)
  values (p_client_id, p_tenancy, p_amount, p_method, p_reference, 'confirmed', auth.uid())
  on conflict (client_id) do nothing returning * into p;
  return p;
end $$;

create function set_issue_status(p_issue uuid, p_status issue_status, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare i issues;
begin
  select * into i from issues where id = p_issue for update;
  if i is null or not is_party_to_tenancy(i.tenancy_id) then raise exception 'not allowed'; end if;
  if not can_manage_tenancy(i.tenancy_id) and p_status not in ('closed', 'open') then
    raise exception 'only the landlord can change this status';
  end if;
  update issues set status = p_status where id = p_issue;
  insert into issue_events (issue_id, kind, status, body) values (p_issue, 'status', p_status, p_note);
end $$;

create function give_notice(p_tenancy uuid, p_vacate date, p_reason text default null) returns move_out_notices
language plpgsql security definer set search_path = public as $$
declare t tenancies; n move_out_notices;
begin
  select * into t from tenancies where id = p_tenancy for update;
  if t is null or t.status <> 'active' or not is_party_to_tenancy(p_tenancy) then raise exception 'not allowed'; end if;
  if p_vacate < current_date then raise exception 'vacate date is in the past'; end if;
  insert into move_out_notices (tenancy_id, intended_vacate_date, reason) values (p_tenancy, p_vacate, p_reason) returning * into n;
  update tenancies set status = 'notice_given' where id = p_tenancy;
  return n;
end $$;

create function propose_settlement(p_tenancy uuid, p_damages bigint, p_note text default null) returns settlements
language plpgsql security definer set search_path = public as $$
declare t tenancies; dep bigint; paid bigint; s settlements;
begin
  select * into t from tenancies where id = p_tenancy for update;
  if t is null or not is_landlord_of_tenancy(p_tenancy) or t.status not in ('notice_given', 'settlement') then
    raise exception 'not allowed';
  end if;
  select coalesce(sum(amount), 0) into dep from charges where tenancy_id = p_tenancy and type = 'deposit';
  select coalesce(sum(amount), 0) into paid from payments where tenancy_id = p_tenancy and status = 'confirmed';
  insert into settlements (tenancy_id, deposit_held, unpaid_dues, damages, damages_note, landlord_confirmed_at)
  values (p_tenancy, least(dep, paid), greatest(0, tenancy_balance(p_tenancy)), p_damages, p_note, now())
  on conflict (tenancy_id) do update set
    deposit_held = excluded.deposit_held, unpaid_dues = excluded.unpaid_dues, damages = excluded.damages,
    damages_note = excluded.damages_note, landlord_confirmed_at = now(), tenant_confirmed_at = null
  returning * into s;
  update tenancies set status = 'settlement' where id = p_tenancy;
  return s;
end $$;

create function confirm_settlement(p_tenancy uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t tenancies;
begin
  select * into t from tenancies where id = p_tenancy for update;
  if t is null or t.tenant_id <> auth.uid() or t.status <> 'settlement' then raise exception 'not allowed'; end if;
  update settlements set tenant_confirmed_at = now() where tenancy_id = p_tenancy;
  update tenancies set status = 'closed',
         end_date = coalesce((select intended_vacate_date from move_out_notices where tenancy_id = p_tenancy), current_date)
   where id = p_tenancy;
end $$;

create function create_agreement(p_tenancy uuid, p_template text, p_pdf text, p_sha256 text,
  p_starts date, p_ends date, p_witnesses jsonb) returns agreements
language plpgsql security definer set search_path = public as $$
declare a agreements; w jsonb; i int := 0;
begin
  if not is_landlord_of_tenancy(p_tenancy) then raise exception 'not allowed'; end if;
  if (select status from tenancies where id = p_tenancy) not in ('active', 'notice_given') then
    raise exception 'agreement can be created once terms are accepted';
  end if;
  insert into agreements (terms_id, template_version, pdf_path, sha256, starts_on, ends_on)
  values ((current_terms(p_tenancy)).id, p_template, p_pdf, p_sha256, p_starts, p_ends) returning * into a;
  for w in select * from jsonb_array_elements(coalesce(p_witnesses, '[]')) loop
    i := i + 1;
    insert into agreement_witnesses (agreement_id, position, name, address) values (a.id, i, w ->> 'name', coalesce(w ->> 'address', ''));
  end loop;
  return a;
end $$;

create function sign_agreement(p_agreement uuid, p_name text, p_sha256 text) returns agreements
language plpgsql security definer set search_path = public as $$
declare a agreements; tid uuid; t tenancies;
begin
  select * into a from agreements where id = p_agreement for update;
  if a is null or status(a) <> 'draft' then raise exception 'agreement not open for signing'; end if;
  if a.sha256 <> p_sha256 then raise exception 'document changed; reload before signing'; end if;
  if length(trim(p_name)) < 3 then raise exception 'type your full name to sign'; end if;
  tid := tenancy_id(a);
  select * into t from tenancies where id = tid;
  if is_landlord_of_tenancy(tid) then
    update agreements set landlord_signed_at = now(), landlord_signature = trim(p_name) where id = a.id returning * into a;
    perform notify_user(t.tenant_id, 'Agreement signed by landlord', 'Please review and sign your rent agreement.', jsonb_build_object('tenancy', tid));
  elsif t.tenant_id = auth.uid() then
    update agreements set tenant_signed_at = now(), tenant_signature = trim(p_name) where id = a.id returning * into a;
    perform notify_tenancy_landlords(tid, 'Agreement signed by tenant', 'Your tenant signed the agreement.', jsonb_build_object('tenancy', tid));
  else
    raise exception 'not allowed';
  end if;
  if status(a) = 'signed' then
    update agreements x set superseded_at = now()
      from tenancy_terms tt where tt.id = x.terms_id and tt.tenancy_id = tid and x.id <> a.id and x.superseded_at is null;
  end if;
  return a;
end $$;

create function sign_inspection(p_inspection uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i inspections;
begin
  select * into i from inspections where id = p_inspection for update;
  if i is null then raise exception 'not found'; end if;
  if can_manage_tenancy(i.tenancy_id) then update inspections set landlord_signed_at = now() where id = i.id;
  elsif exists (select 1 from tenancies where id = i.tenancy_id and tenant_id = auth.uid()) then
    update inspections set tenant_signed_at = now() where id = i.id;
  else raise exception 'not allowed';
  end if;
end $$;

create function nearby_properties(lat double precision, lng double precision, radius_km double precision default 5,
  p_type text default null, min_rent bigint default null, max_rent bigint default null)
returns table (id uuid, title text, type text, category property_category, locality text, city text,
               expected_rent bigint, distance_km double precision)
language sql stable security definer set search_path = public as $$
  select p.id, p.title, p.type, pt.category, p.locality, p.city, p.expected_rent,
         st_distance(p.location, st_makepoint(lng, lat)::geography) / 1000
    from properties p join property_types pt on pt.code = p.type
   where p.listed_publicly and p.location is not null and property_status_of(p.id) = 'vacant'
     and st_dwithin(p.location, st_makepoint(lng, lat)::geography, radius_km * 1000)
     and (p_type is null or p.type = p_type)
     and (min_rent is null or p.expected_rent >= min_rent)
     and (max_rent is null or p.expected_rent <= max_rent)
   order by 8
$$;

-- =====================================================================
-- 16. Triggers for notifications
-- =====================================================================
create function on_payment_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.status = 'pending' and new.method <> 'razorpay' then
    perform notify_tenancy_landlords(new.tenancy_id, 'Payment to review',
      'A payment of ' || inr(new.amount) || ' is waiting for your confirmation.', jsonb_build_object('tenancy', new.tenancy_id));
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status <> 'pending' then
    perform notify_user((select tenant_id from tenancies where id = new.tenancy_id), 'Payment ' || new.status::text,
      'Your payment of ' || inr(new.amount) || ' was ' || new.status::text || '.',
      jsonb_build_object('tenancy', new.tenancy_id, 'payment', new.id));
  end if;
  return new;
end $$;
create trigger payment_notify after insert or update on payments for each row execute function on_payment_change();

create function on_tenancy_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare d jsonb := jsonb_build_object('tenancy', new.id);
begin
  if new.status = old.status then return new; end if;
  case new.status
    when 'awaiting_acceptance' then perform notify_user(new.tenant_id, 'Rental terms ready', 'Review and accept your rental terms.', d);
    when 'kyc_pending' then perform notify_tenancy_landlords(new.id, 'Tenant joined', 'Your tenant accepted the invite. Review their ID once uploaded.', d);
    when 'terms_draft' then perform notify_tenancy_landlords(new.id, 'Set the rental terms', 'The tenant is verified or asked for changes.', d);
    when 'active' then perform notify_tenancy_landlords(new.id, 'Terms accepted', 'Your tenant accepted the terms. The tenancy is active.', d);
    when 'notice_given' then perform notify_tenancy_landlords(new.id, 'Move-out notice',
      'Your tenant gave notice to vacate on ' || (select intended_vacate_date from move_out_notices where tenancy_id = new.id) || '.', d);
    when 'settlement' then perform notify_user(new.tenant_id, 'Settlement ready', 'Review your move-out settlement.', d);
    else null;
  end case;
  return new;
end $$;
create trigger tenancy_notify after update on tenancies for each row execute function on_tenancy_change();

create function on_issue_raised() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform notify_tenancy_landlords(new.tenancy_id,
    case when new.priority = 'urgent' then 'URGENT issue: ' else 'New issue: ' end || new.title,
    coalesce(nullif(new.description, ''), new.category), jsonb_build_object('issue', new.id));
  return new;
end $$;
create trigger issue_notify after insert on issues for each row execute function on_issue_raised();

create function on_issue_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare i issues; tenant uuid;
begin
  select * into i from issues where id = new.issue_id;
  select tenant_id into tenant from tenancies where id = i.tenancy_id;
  if new.author_id = tenant then
    perform notify_tenancy_landlords(i.tenancy_id, 'Issue update: ' || i.title, coalesce(new.body, 'New update'), jsonb_build_object('issue', i.id));
  else
    perform notify_user(tenant, 'Issue update: ' || i.title,
      coalesce(case when new.kind = 'status' then 'Status: ' || new.status::text end, new.body, 'New update'), jsonb_build_object('issue', i.id));
  end if;
  return new;
end $$;
create trigger issue_event_notify after insert on issue_events for each row execute function on_issue_event();

create function on_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare tenant uuid;
begin
  select tenant_id into tenant from tenancies where id = new.tenancy_id;
  if new.sender_id = tenant then
    perform notify_tenancy_landlords(new.tenancy_id, 'New message', left(new.body, 120), jsonb_build_object('chat', new.tenancy_id));
  else
    perform notify_user(tenant, 'New message', left(new.body, 120), jsonb_build_object('chat', new.tenancy_id));
  end if;
  return new;
end $$;
create trigger message_notify after insert on messages for each row execute function on_message();

alter publication supabase_realtime add table messages;

-- =====================================================================
-- 17. Scheduled jobs
-- =====================================================================
create function today_ist() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

create function generate_monthly_charges() returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select id from tenancies where status in ('active', 'notice_given') loop
    perform generate_charges_for(r.id, today_ist());
  end loop;
end $$;

-- Unpaid after FIFO allocation? (deposit first, then other charges by due date)
create function charge_unpaid(p_charge uuid) returns boolean
language sql stable security definer set search_path = public as $$
  with c as (select * from charges where id = p_charge),
  paid as (
    select greatest(0,
      coalesce((select sum(amount) from payments p where p.tenancy_id = (select tenancy_id from c) and p.status = 'confirmed'), 0)
      - coalesce((select sum(amount) from charges d where d.tenancy_id = (select tenancy_id from c) and d.type = 'deposit'), 0)) v),
  cum as (
    select sum(x.amount) v from charges x, c
     where x.tenancy_id = c.tenancy_id and x.type <> 'deposit' and (x.due_date, x.id) <= (c.due_date, c.id))
  select (select v from cum) > (select v from paid)
$$;

create function apply_late_fees() returns void
language plpgsql security definer set search_path = public as $$
declare r record; fee bigint;
begin
  for r in
    select c.id, c.tenancy_id, c.period from charges c join tenancies t on t.id = c.tenancy_id
     where t.status in ('active', 'notice_given') and c.type = 'rent' and c.due_date < today_ist()
  loop
    fee := (current_terms(r.tenancy_id)).late_fee;
    if fee > 0 and charge_unpaid(r.id) then
      insert into charges (tenancy_id, type, period, amount, due_date, description)
      values (r.tenancy_id, 'late_fee', r.period, fee, today_ist(), 'Late fee ' || to_char(r.period, 'Mon YYYY'))
      on conflict do nothing;
    end if;
  end loop;
end $$;

create function apply_escalation() returns void
language plpgsql security definer set search_path = public as $$
declare r record; tt tenancy_terms; doc jsonb;
begin
  for r in select * from tenancies where status = 'active' and start_date < today_ist()
                                  and to_char(start_date, 'MM-DD') = to_char(today_ist(), 'MM-DD') loop
    tt := current_terms(r.id);
    if tt.escalation_pct <= 0 then continue; end if;
    doc := terms_json(tt.id) || jsonb_build_object('start_date', today_ist(),
             'monthly_rent', round(tt.monthly_rent * (1 + tt.escalation_pct / 100)));
    perform insert_terms_version(r.id, tt.version + 1, doc, now());
    perform notify_user(r.tenant_id, 'Rent revised', 'Your rent changed today as per the yearly increase in your agreement.', jsonb_build_object('tenancy', r.id));
  end loop;
end $$;

create function due_reminders() returns void
language plpgsql security definer set search_path = public as $$
declare r record; bal bigint;
begin
  for r in select t.id, t.tenant_id, c.due_date, c.description from charges c join tenancies t on t.id = c.tenancy_id
            where t.status in ('active', 'notice_given') and c.type = 'rent' and (today_ist() - c.due_date) in (-3, 0, 1, 7) loop
    bal := tenancy_balance(r.id);
    if bal > 0 then
      perform notify_user(r.tenant_id,
        case when r.due_date > today_ist() then 'Rent due in 3 days' when r.due_date = today_ist() then 'Rent due today' else 'Rent overdue' end,
        r.description || ': ' || inr(bal) || ' outstanding.', jsonb_build_object('tenancy', r.id));
    end if;
  end loop;
end $$;

create function expiry_alerts() returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select tenancy_id(a) tid from agreements a
            where status(a) = 'signed' and a.ends_on = today_ist() + 30 loop
    perform notify_tenancy_landlords(r.tid, 'Agreement ends in 30 days', 'Renew or plan the move-out.', jsonb_build_object('tenancy', r.tid));
    perform notify_user((select tenant_id from tenancies where id = r.tid), 'Agreement ends in 30 days',
      'Talk to your landlord about renewal.', jsonb_build_object('tenancy', r.tid));
  end loop;
end $$;

-- internal functions are not callable from the API
revoke execute on function notify_user(uuid, text, text, jsonb), notify_tenancy_landlords(uuid, text, text, jsonb),
  generate_monthly_charges(), apply_late_fees(), apply_escalation(), due_reminders(), expiry_alerts()
  from public, anon, authenticated;

-- times in UTC (IST = UTC+5:30)
select cron.schedule('generate_monthly_charges', '0 19 * * *', 'select generate_monthly_charges()');
select cron.schedule('apply_late_fees', '30 19 * * *', 'select apply_late_fees()');
select cron.schedule('apply_escalation', '45 18 * * *', 'select apply_escalation()');
select cron.schedule('due_reminders', '30 3 * * *', 'select due_reminders()');
select cron.schedule('expiry_alerts', '35 3 * * *', 'select expiry_alerts()');
-- Push delivery via the send-push Edge Function. Needs two Vault secrets first:
--   select vault.create_secret('https://<ref>.supabase.co', 'project_url');
--   select vault.create_secret('<service role key>', 'service_role_key');
select cron.schedule('send_push', '* * * * *', $cron$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/send-push',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')))
  where exists (select 1 from notifications where sent_at is null)
$cron$);

-- =====================================================================
-- 18. Storage buckets and policies
-- =====================================================================
insert into storage.buckets (id, name, public) values
  ('property-photos', 'property-photos', true),
  ('payments', 'payments', false), ('kyc', 'kyc', false), ('issues', 'issues', false),
  ('agreements', 'agreements', false), ('documents', 'documents', false)
on conflict do nothing;

create function folder_tenancy(name text) returns uuid
language sql immutable as $$
  select case when (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' then ((storage.foldername(name))[1])::uuid end
$$;

-- property photos: <landlord id>/<property id>/<file>
create policy "landlord uploads photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'property-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "landlord deletes photos" on storage.objects for delete to authenticated
  using (bucket_id = 'property-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- tenancy files: <tenancy id>/<file>
create policy "party uploads tenancy file" on storage.objects for insert to authenticated
  with check (bucket_id in ('payments', 'issues', 'agreements', 'documents') and is_party_to_tenancy(folder_tenancy(name)));
create policy "party reads tenancy file" on storage.objects for select to authenticated
  using (bucket_id in ('payments', 'issues', 'agreements', 'documents') and is_party_to_tenancy(folder_tenancy(name)));

-- kyc: <user id>/<file>; readable by the owner and by the landlord of a tenancy awaiting the check
create policy "own kyc upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'kyc' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "kyc read" on storage.objects for select to authenticated using (
  bucket_id = 'kyc' and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (select 1 from tenancies t where t.tenant_id::text = (storage.foldername(name))[1]
                 and t.status = 'kyc_pending' and is_landlord_of_property(t.property_id)))
);
