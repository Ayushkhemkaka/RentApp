# Rent Tracker — Architecture

See [PLAN.md](PLAN.md) for scope and build order. This document describes how the system is put together.

## 1. System overview

```mermaid
flowchart LR
  subgraph Device["Mobile app (Expo / React Native)"]
    UI["Screens (Expo Router)<br/>landlord · tenant · auth"]
    State["Data layer<br/>supabase-js + TanStack Query"]
    Offline["Offline queue<br/>(AsyncStorage)"]
    UI --> State --> Offline
  end

  subgraph Supabase
    Auth["Auth<br/>email + Google"]
    DB[("Postgres + PostGIS<br/>RLS on every table")]
    Storage[("Storage buckets<br/>public: property-photos<br/>private: payments, kyc, documents, agreements")]
    RT["Realtime<br/>chat, approvals"]
    Fn["Edge Functions"]
    Cron["pg_cron<br/>monthly charges, escalation,<br/>reminders, expiry alerts"]
  end

  subgraph External
    RZP["Razorpay<br/>UPI / cards"]
    KYC["KYC provider (Setu / Signzy)<br/>DigiLocker Aadhaar e-KYC + e-Sign"]
    Msg["SMS / WhatsApp provider"]
    Push["Expo Push service"]
    UPI["Any UPI app<br/>(upi:// deep link)"]
  end

  State <--> Auth
  State <--> DB
  State <--> Storage
  State <--> RT
  State --> Fn
  UI -.-> UPI
  Fn <--> RZP
  RZP -- webhook --> Fn
  Fn <--> KYC
  KYC -- callback --> Fn
  Cron --> DB
  Cron --> Fn
  Fn --> Msg
  Fn --> Push
  Fn --> DB
```

**Principles**
- The client talks to Supabase directly for normal reads and writes; **Row Level Security (RLS) is the security boundary**, not the app.
- Anything that needs a secret or must be trusted runs in an **Edge Function**. That covers Razorpay orders and webhooks, KYC, PDF generation, notifications, and payment confirmation by webhook.
- State changes that must happen together run as **Postgres functions (RPC)** in one transaction: accept terms, confirm payment, close tenancy.
- External providers sit behind adapters (`kyc`, `payments`, `notify`, `esign`), so a provider can be swapped without touching screens.

## 2. Tenancy lifecycle (core state machine)

```mermaid
stateDiagram-v2
  [*] --> Vacant: property added
  Vacant --> Invited: landlord invites tenant
  Invited --> KYCPending: tenant not verified
  Invited --> TermsDraft: tenant already verified
  KYCPending --> TermsDraft: KYC verified
  TermsDraft --> AwaitingAcceptance: landlord sends terms
  AwaitingAcceptance --> TermsDraft: tenant requests changes
  AwaitingAcceptance --> Active: tenant accepts<br/>(property → occupied, deposit charge, agreement draft)
  Active --> Active: monthly charges / payments / issues
  Active --> NoticeGiven: tenant gives notice<br/>(property → under_notice)
  NoticeGiven --> Settlement: vacate date reached + move-out inspection
  Settlement --> Closed: both confirm settlement
  Closed --> [*]: property → vacant, ratings
```

`tenancies.status` stores this state. Each transition is an RPC that checks the caller's role and the current state.

## 3. Key flows

### Payment (screenshot or UPI deep link)
```mermaid
sequenceDiagram
  actor T as Tenant
  participant App
  participant DB as Postgres (RLS)
  participant S as Storage
  actor L as Landlord
  T->>App: Pay now (upi://pay…) or Upload proof
  App->>S: upload screenshot (private bucket)
  App->>DB: insert payment (status=pending)
  DB-->>L: realtime + push "payment to review"
  L->>App: confirm / reject
  App->>DB: rpc confirm_payment(id)
  DB->>DB: status=confirmed, balance recomputed
  DB-->>App: trigger → Edge Fn generates receipt PDF + notifies tenant
```

### Payment (Razorpay)
```mermaid
sequenceDiagram
  actor T as Tenant
  participant App
  participant F as Edge Fn razorpay-order
  participant R as Razorpay
  participant W as Edge Fn razorpay-webhook
  participant DB as Postgres
  T->>App: Pay online
  App->>F: create order (charge ids)
  F->>DB: insert payment (pending, order_id)
  F->>R: create order
  R-->>App: checkout
  R->>W: payment.captured webhook
  W->>W: verify HMAC signature
  W->>DB: payment → confirmed, receipt
```

### Identity verification
1. The landlord invites a tenant. If `profiles.kyc_status = verified`, this step is skipped.
2. Otherwise `kyc-start` creates a DigiLocker session with the provider and the app opens it in the browser.
3. The provider calls `kyc-callback`. The function stores only the masked Aadhaar, the name match and `verified_at`, and never stores the full number.
4. **Fallback:** the tenant uploads an ID and a selfie to the private `kyc` bucket. The landlord reviews and approves, and the method is recorded as `manual`.

### Agreement generation
Accepting the terms triggers `agreement-generate`. It takes the template for the property's category and state, fills it from the profiles, property and terms, and renders the HTML to a PDF. The SHA-256 hash of the PDF is then stored and the file saved to the `agreements` bucket. Next, the PDF goes for e-sign: Aadhaar e-Sign through the provider, or an in-app OTP signature as fallback. After both parties sign, the agreement status becomes `signed` and the PDF is added to the document vault.

### Move-out settlement
The tenant submits a notice, and `notice_short_by_days` is computed from the notice period in the terms. After the move-out inspection, a diff against the move-in inspection suggests damage deductions. The settlement is calculated as **deposit − unpaid dues − damages − notice shortfall (rent/30 × days)**. Both parties confirm, which runs `close_tenancy()`.

