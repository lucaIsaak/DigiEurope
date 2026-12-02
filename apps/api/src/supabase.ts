import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Connection to Supabase, prepared for the move away from the JSON store.
 * Nothing in the demo uses it yet: `Store` still persists to store.json.
 * The schema lives in supabase/migrations.
 *
 * Server side only: the service role key bypasses row level security, so it must never reach the browser.
 */
let client: SupabaseClient | null | undefined;

export function supabase(): SupabaseClient | null {
  if (client !== undefined) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  client = url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  return client;
}

export type SupabaseStatus =
  | { state: "not_configured" }
  | { state: "connected"; schema: boolean }
  | { state: "error"; message: string };

/** Reaches the database and reports whether the schema from the migrations is there. Never throws. */
export async function checkSupabase(): Promise<SupabaseStatus> {
  const db = supabase();
  if (!db) return { state: "not_configured" };
  try {
    const { error } = await db.from("offices").select("id", { head: true, count: "exact" });
    if (!error) return { state: "connected", schema: true };
    // 42P01 / PGRST205: the table does not exist, so the connection works but the migration has not run.
    if (error.code === "42P01" || error.code === "PGRST205") return { state: "connected", schema: false };
    return { state: "error", message: error.message };
  } catch (err) {
    return { state: "error", message: err instanceof Error ? err.message : String(err) };
  }
}
