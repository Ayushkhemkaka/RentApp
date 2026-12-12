-- Add-ons: co-managers, late fees, escalation, agreements, inspections, documents,
-- chat, expenses, vendors, ratings, push notifications, Razorpay fields.

create extension if not exists pg_net;

-- ---------- co-managers ----------
create table property_members (
  property_id uuid not null references properties (id) on delete cascade,
  user_id uuid not null references profiles (id) on delete cascade,
  role text not null default 'manager' check (role = 'manager'),
  created_at timestamptz not null default now(),
  primary key (property_id, user_id)
);
alter table property_members enable row level security;

create function can_manage_property(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from properties where id = p and landlord_id = auth.uid())
      or exists (select 1 from property_members where property_id = p and user_id = auth.uid())
$$;

create function can_manage_tenancy(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from tenancies where id = t and can_manage_property(property_id))
$$;

-- Managers count as a party for reading tenancy data.
create or replace function is_party_to_tenancy(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from tenancies where id = t and (tenant_id = auth.uid() or can_manage_property(property_id)))
$$;

create policy "owner manages members" on property_members for all
  using (is_landlord_of_property(property_id)) with check (is_landlord_of_property(property_id));
create policy "member sees own membership" on property_members for select using (user_id = auth.uid());
create policy "manager reads property" on properties for select using (can_manage_property(id));
create policy "manager reads photos" on property_photos for select using (can_manage_property(property_id));
create policy "manager adds charges" on charges for insert with check (can_manage_tenancy(tenancy_id));
create policy "manager reads tenant profile" on profiles for select using (
  exists (select 1 from tenancies t where t.tenant_id = profiles.id and can_manage_property(t.property_id))
);

