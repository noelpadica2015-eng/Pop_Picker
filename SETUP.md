# Pop Picker — Multiplayer Setup Guide (Supabase + Google OAuth)

Follow these steps to connect Pop Picker to your Supabase project and test real-time Teacher + Student multiplayer locally or on any static host (Netlify, Vercel, GitHub Pages).

---

## 1. Create a Supabase Project & Run the SQL Schema

1. Go to [Supabase Dashboard](https://supabase.com/dashboard) and click **New Project**.
2. Wait ~1 minute for the database to finish provisioning.
3. Open **SQL Editor** in the left sidebar → click **New query**.
4. Copy the entire contents of [`supabase_schema.sql`](./supabase_schema.sql), paste it into the editor, and click **Run**.
   - This creates `profiles`, `classes`, and `class_students` with `UNIQUE (class_id, user_id)`, strict Row Level Security (RLS) policies, `join_class_by_code` & `choose_challenge_number` RPCs, `REPLICA IDENTITY FULL`, and Realtime publications.

---

## 2. Enable Google OAuth (Google Cloud Console + Supabase)

### A. Get your Supabase Callback URL
1. In Supabase Dashboard, go to **Authentication → Providers → Google**.
2. Copy the **Callback URL (for OAuth)** shown there, e.g.:
   `https://<your-project-ref>.supabase.co/auth/v1/callback`

### B. Create Google OAuth Credentials
1. Open [Google Cloud Console](https://console.cloud.google.com/) and select or create a project.
2. Go to **APIs & Services → OAuth consent screen** (or **Google Auth Platform → Branding / Audience**):
   - Choose **External**, enter an App Name (`Pop Picker`), support email, and save.
3. Go to **APIs & Services → Credentials → + Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorized JavaScript origins:
     - `http://127.0.0.1:8080`
     - `http://localhost:8080`
     - *(plus your production URL later, e.g. `https://your-site.netlify.app`)*
   - Authorized redirect URIs:
     - Paste your Supabase Callback URL: `https://<your-project-ref>.supabase.co/auth/v1/callback`
4. Click **Create**, then copy the **Client ID** and **Client Secret**.

### C. Paste into Supabase Auth Settings
1. Back in Supabase Dashboard → **Authentication → Providers → Google**:
   - Toggle **Enable Sign in with Google** ON.
   - Paste your Google **Client ID** and **Client Secret**, then click **Save**.
2. Go to **Authentication → URL Configuration**:
   - Set **Site URL** to `http://127.0.0.1:8080` (or your deployed URL).
   - Under **Redirect URLs**, add:
     - `http://127.0.0.1:8080/**`
     - `http://localhost:8080/**`
     - *(and your production domain when deploying)*

---

## 3. Add Your Supabase Keys to `config.js`

1. In Supabase Dashboard, open **Project Settings → API**.
2. Copy your **Project URL** and **`anon` `public`** key.
3. Open [`POPPICKERFINALS/POPPICKERFINALS/config.js`](./POPPICKERFINALS/POPPICKERFINALS/config.js) and replace the placeholders:
   ```js
   export const SUPABASE_URL = "https://YOUR-PROJECT-REF.supabase.co";
   export const SUPABASE_ANON_KEY = "eyJhbGciOi...";
   ```
   *(The `anon` key is safe to expose in static frontend code because Row Level Security policies in `supabase_schema.sql` enforce all permissions on the server.)*

---

## 4. Run Locally & Test Teacher + Student in Two Windows

Start any static file server from the `POPPICKERFINALS/POPPICKERFINALS` folder:

```bash
python -m http.server 8080 --bind 127.0.0.1 --directory POPPICKERFINALS/POPPICKERFINALS
```

Then test the full real-time classroom loop:

1. **Window 1 (Normal Browser — Teacher):**
   - Open `http://127.0.0.1:8080`.
   - Click **Continue with Google** → choose **I'm a Teacher**.
   - Enter a class name and click **+ Create Class** → copy the 6-character **Class Code**.
2. **Window 2 (Incognito / Private Window — Student):**
   - Open `http://127.0.0.1:8080`.
   - Click **Continue with Google** (sign in with a second Google account) → choose **I'm a Student**.
   - Paste the 6-character **Class Code**, verify your display name, and click **Join Class**.
3. **Verify Real-Time Sync:**
   - The student appears instantly in the Teacher's **Live Roster** and floats as a balloon on the Teacher's stage.
   - Click **Pop / Pick Random Student** (or click a balloon) on the Teacher screen:
     - The balloon bursts on both screens, confetti plays, and the picked student gets **"🎉 YOU WERE PICKED! 🎉"** with chime/vibration (while student BGM remains muted).
     - Tap number `1`, `2`, or `3` on **either** the Student's screen or the Teacher's screen — the chosen question and countdown timer sync immediately across both windows.
   - Test **Lock Class**, **Kick (`✕`)**, **Reset Pool**, **End Class**, and refreshing either browser tab to confirm automatic session + class restoration.

---

## Deploying as a Static Site

Deploy the `POPPICKERFINALS/POPPICKERFINALS` directory directly to **Netlify**, **Vercel**, or **GitHub Pages** (no build command required — publish directory: `POPPICKERFINALS/POPPICKERFINALS`). Remember to add your live URL to Supabase **Authentication → URL Configuration → Redirect URLs** and Google Cloud **Authorized JavaScript origins**.
