# Deploying JP's Best in Town on a fresh Vercel setup

Two Vercel projects, both built from the same repository.

## 1. Database (Supabase, new project)
1. Create a new Supabase project in the **Mumbai (ap-south-1)** region.
2. SQL Editor: run `supabase/000_FRESH_SUPABASE_SETUP_JP_BEST_IN_TOWN.sql` once. Run no other SQL file.
3. Authentication → Users: create the first admin user and copy its UUID.
4. Run the commented admin bootstrap statements at the bottom of the setup file with that UUID.
5. Add approved PIN codes to `serviceable_pincodes` and capacity rows to `delivery_slot_capacity`.

## 2. Backend (Vercel project, root directory `backend`)
- Framework: Other. Runtime: Python (`api/index.py`, configured in `backend/vercel.json`).
- Environment variables: Supabase URL and service-role key, Razorpay key and secret, email settings, CORS origins for the frontend domain, PIN allow-list (`SERVICEABLE_PINCODES`), `STOCK_RELEASE_SECRET`, optional `SENTRY_DSN`.
- Use only new keys. Do not reuse keys from any previous project.
- Attach the API domain (e.g. `api.your-domain.example`).

## 3. Frontend (Vercel project, root directory `frontend`)
- Framework: Vite. Build command `npm run build`, output `dist`.
- `frontend/vercel.json` rewrites all routes to `index.html` and sets the security headers and `noindex` for `/search`.
- Environment variables (`VITE_*`, baked in at build time): Supabase URL and anon key, API URL, `VITE_SITE_URL`, `VITE_SERVICEABLE_PINCODES`.
- Attach the storefront domain (e.g. `your-domain.example`).

## 4. Scheduled jobs (Cloudflare Worker, `cloudflare/`)
- Set `BACKEND_URL` in `wrangler.toml` to the new API domain.
- `wrangler secret put STOCK_RELEASE_SECRET` with the same value as the backend.
- `wrangler deploy`. It releases expired stock holds every 5 minutes and sweeps stale shipments daily.
- Vercel Hobby cron is not used: it runs only once a day.

## 5. Placeholders to replace
Search the repo for `jpsbestintowngreens.vercel.app` and `jp-bestintowngreens.vercel.app` and replace them with the real domains before the first deploy.

## 6. Go-live checks
- [ ] Serviceable and unserviceable PIN codes behave correctly.
- [ ] Add to cart, change quantity, and stock limits work.
- [ ] Express, same-day and preorder slots are accepted and rejected correctly.
- [ ] A low-value test order completes with a real Razorpay payment, then cancels and refunds.
- [ ] Admin cancellation restores stock.
- [ ] `/search` is not indexed (check the response headers).
- [ ] Set the food policy, delivery fee, and minimum order value before taking live orders.
