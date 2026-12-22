# Updating Your Live Vercel Deployment to Turso + Full SaaS Auth

Since your Vercel project is **already live**, follow these steps in order so there is zero data loss and zero downtime.

---

## Step 1 — Create Your Free Turso Database

1. Go to [turso.tech](https://turso.tech) and sign in (Starter free plan — no credit card required: 500 DBs, 5 GB storage, 10M writes/month).
2. Create a database named `kairali-fresh` (via the web dashboard **Create Database** button or CLI):
   ```bash
   turso auth login
   turso db create kairali-fresh
   ```
3. Copy both values:
   - **Database URL:** `turso db show kairali-fresh --url` → looks like `libsql://kairali-fresh-<org>.turso.io`
   - **Auth Token:** `turso db tokens create kairali-fresh` → long JWT token

---

## Step 2 — Initialize & Seed Turso Once

From your project root on your computer:

```bash
source backend/.venv/bin/activate
export TURSO_DATABASE_URL="libsql://kairali-fresh-<org>.turso.io"
export TURSO_AUTH_TOKEN="<paste-your-turso-token>"
python -m backend.db.seed --turso
```

This creates the full schema, default `Kairali Fresh` store profile, sample supermarket inventory/sales/purchases/customers, and the 3 pilot staff accounts (safe to re-run — skips existing records).

---

## Step 3 — Update Environment Variables in Your Existing Vercel Project

Open **Vercel Dashboard → Your Project → Settings → Environment Variables**, and add (for **Production** and **Preview**):

| Name | Value | Required |
| --- | --- | --- |
| `TURSO_DATABASE_URL` | `libsql://kairali-fresh-<org>.turso.io` | Yes |
| `TURSO_AUTH_TOKEN` | `<paste-your-turso-token>` | Yes |
| `SECRET_KEY` | Run `python3 -c "import secrets; print(secrets.token_hex(32))"` | Yes |
| `APP_ENV` | `production` | Yes |
| `DEMO_LOGIN_ENABLED` | `true` *(for company tester review)* or `false` *(for real counter)* | Optional |
| `ALLOWED_ORIGINS` | `https://<your-live-domain>.vercel.app` | Recommended |

> Note: Leaving `DEMO_LOGIN_ENABLED=true` during company QA lets testers click any role button on the login screen. Switch it to `false` and change default passwords in **Account → Staff Accounts** before going live with real cash.

---

## Step 4 — Commit, Push & Trigger Auto-Redeploy on Vercel

```bash
git status
git add .
git commit -m "feat: add Turso cloud DB, RBAC auth, UPI, returns, and QA hardening"
git push origin main
```

Vercel automatically builds and promotes the updated deployment (usually ~45 seconds). If you added env vars *after* pushing, trigger **Deployments → Latest → Redeploy**.

---

## Step 5 — Verify Live Deployment (60-Second Smoke Check)

1. Open `https://<your-live-domain>.vercel.app/api/health` — confirm:
   ```json
   { "status": "ok", "database": "ready", "db_provider": "turso" }
   ```
2. Open `https://<your-live-domain>.vercel.app` — confirm the **Staff Sign In** screen shows the **Turso Cloud** badge.
3. Sign in as **Owner** (`owner@kairalifresh.in` / `owner123`), add a test product, refresh twice (and check after 5 minutes) — confirm it persists.
4. Click **Account** (top right) → verify Store Profile and Staff Accounts load, and test **Disable/Enable** or adding a staff user.
5. Sign out and sign in as **Cashier** (`cashier@kairalifresh.in` / `cashier123`) — confirm `Purchases`, `Suppliers`, and `Reports` are hidden in navigation and restricted server-side.

---

## Company Tester Credentials (Current Seeded Supermarket Data)

| Role | Name | Email | Password | What to Test |
| --- | --- | --- | --- | --- |
| **OWNER** | Arun Kumar | `owner@kairalifresh.in` | `owner123` | Full access: Store Profile, Staff Accounts (Add/Disable), Bill **Return / Void**, all Reports & CSV exports |
| **MANAGER** | Divya Menon | `manager@kairalifresh.in` | `manager123` | Products CRUD, Inventory adjustments & low-stock alerts, Suppliers, Purchases, Reports & CSV exports |
| **CASHIER** | Vishnu Nair | `cashier@kairalifresh.in` | `cashier123` | Fast Billing (`CASH` / `UPI` / `DEBIT` / `CREDIT`), Customer creation & credit settlement, catalog search (English + Malayalam) |

---

## Local Offline Development (SQLite)

Without `TURSO_DATABASE_URL`, the app automatically uses local `backend/instance/supermarket.db`:

```bash
source backend/.venv/bin/activate
python -m backend.db.seed
python run.py

# In a second terminal
cd frontend && npm run dev
```
