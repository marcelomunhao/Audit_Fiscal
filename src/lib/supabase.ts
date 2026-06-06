import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL ?? "https://vdjdcoybbqvodrlnjofz.supabase.co";
const SUPABASE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  import.meta.env.VITE_SUPABASE_ANON_KEY ??
  "sb_publishable_zh7_qQYVGJGaqmx6Bl9M2w_DIb5SyIR";

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});

/** Helper: queries no schema audit_fiscal */
export const db = () => supabase.schema("audit_fiscal" as never);

export const STORAGE_BUCKET = "audit-fiscal";