## 4. Data model

```mermaid
erDiagram
  profiles ||--o{ properties : owns
  profiles ||--o{ property_members : manages
  properties ||--o{ property_members : has
  properties ||--o{ property_photos : has
  properties ||--o{ tenancies : has
  properties ||--o{ expenses : has
  properties ||--o{ meter_readings : has
  profiles ||--o{ tenancies : "rents (tenant)"
  tenancies ||--o{ tenancy_terms : "versioned"
  tenancies ||--o{ agreements : has
  tenancies ||--o{ charges : has
  tenancies ||--o{ payments : has
  tenancies ||--o{ issues : has
  issues ||--o{ issue_events : timeline
  tenancies ||--o{ inspections : "move-in / move-out"
  inspections ||--o{ inspection_items : has
  tenancies ||--o| move_out_notices : has
  tenancies ||--o| settlements : has
  tenancies ||--o{ documents : vault
  tenancies ||--o{ messages : chat
  tenancies ||--o{ ratings : after_close
  profiles ||--o{ vendors : saves
  agreement_templates ||--o{ agreements : renders
```

Full column lists are in [PLAN.md](PLAN.md#data-model-supabasemigrations).

**Money rules**
- Amounts are stored as `bigint` paise, never floats.
- Balance = Σ charges − Σ confirmed payments.
- Payments are allocated to the oldest charges first (FIFO), which gives each month its status: paid, partial, pending or overdue.

**Access (RLS) summary**

| Data | Landlord / manager | Tenant | Public |
|---|---|---|---|
| Property details and photos | own properties | own tenancy's property | vacant + `listed_publicly`, locality only |
| Tenancy, terms, charges, payments | own properties (managers cannot edit terms or settlement) | own tenancy | — |
| Payment status change | confirm/reject | — (insert pending only) | — |
| KYC documents | the tenant's file while the tenancy is pending | own | — |
| Issues, chat, documents | own properties | own tenancy | — |
| Expenses, vendors | own | — | — |

## 5. App structure

```
src/
  app/                       # Expo Router — screens only
    _layout.tsx              # providers, auth gate, role redirect
    (auth)/  login, signup, role
    (landlord)/              # tab layout
      dashboard, properties/, tenancies/[id]/ (ledger, terms, agreement,
      inspection, settlement), approvals, issues/, expenses, analytics, more
    (tenant)/                # tab layout
      home, ledger, pay, issues/, agreement, notice, search, analytics, more
  features/                  # per-domain hooks + components
    properties/ tenancies/ payments/ issues/ agreements/ analytics/ chat/ ...
  lib/
    supabase.ts              # client (AsyncStorage session)
    money.ts                 # paise ↔ ₹, en-IN formatting
    ledger.ts                # pure balance/status/settlement maths (unit-tested)
    upi.ts                   # upi:// link builder
    adapters/ kyc.ts payments.ts notify.ts esign.ts
    i18n/ en.json hi.json
  components/                # shared UI (Paper-based)
supabase/
  migrations/                # schema, RLS, RPCs, cron jobs
  functions/                 # razorpay-order, razorpay-webhook, kyc-start, kyc-callback,
                             # agreement-generate, receipt-generate, notify, reminders
  tests/                     # RLS tests (pgTAP)
docs/  PLAN.md ARCHITECTURE.md
```

**Client patterns**
- TanStack Query handles caching and refetching. Realtime events invalidate queries for approvals, chat and issues.
- Role routing: the root layout reads the profile and redirects to `(landlord)` or `(tenant)`. A user with both roles gets a switch.
- Offline: cash payments and meter readings are written to a local queue, and the queue is replayed on reconnect. Each item carries a client UUID so a replay cannot create duplicates.
- All text goes through i18next, with English and Hindi to start.

## 6. Background jobs (pg_cron)

| Job | Schedule | Action |
|---|---|---|
| `generate_monthly_charges` | daily 00:30 IST | rent + fixed utilities for tenancies whose cycle starts today (idempotent on tenancy+period+type) |
| `apply_escalation` | daily | raise rent on anniversary per `escalation_pct`, new terms version |
| `due_reminders` | daily 09:00 IST | T-3, due day, overdue +1/+7 → `notify` |
| `late_fees` | daily | add late fee where terms allow |
| `expiry_alerts` | daily | agreements ending in 30 days |

## 7. Security & compliance
- RLS is enabled on every table, and pgTAP tests cover cross-tenant access.
- Private buckets are read only through short-lived signed URLs.
- Aadhaar: only the last 4 digits are stored, and the full number is never logged. This follows UIDAI rules and the DPDP Act 2023. Users give consent before KYC, and the app needs a data deletion flow.
- Webhooks are checked by verifying the HMAC signature. Secrets live only in Edge Function env vars.
- Agreement PDFs are hashed so later tampering can be detected. Templates must be reviewed by a lawyer.

## 8. Environments & delivery
- **Supabase:** separate `dev` and `prod` projects. Migrations go through the Supabase CLI, and CI runs the migrations plus the pgTAP and Jest tests.
- **App:** a development build is needed because of native modules. EAS Build is used for store builds and EAS Update for OTA fixes.
- **Config:** `.env` holds `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`. Every other key is server-side only.

## 9. Later phase: marketplace
Property photos, details, PostGIS location and the `listed_publicly` flag already exist. To turn the app into a marketplace, these still need to be added: public listing pages, enquiries/leads, a visit scheduler, and ratings shown on profiles.
