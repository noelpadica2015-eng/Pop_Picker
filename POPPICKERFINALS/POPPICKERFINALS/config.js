/**
 * Pop Picker — Supabase Configuration
 *
 * Project URL and publishable (anon) key for Supabase Auth, Postgres & Realtime.
 * Safe to include in static frontend code — Row Level Security (RLS) in
 * supabase_schema.sql enforces all database permissions server-side.
 */

export const SUPABASE_URL = "https://nijsdlcuufnlxhmjrmsq.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_994EiMgUvh_z8a-4Nzoxlg_NLhcV7e7";

export const IS_SUPABASE_CONFIGURED =
  typeof SUPABASE_URL === "string" &&
  typeof SUPABASE_ANON_KEY === "string" &&
  SUPABASE_URL.startsWith("https://") &&
  !SUPABASE_URL.includes("YOUR_SUPABASE_URL") &&
  SUPABASE_ANON_KEY.length > 20 &&
  !SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY");
