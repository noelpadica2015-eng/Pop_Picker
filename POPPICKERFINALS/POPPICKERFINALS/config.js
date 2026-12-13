// Pop Picker — Classroom Game Hub Configuration
// Replace these with your own Supabase project URL and publishable (anon) key.
// Set PUBLIC_APP_URL (e.g. "https://pop-picker.netlify.app") to force QR codes
// and Copy Join Links to always point to your clean production URL.

export const SUPABASE_URL = "https://nijsdlcuufnlxhmjrmsq.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_994EiMgUvh_z8a-4Nzoxlg_NLhcV7e7";
export const PUBLIC_APP_URL = "";

export function isSupabaseConfigured() {
  const url = String(SUPABASE_URL || "").trim();
  const key = String(SUPABASE_PUBLISHABLE_KEY || "").trim();
  if (!url || !key) return false;
  if (url.includes("YOUR_PROJECT") || key.includes("YOUR_SUPABASE")) return false;
  return url.startsWith("https://") && key.length > 20;
}
