# Pop Picker — Classroom Game Hub Setup Guide

Pop Picker is a lightweight, zero-build-step multiplayer Classroom Game Hub built with vanilla HTML/CSS/JS and Supabase Realtime, hardened for **50–120+ concurrent students** on the Supabase Free tier (with an automatic `BroadcastChannel` local multi-tab fallback).

---

## 1. Supabase Setup (Real-Time Multi-Device Phones & Projector)

1. Open your [Supabase Dashboard](https://supabase.com/dashboard) and select your project.
2. Go to **SQL Editor** → **New Query**.
3. Copy and paste the entire contents of `supabase_schema.sql` and click **Run**.
   - Creates `classes` and `class_students` with `REPLICA IDENTITY FULL` and composite indexes `(class_id, joined_at)` and `(class_id, is_picked)`.
   - Adds both tables to `supabase_realtime`.
   - Enforces Row-Level Security with column-level protection hiding `host_token` from `anon`/`authenticated`.
   - Installs `join_class_by_code` (duplicate-name safe + reconnect-safe) and host-token-verified RPCs.
4. Open `POPPICKERFINALS/POPPICKERFINALS/config.js` and verify `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` match **Project Settings → API Keys**.

> **Zero-Config Local Demo Mode:** If `config.js` has placeholder keys or if `supabase_schema.sql` hasn't been executed yet, Pop Picker automatically falls back to **Local Multi-Tab Mode** (`BroadcastChannel` + `localStorage`).

---

## 2. High-Scale Architecture Notes (50–120+ Students)

- **Asymmetric Realtime:** Only the Host subscribes to `postgres_changes` on `class_students` (with 250ms batched DOM/canvas updates). Student phones subscribe ONLY to a single Broadcast channel (`room:CODE`) for coarse events—preventing `N × N` fan-out storms.
- **No Presence:** Realtime Presence is never used, staying comfortably within Supabase Free tier limits.
- **Pre-Class Stress Test:** Click `⚙️` on the Host Dashboard to run **+ Simulate 60 Students** and test your projector readability across all 3 games, then click **Clear Test Bots** before students scan in.

---

## 3. Local Development

Serve `POPPICKERFINALS/POPPICKERFINALS` with any static HTTP server:

```bash
# Using Python
python -m http.server 8080 --directory POPPICKERFINALS/POPPICKERFINALS

# Or using Node / npx
npx serve POPPICKERFINALS/POPPICKERFINALS -l 8080
```

Then open `http://localhost:8080` in your browser.

---

## 4. Deploy to Netlify (Zero Build Step)

### Option A: Connect Git Repository
1. Push this repository to GitHub.
2. In Netlify, choose **Add new site → Import an existing project**.
3. Netlify automatically reads `netlify.toml` (`publish = "POPPICKERFINALS/POPPICKERFINALS"`), with no build command needed.
4. Click **Deploy site**.

### Option B: Netlify Drop
Drag and drop the `POPPICKERFINALS/POPPICKERFINALS` folder directly onto [app.netlify.com/drop](https://app.netlify.com/drop).
