# Database schema

Source: [supabase/migrations/20261213000000_schema.sql](../supabase/migrations/20261213000000_schema.sql). PostgreSQL (Supabase), third normal form, Row Level Security on every table. Money is `bigint` paise.

## Tables

| Group | Table | Key | Holds |
|---|---|---|---|
| Lookups | `property_types` | code | label, **category** (type → category) |
| | `amenities`, `issue_categories`, `expense_categories`, `document_kinds` | code | label |
| People | `profiles` | id (= auth user) | name, phone, UPI ID, push token |
| | `user_roles` | (user, role) | landlord / tenant |
| | `kyc_submissions` | id | one verification attempt: ID type, last 4 digits, files, status, reviewer |
| Property | `properties` | id | owner, title, type, address, location, area, furnishing, expected rent/deposit, listed flag |
| | `property_amenities` | (property, amenity) | |
| | `property_photos` | id | storage path, order |
| | `property_members` | (property, user) | co-managers |
| Tenancy | `tenancies` | id | property, tenant, invite contact, workflow status, actual start/end |
| | `tenancy_terms` | id; unique (tenancy, version) | rent, due day, deposit, maintenance, late fee, notice, lock-in, escalation, acceptance |
| | `utility_rules` | (terms, utility) | electricity / water: actual, fixed, per unit, included + amount |
| | `terms_clauses` | (terms, position) | custom clause text |
| Money | `charges` | id | type, period, amount, due date |
| | `payments` | id | amount, method, references, proof, review status |
| Issues | `issues` | id | category, priority, title, description, current status |
| | `issue_events` | id | timeline: comments, photos, status changes |
| | `vendors` | id | owner's contacts per issue category |
| Move-out | `move_out_notices` | tenancy | given on, vacate date, reason |
| | `settlements` | tenancy | deposit held and dues at the time, damages, confirmations |
| Records | `agreements` | id | terms version, PDF path, SHA-256, dates, signatures, superseded |
| | `agreement_witnesses` | (agreement, position) | name, address |
| | `inspections` / `inspection_items` | id | move-in/out checklist and signatures |
| | `documents` | id | vault files per tenancy |
| Other | `messages` | id | chat |
| | `notifications` | id | in-app / push queue |
| | `expenses` | id | per property, by category |
| | `ratings` | (tenancy, rater) | stars after closing |

## Derived values (not stored)

These are computed when read, through PostgREST computed fields (`select=*,status`), so they can never disagree with the facts they come from.

| Field | Derived from |
|---|---|
| `profiles.roles`, `email`, `kyc_status`, `masked_id`, `verified_at` | `user_roles`, `auth.users`, `kyc_submissions` |
| `properties.category`, `status`, `lat`, `lng` | `property_types`, open tenancies, `location` |
| `tenancies.terms_version` | highest `tenancy_terms.version` |
| `tenancy_terms.electricity_rule`, `water_rule`, `custom_clauses` | `utility_rules`, `terms_clauses` |
| `move_out_notices.notice_short_by_days` | dates and the notice period in the current terms |
| `settlements.notice_shortfall`, `refund` | rent, shortfall days, deposit, dues, damages |
| `issues.resolved_at` | the resolving status event |
| `agreements.status`, `witnesses`, `terms_version`, `tenancy_id` | signatures / superseded date, witnesses, terms |

## Deliberate choices

- `settlements.deposit_held` and `unpaid_dues` are **snapshots**: the amounts agreed at settlement time, which must not change if the ledger later changes.
- `issues.status` is the current state; `issue_events` is its history.
- `notifications.data` is an opaque deep-link payload, not queried by the database.
- Address parts (locality, city, state) are kept as entered; a city name does not determine a state in India (same names exist in several states), so there is no transitive dependency to remove.
