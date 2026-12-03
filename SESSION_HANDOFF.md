# MTN-SPEC & Econet E-Novate 2026 — Session Handoff & Next Steps

Last Saved: 2026-12-03

---

## 1. Saved Repositories & Files (All Work Persisted)
1. **Main Website & Flagships (`MTN-spec/mwanawev-website`, branch `master`)**
   - Latest commit: `826df0c`
   - Includes: Mineral Hub (596 reprojected Mimosa boreholes, AI Neural Core Telemetry, PostGIS router `api-config.js`, AI Geological Advisor `geological-advisor.js`), unified SSO/RBAC/OTP gate (`mtnspec-auth.js`, zero emojis, configurable video backgrounds), circular SVG favicons (`favicons/*.svg`), and `agrishield.co.zw` links.
2. **National Mineral Intelligence Hub Backend (`MTN-spec/The-National-mineral-Intelligence-Hub`, PRIVATE, branch `main`)**
   - Latest commit: `0071a3e`
   - Includes: `api.py`, `db.py`, `database/schema.sql`, `database/schema_analytics.sql` (13 tables including `platform_users`, `auth_otp_codes`, `auth_sessions_audit`, `revoked_tokens`, `security_audit_events`, `flagship_media_config`), `scripts/ingest_to_postgis.py`, and `render.yaml`.
3. **AgriShield — Econet E-Novate 2026 (`MTN-spec/agrishield-live`, branch `main`)**
   - Latest commit: `30ba2cc`
   - Includes: `agrishield_api.py` (13 routes: PostGIS parcels, Deep Yield & Credit Score engine, Tranche 1/2/3 unlocker, Dual-index Parametric VCI EcoCash payouts, DJI M3 EXIF GPS & VARI/ExG analyzer, CAIMEX prompt integration), `schema_agrishield.sql`, `index.html`, `app.js`, `CNAME` (`agrishield.co.zw`), `render.yaml`.
4. **Documents Saved Locally**
   - `econet-enovate-2026/AgriShield_Problem_Statement_and_Evidence.docx` (Times New Roman 12 pt, 1.5 line spacing, 8 verified citations)
   - `company-profile/Quotation_Mineral_Mapping_USD700.html` ($700 USD quotation, J17 Nil T/Ship, Zvishavane)

---

## 2. Exact Step-by-Step Checklist (What To Do Next)

### Step A — Provision Cloud PostGIS Database (Neon, ~2 mins)
1. Go to `https://neon.tech` and sign in with GitHub (`MTN-spec`).
2. Create a PostgreSQL 16 project (`nmih-production`).
3. Copy the `DATABASE_URL` connection string (`postgresql://...?sslmode=require`).

### Step B — Deploy Both Backends on Render (~5 mins)
1. Go to `https://render.com` and sign in with GitHub (`MTN-spec`).
2. **Deploy AgriShield API**: New Blueprint -> select `MTN-spec/agrishield-live` -> set `DATABASE_URL`, `CAIMEX_API_BASE`, `CAIMEX_API_KEY`, `CAIMEX_MODEL`.
3. **Deploy Mineral Hub / SSO API**: New Blueprint -> select `MTN-spec/The-National-mineral-Intelligence-Hub` -> set `DATABASE_URL`, `GEMINI_API_KEY`, `SMTP_USER` (your Gmail), `SMTP_PASS` (Google App Password).

### Step C — Connect Domains in Cloudflare / DNS (~3 mins)
1. For **`agrishield.co.zw`**:
   - Add 4 `A` records `@` -> `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`.
   - Add `CNAME` `www` -> `mtn-spec.github.io`.
   - Add `CNAME` `api` -> your Render `agrishield-geoai-api` `.onrender.com` URL.
2. For **`mtnspec.co.zw`**:
   - Add `CNAME` `api` -> your Render `national-mineral-intelligence-hub` `.onrender.com` URL.

### Step D — Seed PostGIS & Test DJI M3 + CAIMEX (On Weekend Wi-Fi)
1. Run `python scripts/ingest_to_postgis.py` with `$env:DATABASE_URL` set to load all 596 Mimosa boreholes, faults, resource blocks, and telemetry.
2. Download a few DJI Mavic 3 images from Google Drive and test them on `https://agrishield.co.zw` (EXIF GPS + VARI/ExG + CAIMEX prompt audit) ahead of **8 December 2026 @ 2:00 PM GMT+2** Devpost submission.
