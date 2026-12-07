# KOVA Supabase Setup & Migration Guide

## 1. Create a Supabase Project
1. Create a new project in the Supabase Dashboard.
2. Copy the **Project URL** and **Anon (public) key** from **Project Settings -> API**.
3. Set the following variables in your `.env` file (never commit `.env`):
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`

## 2. Run Database & Storage Migrations
Execute the SQL migration files in order inside the **Supabase SQL Editor** (or via `supabase db push` if using the Supabase CLI):
1. `supabase/migrations/202612030001_kova_schema.sql` — Creates all 9 PostgreSQL tables, constraints, triggers, and indexes.
2. `supabase/migrations/202612030002_kova_rls.sql` — Enables Row-Level Security and creates participant-scoped access policies.
3. `supabase/migrations/202612030003_kova_storage.sql` — Provisions private `profile-avatars` and `project-deliverables` buckets with access policies.
4. `supabase/migrations/202612030004_kova_grants.sql` — Grants `authenticated` role privileges across all 9 tables and RLS helper functions.
5. `supabase/migrations/202612030005_kova_onchain_records.sql` — Adds `onchain_records` for X Layer Testnet & TapeOut TAP-02 transaction tracking.
6. `supabase/migrations/202612050001_kova_invitations.sql` — Provisions `proposal_invitations`, duplicate-invite guards, token-hashed registration preview, and verified account claiming RPCs.
7. `supabase/migrations/202612050002_kova_provider_discovery.sql` — Adds discovery columns to `profiles` (`is_discoverable`, `country`, `availability_status`, rates, `portfolio_items`), privacy-safe discovery RPCs without PII, and avatar access policies.
8. `supabase/migrations/202612060001_kova_security_hardening.sql` — Tightens direct table mutation privileges, protects immutable columns, and installs atomic `SECURITY DEFINER` RPCs for proposal negotiation, deliverables, payouts, disputes, and on-chain records.
9. `supabase/migrations/202612070001_kova_profiles_grants_and_proposal_fix.sql` — Restores `authenticated` role grants on `profiles`/`proposals`/`proposal_versions` and replaces direct `profiles` subqueries inside RLS policies with `SECURITY DEFINER` helpers (`can_propose_to_provider`, `is_discoverable_provider`).

## 3. Configure Authentication Providers
In **Authentication -> Providers** and **URL Configuration**:
1. Enable **Email** provider (keep email confirmation enabled for production verification).
2. Enable **Google** provider with your Google OAuth Client ID and Client Secret from Google Cloud Console.
3. Add your app URLs to **Redirect URLs**:
   - `http://localhost:3000/auth/callback`
   - `http://localhost:3000/auth/reset-password`
   - Plus your deployed production URL equivalents.
