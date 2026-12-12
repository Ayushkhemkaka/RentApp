# Rent Tracker — Mobile App Plan

## Context
A mobile app (Android + iOS) to manage renting between landlords and tenants in India (₹). A landlord lists every space they own (flats, shops, warehouses, parking, farmland…), onboards tenants after identity verification, agrees terms that the tenant accepts in-app, and tracks deposits, monthly rent, utilities, issues and move-out. Tenants pay or upload proof, raise issues, give notice, and browse nearby vacant properties. Both see payment analytics. Property photos and details are captured now so the app can later become a listing marketplace. Login: email/password and Google. Folder `d:\Projects\Rent Tracker` is empty — greenfield.

## Stack
- **Expo (React Native) + TypeScript**, Expo Router, React Native Paper, `date-fns`, `victory-native` for charts.
- **Supabase**: Postgres + PostGIS (nearby search), Auth (email + Google via `expo-auth-session`), Storage (property photos, payment screenshots, ID docs, issue photos), Row Level Security, Edge Functions (payments, KYC webhooks), `pg_cron` (monthly charges, reminders).
- **Payments**: Razorpay (UPI/cards) through an Edge Function that creates orders and verifies the webhook signature; manual screenshot upload as the other path.
- **Identity verification**: DigiLocker Aadhaar e-KYC through a provider such as Setu or Signzy, behind a `verifyIdentity()` interface. Until the provider account exists, fallback = tenant uploads ID document + selfie and the landlord approves manually. Only masked Aadhaar (last 4 digits) and verification status are stored, never the full number.
- Push notifications: `expo-notifications`.
- INR formatting: `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })`.

## Data model (`supabase/migrations/`)
- `profiles` — id, name, phone, roles (a user can be landlord and tenant), `kyc_status` (none/pending/verified/rejected), kyc_method, masked_id, verified_at. Verification is per user, so a tenant verified once is never asked again.
- `properties` — landlord_id, title, category (residential/commercial/agricultural), type (1RK, studio, 1BHK, 2BHK, 3BHK+, independent house, PG room, shop, office, warehouse, godown, parking, open land, agricultural land, garden, other), address, `location geography(Point)`, area + unit (sq ft / acre), furnishing, amenities (jsonb), description, expected_rent, expected_deposit, status (vacant/occupied/under_notice), `listed_publicly` flag.
- `property_photos` — property_id, storage_path, sort_order.
- `tenancies` — property_id, tenant_id, invite contact, status (draft → awaiting_tenant_acceptance → active → notice_given → closed), start_date, end_date, `terms_version`.
- `tenancy_terms` — versioned agreed terms: monthly_rent, due_day, security_deposit, maintenance, electricity rule (fixed / per unit rate / actual bill), water rule, late fee, notice_period_days, lock-in, escalation %, custom clauses; accepted_by_tenant_at. Accepting the terms makes the tenancy active and marks the property occupied.
- `charges` — tenancy_id, type (deposit/rent/electricity/water/maintenance/late_fee/damage/other), period, amount, due_date, description.
- `payments` — tenancy_id, amount, method (razorpay/upi/cash/bank), razorpay ids, reference, screenshot_path, status (pending/confirmed/rejected), reviewed_by, note. Razorpay payments are confirmed automatically by the webhook; screenshot payments wait for landlord review.
- `issues` — tenancy_id, raised_by, category (plumbing/electrical/appliance/structural/pest/neighbour/payment/other), priority, title, description, status (open/acknowledged/in_progress/resolved/closed), timestamps; `issue_events` (status changes + comments + photos) form the incident timeline.
- `move_out_notices` — tenancy_id, given_on, intended_vacate_date, notice_short_by_days, status; `settlements` — deposit held, deductions (unpaid dues, damages, notice shortfall), refund amount, landlord & tenant sign-off.
- Views/RPCs: `tenancy_balance`, monthly status (paid / partial / pending / overdue), `nearby_properties(lat, lng, radius_km, filters)`, analytics aggregates.
- RLS: landlords see their properties and tenancies; tenants see only their tenancy, charges, payments, issues; public can read only `listed_publicly` vacant properties with photos (no address details beyond locality). ID documents in a private bucket readable only by the owner and the landlord of a pending tenancy.

## Flows
1. **Landlord onboarding** — sign up, add properties (type, details, photos, map pin), each starts vacant.
2. **Tenant onboarding** — landlord picks a vacant property, enters tenant phone/email → invite. Tenant signs up (or logs in); if `kyc_status = verified`, skip; else run DigiLocker e-KYC (or upload fallback). Landlord sees the verified badge.
3. **Terms** — landlord enters rent, deposit, utilities, notice period, clauses → tenant reviews and accepts (or asks for changes) → tenancy active, property occupied, deposit charge created.
3a. **Rent agreement generation** — once terms are accepted, the app builds a rent agreement from them as a PDF.
   - Legal basis: Transfer of Property Act 1882 (lease), Indian Contract Act 1872, Registration Act 1908 (leases over 11 months must be registered), Indian Stamp Act / the state's stamp act (stamp duty), the Model Tenancy Act 2021 or the state's rent control law where adopted. The BNS (Bharatiya Nyaya Sanhita) is criminal law and does not govern rent agreements; it can only be cited in an optional clause on misuse of premises or fraud.
   - Templates per category (residential / commercial / agricultural) and per state, stored as versioned templates in `agreement_templates` with placeholders filled from profiles, property and `tenancy_terms`: parties and verified IDs (masked), property description, term and lock-in, rent, due day, escalation, deposit and refund terms, utilities, maintenance split, permitted use, subletting ban, notice period, termination, inventory/fixtures annexure, police-verification clause, dispute and jurisdiction.
   - Default term 11 months (no registration needed); for longer terms the app warns that registration and stamp duty apply and shows the estimated duty for the state.
   - Both parties review in-app, then e-sign (Aadhaar e-Sign via the same KYC provider, or in-app OTP signature as fallback) with two witnesses' details. Final PDF stored in a private bucket in `agreements` (tenancy_id, template_version, pdf_path, hash, signed_at per party, status draft/signed/expired). Renewal creates a new version.
   - e-Stamp paper purchase is out of scope for v1: the app tells the landlord to print on the state's stamp paper or e-stamp; later phase can integrate an e-stamping provider.
   - The templates should be reviewed by a lawyer before launch.
