-- Tenancy lifecycle: invites, manual KYC, terms, monthly charges, issues, move-out.
-- Every state transition is an RPC that checks the caller and the current state.

create extension if not exists pg_cron;

alter table tenancy_terms add column start_date date;
alter table tenancy_terms add column change_request text;

-- ---------- invites ----------
-- A tenant sees invites addressed to their email or phone.
create function my_contact_matches(contact text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles
     where id = auth.uid()
       and (lower(email) = lower(contact) or (phone is not null and phone = contact))
  )
$$;

create policy "invitee reads invite" on tenancies for select
  using (tenant_id is null and status = 'invited' and my_contact_matches(invite_contact));
create policy "invitee reads invited property" on properties for select using (
  exists (
    select 1 from tenancies t
     where t.property_id = properties.id and t.tenant_id is null and t.status = 'invited'
       and my_contact_matches(t.invite_contact)
  )
);

create function invite_tenant(p_property uuid, p_contact text) returns tenancies
language plpgsql security definer set search_path = public as $$
declare t tenancies;
begin
  if not is_landlord_of_property(p_property) then raise exception 'not allowed'; end if;
  if exists (select 1 from properties where id = p_property and status <> 'vacant') then
    raise exception 'property is not vacant';
  end if;
  if exists (select 1 from tenancies where property_id = p_property and status not in ('closed')) then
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
declare t tenancies; verified boolean;
begin
  select * into t from tenancies where id = p_tenancy for update;
  if t is null or t.tenant_id is not null or t.status <> 'invited' or not my_contact_matches(t.invite_contact) then
    raise exception 'invite not found';
  end if;
  select kyc_status = 'verified' into verified from profiles where id = auth.uid();
  update profiles set roles = array(select distinct unnest(roles || array['tenant'])) where id = auth.uid();
  update tenancies
     set tenant_id = auth.uid(),
         status = case when verified then 'terms_draft'::tenancy_status else 'kyc_pending' end
   where id = p_tenancy returning * into t;
  return t;
end $$;

-- ---------- KYC (manual fallback) ----------
insert into storage.buckets (id, name, public) values ('kyc', 'kyc', false), ('issues', 'issues', false)
on conflict do nothing;

-- kyc objects: <user id>/<file>
create policy "own kyc upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'kyc' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "kyc read by owner or landlord of pending tenancy" on storage.objects for select to authenticated
using (
  bucket_id = 'kyc' and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (
      select 1 from tenancies t join properties p on p.id = t.property_id
       where t.tenant_id::text = (storage.foldername(name))[1]
         and t.status = 'kyc_pending' and p.landlord_id = auth.uid()
    )
  )
);

create table kyc_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  id_type text not null,
  masked_id text not null check (masked_id ~ '^X{8}[0-9]{4}$' or id_type <> 'aadhaar'),
  id_doc_path text not null,
  selfie_path text not null,
  consent_at timestamptz not null default now(),
  status kyc_status not null default 'pending',
  reviewed_by uuid references profiles (id),
  created_at timestamptz not null default now()
);
alter table kyc_submissions enable row level security;
create policy "own kyc" on kyc_submissions for select using (user_id = auth.uid());
create policy "landlord sees pending tenant kyc" on kyc_submissions for select using (
  exists (
    select 1 from tenancies t join properties p on p.id = t.property_id
     where t.tenant_id = kyc_submissions.user_id and t.status = 'kyc_pending' and p.landlord_id = auth.uid()
  )
);