create function add_manager(p_property uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not is_landlord_of_property(p_property) then raise exception 'only the owner can add managers'; end if;
  select id into uid from profiles where lower(email) = lower(trim(p_email));
  if uid is null then raise exception 'no Rent Tracker account with that email'; end if;
  if uid = auth.uid() then raise exception 'you already own this property'; end if;
  insert into property_members (property_id, user_id) values (p_property, uid) on conflict do nothing;
  update profiles set roles = array(select distinct unnest(roles || array['landlord'])) where id = uid;
end $$;

-- Properties the caller owns or manages (for the landlord view).
create function my_properties() returns setof properties
language sql stable security definer set search_path = public as $$
  select * from properties where can_manage_property(id) order by created_at desc
$$;

-- Managers may confirm payments, record cash and update issues; not terms or settlement.
create or replace function confirm_payment(payment_id uuid, approve boolean, review_note text default null)
returns payments language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  select * into p from payments where id = payment_id for update;
  if p is null or not can_manage_tenancy(p.tenancy_id) then raise exception 'not allowed'; end if;
  if p.status <> 'pending' then raise exception 'payment already reviewed'; end if;
  update payments
     set status = case when approve then 'confirmed'::payment_status else 'rejected' end,
         reviewed_by = auth.uid(), note = coalesce(review_note, note)
   where id = payment_id returning * into p;
  return p;
end $$;

create or replace function record_landlord_payment(p_tenancy uuid, p_amount bigint, p_method payment_method,
  p_reference text, p_client_id uuid default null) returns payments
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  if not can_manage_tenancy(p_tenancy) then raise exception 'not allowed'; end if;
  insert into payments (client_id, tenancy_id, amount, method, reference, status, reviewed_by)
  values (p_client_id, p_tenancy, p_amount, p_method, p_reference, 'confirmed', auth.uid())
  on conflict (client_id) do nothing
  returning * into p;
  return p;
end $$;

create or replace function set_issue_status(p_issue uuid, p_status issue_status, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare i issues;
begin
  select * into i from issues where id = p_issue for update;
  if i is null or not is_party_to_tenancy(i.tenancy_id) then raise exception 'not allowed'; end if;
  if not can_manage_tenancy(i.tenancy_id) and p_status not in ('closed', 'open') then
    raise exception 'only the landlord can change this status';
  end if;
  update issues set status = p_status,
         resolved_at = case when p_status in ('resolved', 'closed') then coalesce(resolved_at, now()) else null end
   where id = p_issue;
  insert into issue_events (issue_id, kind, status, body) values (p_issue, 'status', p_status, p_note);
end $$;

-- ---------- late fees & escalation ----------
-- Is this charge still (partly) unpaid after FIFO allocation of confirmed payments?
-- Deposits are paid first; the rest goes to other charges in due-date order.
create function charge_unpaid(p_charge uuid) returns boolean
language sql stable security definer set search_path = public as $$
  with c as (select * from charges where id = p_charge),
  paid as (
    select greatest(0,
      coalesce((select sum(amount) from payments p where p.tenancy_id = (select tenancy_id from c) and p.status = 'confirmed'), 0)
      - coalesce((select sum(amount) from charges d where d.tenancy_id = (select tenancy_id from c) and d.type = 'deposit'), 0)) v
  ),
  cum as (
    select sum(x.amount) v from charges x, c
     where x.tenancy_id = c.tenancy_id and x.type <> 'deposit'
       and (x.due_date, x.id) <= (c.due_date, c.id)
  )
  select (select v from cum) > (select v from paid)
$$;

-- One late fee per overdue rent charge, when the terms set one.
create function apply_late_fees() returns void
language plpgsql security definer set search_path = public as $$
declare r record; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for r in
    select c.id, c.tenancy_id, c.period, tt.late_fee
      from charges c
      join tenancies t on t.id = c.tenancy_id and t.status in ('active', 'notice_given')
      join tenancy_terms tt on tt.tenancy_id = t.id and tt.version = t.terms_version
     where c.type = 'rent' and c.due_date < today and tt.late_fee > 0
       and not exists (select 1 from charges l where l.tenancy_id = c.tenancy_id and l.type = 'late_fee' and l.period = c.period)
  loop
    if charge_unpaid(r.id) then
      insert into charges (tenancy_id, type, period, amount, due_date, description)
      values (r.tenancy_id, 'late_fee', r.period, r.late_fee, today, 'Late fee ' || to_char(r.period, 'Mon YYYY'));
    end if;
  end loop;
end $$;

-- On each anniversary of the start date, raise rent by escalation_pct as a new terms version.
create function apply_escalation() returns void
language plpgsql security definer set search_path = public as $$
declare r record; today date := (now() at time zone 'Asia/Kolkata')::date; v int;
begin
  for r in
    select t.id, t.terms_version, tt.*
      from tenancies t join tenancy_terms tt on tt.tenancy_id = t.id and tt.version = t.terms_version
     where t.status = 'active' and tt.escalation_pct > 0 and t.start_date < today
       and to_char(t.start_date, 'MM-DD') = to_char(today, 'MM-DD')
  loop
    v := r.terms_version + 1;
    insert into tenancy_terms (tenancy_id, version, start_date, monthly_rent, due_day, security_deposit, maintenance,
      electricity_rule, water_rule, late_fee, notice_period_days, lock_in_months, escalation_pct, custom_clauses,
      accepted_by_tenant_at)
    values (r.id, v, today, round(r.monthly_rent * (1 + r.escalation_pct / 100)), r.due_day, r.security_deposit,
      r.maintenance, r.electricity_rule, r.water_rule, r.late_fee, r.notice_period_days, r.lock_in_months,
      r.escalation_pct, r.custom_clauses, now());
    update tenancies set terms_version = v where id = r.id;
    perform notify_user((select tenant_id from tenancies where id = r.id), 'Rent revised',
      'Your rent changed today as per the yearly increase in your agreement.', jsonb_build_object('tenancy', r.id));
  end loop;
end $$;

-- ---------- notifications ----------
alter table profiles add column push_token text;
grant update (push_token) on profiles to authenticated;

create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  title text not null,
  body text not null,
  data jsonb not null default '{}',
  sent_at timestamptz,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
alter table notifications enable row level security;
create policy "own notifications" on notifications for select using (user_id = auth.uid());
create policy "mark read" on notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());

create function notify_user(p_user uuid, p_title text, p_body text, p_data jsonb default '{}') returns void
language sql security definer set search_path = public as $$
  insert into notifications (user_id, title, body, data)
  select p_user, p_title, p_body, p_data where p_user is not null
$$;
revoke execute on function notify_user(uuid, text, text, jsonb) from public, anon, authenticated;

create function notify_tenancy_landlords(p_tenancy uuid, p_title text, p_body text, p_data jsonb) returns void
language sql security definer set search_path = public as $$
  select notify_user(u, p_title, p_body, p_data) from (
    select p.landlord_id u from tenancies t join properties p on p.id = t.property_id where t.id = p_tenancy
    union select m.user_id from tenancies t join property_members m on m.property_id = t.property_id where t.id = p_tenancy
  ) x
$$;
revoke execute on function notify_tenancy_landlords(uuid, text, text, jsonb) from public, anon, authenticated;

create function on_payment_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare tenant uuid;
begin
  select tenant_id into tenant from tenancies where id = new.tenancy_id;
  if tg_op = 'INSERT' and new.status = 'pending' then
    perform notify_tenancy_landlords(new.tenancy_id, 'Payment to review',
      'A payment of ₹' || to_char(new.amount / 100.0, 'FM99,99,99,990.00') || ' is waiting for your confirmation.',
      jsonb_build_object('tenancy', new.tenancy_id));
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status <> 'pending' then
    perform notify_user(tenant, 'Payment ' || new.status::text,
      'Your payment of ₹' || to_char(new.amount / 100.0, 'FM99,99,99,990.00') || ' was ' || new.status::text || '.',
      jsonb_build_object('tenancy', new.tenancy_id, 'payment', new.id));
  end if;
  return new;
end $$;
create trigger payment_notify after insert or update on payments for each row execute function on_payment_change();

create function on_tenancy_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = old.status then return new; end if;
  case new.status
    when 'awaiting_acceptance' then perform notify_user(new.tenant_id, 'Rental terms ready', 'Review and accept your rental terms.', jsonb_build_object('tenancy', new.id));
    when 'kyc_pending' then perform notify_tenancy_landlords(new.id, 'Tenant joined', 'Your tenant accepted the invite. Review their ID once uploaded.', jsonb_build_object('tenancy', new.id));
    when 'terms_draft' then perform notify_tenancy_landlords(new.id, 'Set the rental terms', 'The tenant is verified or asked for changes.', jsonb_build_object('tenancy', new.id));
    when 'active' then perform notify_tenancy_landlords(new.id, 'Terms accepted', 'Your tenant accepted the terms. The tenancy is active.', jsonb_build_object('tenancy', new.id));
    when 'notice_given' then perform notify_tenancy_landlords(new.id, 'Move-out notice', 'Your tenant gave notice to vacate on ' || new.end_date || '.', jsonb_build_object('tenancy', new.id));
    when 'settlement' then perform notify_user(new.tenant_id, 'Settlement ready', 'Review your move-out settlement.', jsonb_build_object('tenancy', new.id));
    else null;
  end case;
  return new;
end $$;
create trigger tenancy_notify after update on tenancies for each row execute function on_tenancy_change();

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

create function on_issue_raised() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform notify_tenancy_landlords(new.tenancy_id, case when new.priority = 'urgent' then 'URGENT issue: ' else 'New issue: ' end || new.title,
    coalesce(nullif(new.description, ''), new.category), jsonb_build_object('issue', new.id));
  return new;
end $$;
create trigger issue_notify after insert on issues for each row execute function on_issue_raised();

-- Rent reminders: 3 days before, on the due day, 1 and 7 days overdue.
create function due_reminders() returns void
language plpgsql security definer set search_path = public as $$
declare r record; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for r in
    select t.id, t.tenant_id, c.due_date, c.description, tenancy_balance(t.id) bal
      from charges c join tenancies t on t.id = c.tenancy_id
     where t.status in ('active', 'notice_given') and c.type = 'rent'
       and (today - c.due_date) in (-3, 0, 1, 7)
  loop
    if r.bal > 0 then
      perform notify_user(r.tenant_id,
        case when r.due_date > today then 'Rent due in 3 days' when r.due_date = today then 'Rent due today' else 'Rent overdue' end,
        r.description || ': ₹' || to_char(r.bal / 100.0, 'FM99,99,99,990.00') || ' outstanding.',
        jsonb_build_object('tenancy', r.id));
    end if;
  end loop;
end $$;

-- Agreements ending in 30 days (11-month default term from the start date when no end date is set).
create function expiry_alerts() returns void
language plpgsql security definer set search_path = public as $$
declare r record; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for r in
    select a.tenancy_id from agreements a join tenancies t on t.id = a.tenancy_id
     where t.status = 'active' and a.status = 'signed' and a.ends_on = today + 30
  loop
    perform notify_tenancy_landlords(r.tenancy_id, 'Agreement ends in 30 days', 'Renew or plan the move-out.', jsonb_build_object('tenancy', r.tenancy_id));
    perform notify_user((select tenant_id from tenancies where id = r.tenancy_id), 'Agreement ends in 30 days', 'Talk to your landlord about renewal.', jsonb_build_object('tenancy', r.tenancy_id));
  end loop;
end $$;

revoke execute on function apply_late_fees(), apply_escalation(), due_reminders(), expiry_alerts() from public, anon, authenticated;

-- ---------- agreements ----------
create table agreements (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references tenancies (id) on delete cascade,
  terms_version int not null,
  template_version text not null,
  pdf_path text not null,
  sha256 text not null,
  starts_on date not null,
  ends_on date not null,
  witnesses jsonb not null default '[]',
  landlord_signed_at timestamptz,
  landlord_signature text,
  tenant_signed_at timestamptz,
  tenant_signature text,
  status text not null default 'draft' check (status in ('draft', 'signed', 'expired')),
  created_at timestamptz not null default now()
);
alter table agreements enable row level security;
create policy "parties read agreements" on agreements for select using (is_party_to_tenancy(tenancy_id));
create policy "owner creates agreement" on agreements for insert with check (is_landlord_of_tenancy(tenancy_id) and status = 'draft'
  and landlord_signed_at is null and tenant_signed_at is null);

-- Each party signs by typing their full name; the PDF hash is checked so both sign the same file.
create function sign_agreement(p_agreement uuid, p_name text, p_sha256 text) returns agreements
language plpgsql security definer set search_path = public as $$
declare a agreements; t tenancies;
begin
  select * into a from agreements where id = p_agreement for update;
  if a is null or a.status <> 'draft' then raise exception 'agreement not open for signing'; end if;
  if a.sha256 <> p_sha256 then raise exception 'document changed; reload before signing'; end if;
  if length(trim(p_name)) < 3 then raise exception 'type your full name to sign'; end if;
  select * into t from tenancies where id = a.tenancy_id;
  if is_landlord_of_tenancy(a.tenancy_id) then
    update agreements set landlord_signed_at = now(), landlord_signature = trim(p_name) where id = a.id returning * into a;
    perform notify_user(t.tenant_id, 'Agreement signed by landlord', 'Please review and sign your rent agreement.', jsonb_build_object('tenancy', t.id));
  elsif t.tenant_id = auth.uid() then
    update agreements set tenant_signed_at = now(), tenant_signature = trim(p_name) where id = a.id returning * into a;
    perform notify_tenancy_landlords(t.id, 'Agreement signed by tenant', 'Your tenant signed the agreement.', jsonb_build_object('tenancy', t.id));
  else
    raise exception 'not allowed';
  end if;
  if a.landlord_signed_at is not null and a.tenant_signed_at is not null then
    update agreements set status = 'signed' where id = a.id returning * into a;
    update agreements set status = 'expired' where tenancy_id = a.tenancy_id and id <> a.id and status = 'signed';
  end if;
  return a;
end $$;

-- ---------- inspections ----------
create table inspections (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references tenancies (id) on delete cascade,
  kind text not null check (kind in ('move_in', 'move_out')),
  landlord_signed_at timestamptz,
  tenant_signed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenancy_id, kind)
);
create table inspection_items (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null references inspections (id) on delete cascade,
  room text not null,
  item text not null,
  condition text not null check (condition in ('good', 'fair', 'damaged', 'missing')),
  note text,
  photo_path text,
  sort_order int not null default 0
);
alter table inspections enable row level security;
alter table inspection_items enable row level security;
create policy "parties read inspections" on inspections for select using (is_party_to_tenancy(tenancy_id));
create policy "parties start inspection" on inspections for insert with check (is_party_to_tenancy(tenancy_id)
  and landlord_signed_at is null and tenant_signed_at is null);
