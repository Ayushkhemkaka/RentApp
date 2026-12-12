# Rent Tracker

Expo (React Native) app for landlords and tenants in India: properties, tenant onboarding, rent and bills, payments, issues and move-out. See [docs/PLAN.md](docs/PLAN.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Setup

1. Create a Supabase project. Copy `.env.example` to `.env.local` and fill in the URL and publishable key.
2. Apply the migrations in `supabase/migrations/` (`npx supabase db push`, or paste them into the SQL editor in order). They need the `postgis` and `pg_cron` extensions, which Supabase provides.
3. Google login: enable the Google provider in Supabase Auth and add `renttracker://auth-callback` to the allowed redirect URLs.
4. Push notifications: run `npx eas-cli@latest init` (adds the EAS project id the app needs for push tokens) and set up FCM/APNs credentials with EAS. Then deploy the sender and store two Vault secrets so pg_cron can call it:
   `npx supabase functions deploy send-push` and, in SQL, `select vault.create_secret('https://<ref>.supabase.co', 'project_url'); select vault.create_secret('<service role key>', 'service_role_key');`
5. Razorpay (optional): `npx supabase secrets set RAZORPAY_KEY_ID=... RAZORPAY_KEY_SECRET=... RAZORPAY_WEBHOOK_SECRET=...`, deploy `razorpay-link` and `razorpay-webhook --no-verify-jwt`, and point a Razorpay webhook for `payment_link.paid` at `/functions/v1/razorpay-webhook`. Without keys the "Pay online" button explains it is unavailable.
6. `npm install`, then `npx expo run:android` (a development build; the app uses native modules not in Expo Go).

## Scripts

```bash
npm test            # Jest: ledger, settlement and analytics maths
npm run lint
npm run typecheck
```

## What's built

- Email and Google sign-in; landlord, tenant or both roles with a switch.
- Properties of every type with photos, GPS pin, and optional public listing.
- Tenant invite by email/phone → manual ID + selfie check (skipped for already-verified tenants) → versioned terms the tenant accepts or sends back → property becomes occupied and the deposit is charged.
- Rent and maintenance generated monthly by `pg_cron`; landlord adds metered/actual bills; tenant pays by UPI link, bank or cash and uploads proof; landlord confirms or rejects; landlord can record cash directly.
- Issues with categories, priority, photos, comments and a status timeline.
- Move-out notice with shortfall check → settlement statement (deposit − dues − damages − shortfall) → tenant confirms → property vacant.
- Analytics for both sides; nearby search of publicly listed vacant properties.
- Rent agreement PDF from the accepted terms (template per category, 11-month default, registration warning, witnesses), SHA-256 hashed and signed in-app by both parties by typed name.
- PDF rent receipts (tap a confirmed payment), police-verification details PDF, yearly income report PDF.
- Late fees, yearly rent escalation, due/overdue reminders and agreement-expiry alerts (pg_cron), delivered as push notifications and an in-app inbox.
- Move-in / move-out inspection checklist with photos, compared item by item, signed by both.
- Document vault, per-tenancy chat (Realtime), co-managers with limited rights, expenses and net income per financial year, vendor directory shown on matching issues, ratings after a tenancy closes.
- Cash payments recorded offline are queued and synced when back online.
- Razorpay payment links with a signature-verified webhook (needs keys).

## Not built yet

- **Needs a provider account:** DigiLocker Aadhaar e-KYC and Aadhaar e-Sign (manual ID check and typed-name signing work meanwhile), SMS / WhatsApp reminders, e-stamping.
- Hindi and other translations.
- Agreement templates must be reviewed by a lawyer before launch.