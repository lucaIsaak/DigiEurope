import { checkSupabase } from "./supabase.js";

/** `npm run db:check -w @digieurope/api`: tells whether Supabase is reachable and the schema is in place. */
const status = await checkSupabase();
switch (status.state) {
  case "not_configured":
    console.log("Supabase not configured: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.");
    break;
  case "connected":
    console.log(status.schema ? "Supabase connected, schema present." : "Supabase connected, schema missing: apply supabase/migrations.");
    break;
  case "error":
    console.error(`Supabase error: ${status.message}`);
    process.exit(1);
}