4. **Payments** — deposit then monthly rent (pg_cron creates rent + fixed utilities on schedule; landlord adds metered/actual bills). Tenant pays via Razorpay or uploads screenshot + UPI ref → landlord confirms/rejects. Reminders before due date, overdue alerts, optional late fee.
5. **Issues** — tenant raises with photos; landlord updates status and comments; full timeline per issue, filterable list for both sides.
6. **Move-out** — tenant gives notice in-app; system checks against notice period and computes shortfall; on vacate date landlord records deductions → settlement statement → both confirm → tenancy closed, property vacant.
7. **Nearby search** — tenant searches vacant, publicly listed properties by location radius, type, rent range (foundation for the later marketplace).

## Usability add-ons
**Payments & receipts**
- UPI deep-link "Pay now" (`upi://pay?pa=<landlord VPA>&am=..&tn=..`) opens any UPI app; the tenant then confirms the reference. Landlord's UPI ID is stored on the profile.
- Auto PDF receipt on every confirmed payment; yearly HRA rent statement (landlord PAN included when rent > ₹1 lakh/yr).
- Reminders and receipts over push, SMS and WhatsApp (WhatsApp Business API via a provider such as Gupshup/Interakt, behind a `notify()` adapter).

**Landlord tools**
- Bulk charges: apply a charge to all or selected units of a building.
- Meter readings: enter or photograph a reading → units × rate charge (`meter_readings` table).
- Escalation applied automatically on the anniversary; renewal/expiry alerts 30 days before.
- Co-managers: `property_members` (role owner/manager) with limited rights (log payments, handle issues, no terms or settlement changes).
- Expenses per property (`expenses`: repair, property tax, society fee…) → net income; annual income report export for ITR.

**Trust & records**
- Move-in and move-out inspection checklist per room/item with photos and condition; both sign; move-out compares against move-in to support deposit deductions.
- Document vault per tenancy: agreement, IDs, police verification, bills, NOC (private bucket, `documents` table).
- Police verification helper: pre-fills the state tenant verification form as PDF from verified data.
- Two-way ratings after a tenancy closes (stored now, shown in the marketplace phase).

**Usability**
- i18n (`i18next`): English and Hindi first, regional languages added through translation files; large-text friendly layouts.
- Offline cash/payment entry queued locally and synced when back online.
- In-app chat per tenancy (Supabase Realtime), separate from issues.
- Vendor directory: landlord saves plumbers/electricians per category; shown on matching issues.

## Screens
- `src/app/(auth)/` login, signup, Google, role choice
- `src/app/(landlord)/` dashboard, properties list/add/edit (+photos), property detail, onboard tenant, terms editor, tenant ledger, approvals queue, add charge, issues, move-out & settlement, analytics
- `src/app/(tenant)/` home (balance, next due), terms review, KYC, pay / upload proof, ledger, issues, give notice, search nearby, analytics
- `src/lib/` supabase client, money, ledger rules, kyc adapter, payments adapter
- `supabase/functions/` razorpay-order, razorpay-webhook, kyc-start, kyc-callback

## Analytics
- Landlord: collected vs due per month, occupancy rate, overdue by tenant, income by property/type, open issues and avg resolution time.
- Tenant: paid per month, breakdown by charge type, on-time record, deposit held.

## Build order
1. Project setup, auth (email + Google), profiles/roles.
2. Properties with types, photos, map location.
3. Tenant invite + KYC (manual fallback first, DigiLocker provider next).
4. Terms + acceptance → occupancy, then agreement PDF generation and e-sign.
5. Charges, ledger, screenshot payments + approvals, cron, reminders.
6. Razorpay online payment.
7. Issues + timeline.
8. Notice, move-out settlement.
9. Analytics, nearby search.
10. Add-ons: receipts + UPI deep link and i18n alongside step 5; inspections and document vault with step 4; meter readings, bulk charges, co-managers, expenses, chat, vendors, WhatsApp, ratings, police form after step 9.

## Verification
- Jest tests for `lib/ledger.ts` (balance, partial/overdue, rejected payment ignored, notice shortfall and settlement maths).
- SQL tests for RLS: second tenant cannot read first tenant's rows; public cannot see occupied or unlisted properties.
- Manual run on Android emulator / Expo Go through the full lifecycle: landlord adds a 2BHK and a godown → invites tenant → tenant KYC → accepts terms (property becomes occupied) → pays deposit via screenshot, landlord confirms → monthly rent generated → Razorpay test-mode payment auto-confirms → issue raised and resolved → notice given → settlement → property back to vacant. Repeat with an already-verified tenant to confirm KYC is skipped.

## Needed from you
- Supabase project (URL + anon key in `.env`, not committed), Google OAuth client IDs.
- Razorpay account (test keys to start).
- A KYC provider account (Setu / Signzy / similar) for DigiLocker Aadhaar — needs a registered business; the manual fallback works until then.