create function submit_kyc(p_id_type text, p_last4 text, p_id_doc text, p_selfie text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_last4 !~ '^[0-9]{4}$' then raise exception 'enter only the last 4 digits'; end if;
  if (select kyc_status from profiles where id = auth.uid()) = 'verified' then return; end if;
  insert into kyc_submissions (user_id, id_type, masked_id, id_doc_path, selfie_path)
  values (auth.uid(), p_id_type, 'XXXXXXXX' || p_last4, p_id_doc, p_selfie);
  update profiles set kyc_status = 'pending', kyc_method = 'manual', masked_id = 'XXXXXXXX' || p_last4
   where id = auth.uid();
end $$;

create function review_kyc(p_tenancy uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare t tenancies;
begin
  select * into t from tenancies where id = p_tenancy for update;
  if t is null or not is_landlord_of_tenancy(p_tenancy) or t.status <> 'kyc_pending' then
    raise exception 'not allowed';
  end if;
  update kyc_submissions set status = case when p_approve then 'verified'::kyc_status else 'rejected' end,
         reviewed_by = auth.uid()
   where user_id = t.tenant_id and status = 'pending';
  update profiles
     set kyc_status = case when p_approve then 'verified'::kyc_status else 'rejected' end,
         verified_at = case when p_approve then now() end
   where id = t.tenant_id;
  if p_approve then update tenancies set status = 'terms_draft' where id = p_tenancy; end if;
end $$;

-- ---------- terms ----------
create function send_terms(p_tenancy uuid, terms jsonb) returns tenancy_terms
language plpgsql security definer set search_path = public as $$
declare t tenancies; v int; tt tenancy_terms;
begin
  select * into t from tenancies where id = p_tenancy for update;
  if t is null or not is_landlord_of_tenancy(p_tenancy) or t.status not in ('terms_draft', 'awaiting_acceptance') then
    raise exception 'terms cannot be sent now';
  end if;
  v := t.terms_version + 1;
  insert into tenancy_terms (
    tenancy_id, version, start_date, monthly_rent, due_day, security_deposit, maintenance,
    electricity_rule, water_rule, late_fee, notice_period_days, lock_in_months, escalation_pct, custom_clauses
  ) values (
    p_tenancy, v, (terms ->> 'start_date')::date, (terms ->> 'monthly_rent')::bigint,
    (terms ->> 'due_day')::int, coalesce((terms ->> 'security_deposit')::bigint, 0),
    coalesce((terms ->> 'maintenance')::bigint, 0),
    coalesce(terms -> 'electricity_rule', '{"kind":"actual"}'), coalesce(terms -> 'water_rule', '{"kind":"actual"}'),
    coalesce((terms ->> 'late_fee')::bigint, 0), coalesce((terms ->> 'notice_period_days')::int, 30),
    coalesce((terms ->> 'lock_in_months')::int, 0), coalesce((terms ->> 'escalation_pct')::numeric, 0),
    coalesce(array(select jsonb_array_elements_text(terms -> 'custom_clauses')), '{}')
  ) returning * into tt;
  update tenancies set terms_version = v, status = 'awaiting_acceptance' where id = p_tenancy;
  return tt;
end $$;

create function respond_terms(p_tenancy uuid, p_accept boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare t tenancies; tt tenancy_terms;
begin
  select * into t from tenancies where id = p_tenancy for update;
  if t is null or t.tenant_id <> auth.uid() or t.status <> 'awaiting_acceptance' then
    raise exception 'not allowed';
  end if;
  select * into tt from tenancy_terms where tenancy_id = p_tenancy and version = t.terms_version;
  if not p_accept then
    update tenancy_terms set change_request = p_note where id = tt.id;
    update tenancies set status = 'terms_draft' where id = p_tenancy;
    return;
  end if;
  update tenancy_terms set accepted_by_tenant_at = now() where id = tt.id;
  update tenancies set status = 'active', start_date = coalesce(tt.start_date, current_date) where id = p_tenancy;
  update properties set status = 'occupied' where id = t.property_id;
  if tt.security_deposit > 0 then
    insert into charges (tenancy_id, type, amount, due_date, description)
    values (p_tenancy, 'deposit', tt.security_deposit, coalesce(tt.start_date, current_date), 'Security deposit');
  end if;
  perform generate_charges_for(p_tenancy, current_date);
end $$;

-- ---------- monthly charges ----------
-- Rent and fixed maintenance for the period that contains `on_day`, once per period.
create function generate_charges_for(p_tenancy uuid, on_day date) returns void
language plpgsql security definer set search_path = public as $$
declare t tenancies; tt tenancy_terms; period date; due date;
begin
  select * into t from tenancies where id = p_tenancy;
  if t.status not in ('active', 'notice_given') then return; end if;
  select * into tt from tenancy_terms where tenancy_id = p_tenancy and version = t.terms_version;
  if on_day < coalesce(t.start_date, on_day) then return; end if;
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

create function generate_monthly_charges() returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select id from tenancies where status in ('active', 'notice_given') loop
    perform generate_charges_for(r.id, (now() at time zone 'Asia/Kolkata')::date);
  end loop;
end $$;
revoke execute on function generate_monthly_charges() from public, anon, authenticated;
revoke execute on function generate_charges_for(uuid, date) from public, anon, authenticated;

select cron.schedule('generate_monthly_charges', '0 19 * * *', 'select generate_monthly_charges()'); -- 00:30 IST ≈ 19:00 UTC

-- Payments recorded by the landlord (cash/bank) are confirmed straight away.
create function record_landlord_payment(p_tenancy uuid, p_amount bigint, p_method payment_method,
  p_reference text, p_client_id uuid default null) returns payments
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  if not is_landlord_of_tenancy(p_tenancy) then raise exception 'not allowed'; end if;
  insert into payments (client_id, tenancy_id, amount, method, reference, status, reviewed_by)
  values (p_client_id, p_tenancy, p_amount, p_method, p_reference, 'confirmed', auth.uid())
  on conflict (client_id) do nothing
  returning * into p;
  return p;
end $$;

-- ---------- issues ----------
create type issue_status as enum ('open', 'acknowledged', 'in_progress', 'resolved', 'closed');

create table issues (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references tenancies (id) on delete cascade,
  raised_by uuid not null references profiles (id),
  category text not null check (category in
    ('plumbing', 'electrical', 'appliance', 'structural', 'pest', 'neighbour', 'payment', 'other')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'urgent')),
  title text not null,
  description text not null default '',
  status issue_status not null default 'open',
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table issue_events (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references issues (id) on delete cascade,
  author_id uuid not null references profiles (id) default auth.uid(),
  kind text not null check (kind in ('comment', 'status', 'photo')),
  body text,
  status issue_status,
  photo_path text,
  created_at timestamptz not null default now()
);

alter table issues enable row level security;
alter table issue_events enable row level security;

create policy "parties read issues" on issues for select using (is_party_to_tenancy(tenancy_id));
create policy "parties raise issues" on issues for insert
  with check (is_party_to_tenancy(tenancy_id) and raised_by = auth.uid() and status = 'open');
create policy "parties read events" on issue_events for select
  using (exists (select 1 from issues i where i.id = issue_id and is_party_to_tenancy(i.tenancy_id)));
create policy "parties comment" on issue_events for insert with check (
  author_id = auth.uid() and kind in ('comment', 'photo')
  and exists (select 1 from issues i where i.id = issue_id and is_party_to_tenancy(i.tenancy_id))
);

create function set_issue_status(p_issue uuid, p_status issue_status, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare i issues;
begin
  select * into i from issues where id = p_issue for update;
  if i is null or not is_party_to_tenancy(i.tenancy_id) then raise exception 'not allowed'; end if;
  -- tenants may only close (confirm the fix) or reopen
  if not is_landlord_of_tenancy(i.tenancy_id) and p_status not in ('closed', 'open') then
    raise exception 'only the landlord can change this status';
  end if;
  update issues set status = p_status,
         resolved_at = case when p_status in ('resolved', 'closed') then coalesce(resolved_at, now()) else null end
   where id = p_issue;
  insert into issue_events (issue_id, kind, status, body) values (p_issue, 'status', p_status, p_note);
end $$;

-- issue photos: <tenancy id>/<file>
create policy "party uploads issue photo" on storage.objects for insert to authenticated
  with check (bucket_id = 'issues' and is_party_to_tenancy(((storage.foldername(name))[1])::uuid));
create policy "party reads issue photo" on storage.objects for select to authenticated
  using (bucket_id = 'issues' and is_party_to_tenancy(((storage.foldername(name))[1])::uuid));

-- ---------- move-out ----------
create table move_out_notices (
  tenancy_id uuid primary key references tenancies (id) on delete cascade,
  given_on date not null default current_date,
  intended_vacate_date date not null,
  notice_short_by_days int not null default 0,
  reason text
);

create table settlements (
  tenancy_id uuid primary key references tenancies (id) on delete cascade,
  deposit_held bigint not null,
  unpaid_dues bigint not null,
  damages bigint not null default 0,
  damages_note text,
  notice_shortfall bigint not null default 0,
  refund bigint not null,
  landlord_confirmed_at timestamptz,
  tenant_confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table move_out_notices enable row level security;
alter table settlements enable row level security;
create policy "parties read notice" on move_out_notices for select using (is_party_to_tenancy(tenancy_id));
create policy "parties read settlement" on settlements for select using (is_party_to_tenancy(tenancy_id));

create function give_notice(p_tenancy uuid, p_vacate date, p_reason text default null) returns move_out_notices
language plpgsql security definer set search_path = public as $$
declare t tenancies; tt tenancy_terms; n move_out_notices;
begin
  select * into t from tenancies where id = p_tenancy for update;
  if t is null or t.status <> 'active' or not is_party_to_tenancy(p_tenancy) then raise exception 'not allowed'; end if;
  if p_vacate < current_date then raise exception 'vacate date is in the past'; end if;
  select * into tt from tenancy_terms where tenancy_id = p_tenancy and version = t.terms_version;
  insert into move_out_notices (tenancy_id, intended_vacate_date, notice_short_by_days, reason)
  values (p_tenancy, p_vacate, greatest(0, tt.notice_period_days - (p_vacate - current_date)), p_reason)
  returning * into n;
  update tenancies set status = 'notice_given', end_date = p_vacate where id = p_tenancy;
  update properties set status = 'under_notice' where id = t.property_id;
  return n;
end $$;

create function tenancy_balance(p_tenancy uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(amount) from charges where tenancy_id = p_tenancy and type <> 'deposit'), 0)
       - greatest(0, coalesce((select sum(amount) from payments where tenancy_id = p_tenancy and status = 'confirmed'), 0)
           - coalesce((select sum(amount) from charges where tenancy_id = p_tenancy and type = 'deposit'), 0))
$$;

-- Landlord proposes the settlement; deposit held = confirmed payments counted against the deposit charge.
create function propose_settlement(p_tenancy uuid, p_damages bigint, p_note text default null) returns settlements
language plpgsql security definer set search_path = public as $$
declare t tenancies; tt tenancy_terms; n move_out_notices; dep bigint; paid bigint; dues bigint; short bigint; s settlements;
begin
  select * into t from tenancies where id = p_tenancy for update;
  if t is null or not is_landlord_of_tenancy(p_tenancy) or t.status not in ('notice_given', 'settlement') then
    raise exception 'not allowed';
  end if;
  select * into tt from tenancy_terms where tenancy_id = p_tenancy and version = t.terms_version;
  select * into n from move_out_notices where tenancy_id = p_tenancy;
  select coalesce(sum(amount), 0) into dep from charges where tenancy_id = p_tenancy and type = 'deposit';
  select coalesce(sum(amount), 0) into paid from payments where tenancy_id = p_tenancy and status = 'confirmed';
  dep := least(dep, paid);
  dues := greatest(0, tenancy_balance(p_tenancy));
  short := round(tt.monthly_rent / 30.0 * coalesce(n.notice_short_by_days, 0));
  insert into settlements (tenancy_id, deposit_held, unpaid_dues, damages, damages_note, notice_shortfall, refund,
                           landlord_confirmed_at)
  values (p_tenancy, dep, dues, p_damages, p_note, short, dep - dues - p_damages - short, now())
  on conflict (tenancy_id) do update set
    deposit_held = excluded.deposit_held, unpaid_dues = excluded.unpaid_dues, damages = excluded.damages,
    damages_note = excluded.damages_note, notice_shortfall = excluded.notice_shortfall, refund = excluded.refund,
    landlord_confirmed_at = now(), tenant_confirmed_at = null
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
  update tenancies set status = 'closed', end_date = coalesce(end_date, current_date) where id = p_tenancy;
  update properties set status = 'vacant' where id = t.property_id;
end $$;
