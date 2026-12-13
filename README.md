# 🎈 Pop Picker — Classroom Game Hub

A cheerful, zero-build-step **Kahoot-style real-time multiplayer Classroom Game Hub** built with vanilla HTML, CSS, JavaScript, HTML5 Canvas, Web Audio, and **Supabase Realtime** (with an automatic zero-config `BroadcastChannel` local fallback).

Designed to run smoothly with **50 to 120+ concurrent students** on the **Supabase Free tier** while staying crisp and readable on classroom projectors and mobile phones.

---

## ✨ Key Features

### 1. Kahoot-Style Frictionless Lobby & Mobile Student View
- **Zero-Account Student Join:** Students scan the projector **QR code** (auto-fills `?code=XXXXXX`) or enter the **6-character Class Code** + Display Name + emoji avatar—no login required.
- **Host Live Dashboard:** Displays a scannable projector QR code (clickable to enlarge), live popping Student Wall (auto-switching to a compact 2-column grid at 25+ students), instant student Search/Filter, `Joined | Active | Picked` counters, **Lock/Unlock Room**, **Remove after picked** toggle, **Reset Picked Pool**, and a collapsible **+ Add / Bulk Paste Names** fallback drawer.
- **Student Mobile View:** Strictly hides all teacher controls, mutes background music on student devices, shows synced live round updates, and triggers a full-screen **"IT'S YOUR TURN!"** takeover with confetti, haptic vibrate, chime, and tappable mystery cards.

### 2. Three Switchable Picker Games (1 Live Roster)
Switch games anytime between rounds without losing joined students or picked status:
1. **🎯 Dart Wheel (Hero Mode):** High-DPI 60fps `<canvas>` wheel with offscreen bitmap caching (silky smooth at 100+ slices), bold live **"AIMING AT: [Full Student Name]"** target pill, **Manual Shoot** (`SHOOT DART!`, `Spacebar`, or wheel click) and **Quick Auto-Dart**, flying dart SFX, and physics-stuck dart deceleration.
2. **🎈 Pop Picker (Upgraded Classic Balloon Pop):** Preserves floating sky balloons, Manual/Auto Pop, and resize stability, upgraded with a **24-balloon wave cap** (`Showing 24 of XX remaining`), automatic queue refilling, and a 100% uniformly fair **🎲 Pop Random** picker across ALL remaining students (with spotlight fly-up animation for off-stage students).
3. **🏁 Turbo Sprint Race:** 60fps high-DPI `<canvas>` race with `3-2-1-GO!` countdown, randomized turbo boosts, and photo-finish tension—automatically switching to an **Open Pack Track** for large classes with floating name tags strictly on the **Top 5 Front-Runners** and a live **Top 3 Leaderboard** overlay.

### 3. Custom-First, Zero-Repetition Question Engine
- **Starts Clean (0 Auto-Loaded Questions):** Every new class begins with 0 filler questions so teachers write or paste their own in seconds (Quick Add via `Enter` + collapsible teacher answer/hint, or Bulk Paste with live line count).
- **Name Picker Only Mode:** Skip questions completely (or start with 0 questions) to use Dart Wheel, Balloon Pop, or Sprint Race purely to call on students aloud.
- **Reusable Saved Sets & Opt-In Sample Packs:** Save custom decks in `localStorage` for 1-click reuse next class, or optionally preview and import from 4 curated Starter Packs (*Icebreakers*, *General Trivia*, *Critical Thinking*, *Tech*) via **+ Browse Sample Packs**.
- Tracks `usedQuestionIds` per session (`Remaining: X / Y`) with **3 Mystery Cards** (unchosen cards return to the pool), **Instant Question**, teacher-only **Reveal Answer**, optional Answer Timer (`Off`, `15s`, `30s`, `60s`), and JSON Export/Import.

### 4. Built for 50–120+ Concurrent Students (Supabase Free Tier)
- **Zero Realtime Presence** (avoids the 20 msg/sec Presence ceiling).
- **Strict Asymmetric Subscriptions:** Only the Host subscribes to `postgres_changes` on `class_students` (buffered into `250ms` batched DOM/canvas flushes); Student phones subscribe ONLY to coarse Broadcast events on `room:CODE` (`round_started`, `winner_picked`, `question_revealed`, `card_picked`, `player_kicked`, `class_ended`, `pool_reset`).
- **Join-Storm Protection:** `150ms` audio cooldown on lobby join SFX, Host outbound broadcast rate-guard (`~1–2 msg/sec`), randomized student join/reconnect retry jitter (`300ms–1500ms`), and composite Postgres indexes on `(class_id, joined_at)` and `(class_id, is_picked)`.
- **Built-in QA Stress-Test Mode:** Open `⚙️ Settings` on the Host screen to **+ Simulate 60 Students** and **Clear Test Bots** before class without affecting real students.

---

## 🚀 Quick Start & Deployment

### 1. Supabase Database Setup
1. Open your [Supabase Dashboard](https://supabase.com/dashboard) → **SQL Editor**.
2. Paste the full contents of [`supabase_schema.sql`](./supabase_schema.sql) and click **Run**.
3. Verify `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in [`POPPICKERFINALS/POPPICKERFINALS/config.js`](./POPPICKERFINALS/POPPICKERFINALS/config.js).

### 2. Deploy to Netlify (1-Click / Zero Build Step)
- Connect this GitHub repository to Netlify. It automatically detects [`netlify.toml`](./netlify.toml) (`publish = "POPPICKERFINALS/POPPICKERFINALS"`) with zero build command required.
- Or drag-and-drop `POPPICKERFINALS/POPPICKERFINALS` directly onto [app.netlify.com/drop](https://app.netlify.com/drop).

### 3. Run Locally
```bash
python -m http.server 8080 --directory POPPICKERFINALS/POPPICKERFINALS
```
Open `http://localhost:8080` in your browser. See [`SETUP.md`](./SETUP.md) for detailed configuration and classroom tips.
