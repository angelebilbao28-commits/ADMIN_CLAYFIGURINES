# MiniLikha Clay Figurines — Standalone Admin & Storefront Backend

Standalone React (JSX) + Vite + Node.js / Express.js application connected to the existing Supabase database (`adbwgkasyypnjyivwgej`).

## Project Structure

- `backend/` — Unified Express.js REST API serving both the **Admin System** (`/api/admin/*`) and the **Customer Storefront** (`/api/*`, `/api/auth/*`, `/api/orders/*`).
- `frontend/` — MiniLikha Admin Dashboard (React + JSX + Vite + Tailwind CSS v4) running on port `5174`.
- `supabase/migrations/` — Historical database migrations preserved for reference.

The Customer Storefront (`angele`) runs on port `5173` and connects to this same `backend/` server via its `/api` Vite proxy.

## Environment Setup

1. Copy `backend/.env.example` to `backend/.env` and fill in your Supabase credentials:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server-only — never expose in frontend)
2. Optionally copy `frontend/.env.example` to `frontend/.env` (defaults work out of the box with Vite proxy).

## Running Locally

Install dependencies:
```bash
npm run install:all
```

Test Supabase connection:
```bash
npm run test:db
```

Start the servers in separate terminals:
1. **Unified Backend (`http://localhost:3001`)**:
   ```bash
   npm run dev:backend
   ```
2. **Admin Frontend (`http://localhost:5174`)**:
   ```bash
   npm run dev:frontend
   ```
3. **Storefront (`http://localhost:5173`)** (inside the `angele` folder):
   ```bash
   npm run dev
   ```

# ADMIN_CLAYFIGURINES
# ADMIN_CLAYFIGURINES
