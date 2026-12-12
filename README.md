# Rent Tracker

Expo (React Native) app for landlords and tenants in India: properties, tenant onboarding, rent and bills, payments, issues and move-out. See [docs/PLAN.md](docs/PLAN.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Setup

1. Create a Supabase project. Copy `.env.example` to `.env.local` and fill in the URL and publishable key.
2. Apply the migrations in `supabase/migrations/` (`npx supabase db push`, or paste them into the SQL editor in order). They need the `postgis` and `pg_cron` extensions, which Supabase provides.
3. Google login: enable the Google provider in Supabase Auth and add `renttracker://auth-callback` to the allowed redirect URLs.
4. `npm install`, then `npx expo run:android` (a development build; the app uses native modules not in Expo Go).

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

## Not built yet (needs accounts or later phases)

Razorpay online payments, DigiLocker e-KYC, agreement PDF + e-sign, PDF receipts, push/SMS/WhatsApp reminders, late fees and escalation jobs, inspections, document vault, chat, co-managers, expenses, vendors, ratings, Hindi translations, offline queue.