create policy "parties read items" on inspection_items for select
  using (exists (select 1 from inspections i where i.id = inspection_id and is_party_to_tenancy(i.tenancy_id)));
-- items are editable until either party signs
create policy "parties edit unsigned items" on inspection_items for all
  using (exists (select 1 from inspections i where i.id = inspection_id and is_party_to_tenancy(i.tenancy_id)
                  and i.landlord_signed_at is null and i.tenant_signed_at is null))
  with check (exists (select 1 from inspections i where i.id = inspection_id and is_party_to_tenancy(i.tenancy_id)
                  and i.landlord_signed_at is null and i.tenant_signed_at is null));

create function sign_inspection(p_inspection uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i inspections;
begin
  select * into i from inspections where id = p_inspection for update;
  if i is null then raise exception 'not found'; end if;
  if can_manage_tenancy(i.tenancy_id) then
    update inspections set landlord_signed_at = now() where id = i.id;
  elsif exists (select 1 from tenancies where id = i.tenancy_id and tenant_id = auth.uid()) then
    update inspections set tenant_signed_at = now() where id = i.id;
  else
    raise exception 'not allowed';
  end if;
end $$;

-- ---------- documents ----------
create table documents (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references tenancies (id) on delete cascade,
  uploaded_by uuid not null references profiles (id) default auth.uid(),
  kind text not null check (kind in ('agreement', 'id', 'police_verification', 'bill', 'noc', 'receipt', 'other')),
  title text not null,
  storage_path text not null,
  created_at timestamptz not null default now()
);
alter table documents enable row level security;
create policy "parties read documents" on documents for select using (is_party_to_tenancy(tenancy_id));
create policy "parties add documents" on documents for insert with check (is_party_to_tenancy(tenancy_id) and uploaded_by = auth.uid());
create policy "uploader deletes" on documents for delete using (uploaded_by = auth.uid());

-- ---------- chat ----------
create table messages (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references tenancies (id) on delete cascade,
  sender_id uuid not null references profiles (id) default auth.uid(),
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index messages_tenancy_idx on messages (tenancy_id, created_at);
alter table messages enable row level security;
create policy "parties read chat" on messages for select using (is_party_to_tenancy(tenancy_id));
create policy "parties send chat" on messages for insert with check (is_party_to_tenancy(tenancy_id) and sender_id = auth.uid());
alter publication supabase_realtime add table messages;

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

-- ---------- expenses & vendors (owner only) ----------
create table expenses (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references properties (id) on delete cascade,
  category text not null check (category in ('repair', 'property_tax', 'society_fee', 'insurance', 'utility', 'brokerage', 'other')),
  amount bigint not null check (amount > 0),
  spent_on date not null default current_date,
  note text,
  created_at timestamptz not null default now()
);
alter table expenses enable row level security;
create policy "owner manages expenses" on expenses for all
  using (is_landlord_of_property(property_id)) with check (is_landlord_of_property(property_id));

create table vendors (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references profiles (id) on delete cascade default auth.uid(),
  name text not null,
  phone text not null,
  category text not null,
  note text,
  created_at timestamptz not null default now()
);
alter table vendors enable row level security;
create policy "own vendors" on vendors for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- ---------- ratings ----------
create table ratings (
  tenancy_id uuid not null references tenancies (id) on delete cascade,
  rater_id uuid not null references profiles (id) default auth.uid(),
  ratee_id uuid not null references profiles (id),
  stars int not null check (stars between 1 and 5),
  comment text,
  created_at timestamptz not null default now(),
  primary key (tenancy_id, rater_id)
);
alter table ratings enable row level security;
create policy "parties read ratings" on ratings for select using (is_party_to_tenancy(tenancy_id));
create policy "rate after close" on ratings for insert with check (
  rater_id = auth.uid() and rater_id <> ratee_id
  and exists (
    select 1 from tenancies t join properties p on p.id = t.property_id
     where t.id = tenancy_id and t.status = 'closed'
       and ((t.tenant_id = auth.uid() and p.landlord_id = ratee_id) or (p.landlord_id = auth.uid() and t.tenant_id = ratee_id))
  )
);

-- ---------- Razorpay ----------
alter table payments add column razorpay_link_id text;
create unique index payments_razorpay_payment_uniq on payments (razorpay_payment_id) where razorpay_payment_id is not null;

-- ---------- storage ----------
insert into storage.buckets (id, name, public) values ('agreements', 'agreements', false), ('documents', 'documents', false)
on conflict do nothing;
-- paths: <tenancy id>/<file>
create policy "party uploads agreement or document" on storage.objects for insert to authenticated
  with check (bucket_id in ('agreements', 'documents') and is_party_to_tenancy(((storage.foldername(name))[1])::uuid));
create policy "party reads agreement or document" on storage.objects for select to authenticated
  using (bucket_id in ('agreements', 'documents') and is_party_to_tenancy(((storage.foldername(name))[1])::uuid));

-- ---------- schedules (IST = UTC+5:30) ----------
select cron.schedule('apply_late_fees', '30 19 * * *', 'select apply_late_fees()');
select cron.schedule('apply_escalation', '45 18 * * *', 'select apply_escalation()');
select cron.schedule('due_reminders', '30 3 * * *', 'select due_reminders()');
select cron.schedule('expiry_alerts', '35 3 * * *', 'select expiry_alerts()');
-- Push delivery: calls the send-push Edge Function every minute. Store the project URL and service key in Vault first:
--   select vault.create_secret('https://<ref>.supabase.co', 'project_url');
--   select vault.create_secret('<service role key>', 'service_role_key');
select cron.schedule('send_push', '* * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/send-push',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key'))
  ) where exists (select 1 from notifications where sent_at is null)
$$);
