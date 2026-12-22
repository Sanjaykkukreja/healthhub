// HealthHub · delete-account Edge Function
//
// Deploy with: supabase functions deploy delete-account
// (no new secrets needed — SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are
// already available to every Edge Function automatically.)
//
// Why this has to be a server function: deleting an auth user requires the
// service-role key, which must never reach client code (same reason the `ai`
// function exists instead of calling Anthropic directly from app.js).
//
// What it does: verifies the caller's own access token, deletes their uploaded
// documents (Supabase refuses to delete a user who still owns stored files, and
// the database cascade never touches files), then deletes their auth.users row. Every table was built with
// `owner_id uuid references auth.users on delete cascade`, so that one
// delete cascades through family_members, medical_records, episodes,
// followups, lab_values, medicines, doctors, home_insights, ai_usage and
// profiles automatically — run schema-update-account-lifecycle.sql's
// verification query first to confirm that holds for every table in your
// actual database before relying on this in production.

import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing Authorization header" }), { status: 401, headers: corsHeaders });
    }

    // Client bound to the CALLER's token, only to find out who they are.
    const callerClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: { user }, error: userErr } = await callerClient.auth.getUser();
    if (userErr || !user) {
      return new Response(JSON.stringify({ error: "Not authenticated" }), { status: 401, headers: corsHeaders });
    }

    // Separate admin client with the service-role key — this is the only
    // place in the whole app that key is used, same as the `ai` function.
    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    // Uploads live in one flat folder per user: <user id>/<timestamp>.<ext>
    const bucket = adminClient.storage.from("medical-documents");
    while (true) {
      const { data: files, error: listErr } = await bucket.list(user.id, { limit: 100 });
      if (listErr) throw listErr;
      if (!files || files.length === 0) break;
      const { data: removed, error: removeErr } = await bucket.remove(files.map((f) => `${user.id}/${f.name}`));
      if (removeErr) throw removeErr;
      if (!removed || removed.length === 0) throw new Error("Could not remove stored documents");
    }

    const { error: deleteErr } = await adminClient.auth.admin.deleteUser(user.id);
    if (deleteErr) {
      return new Response(JSON.stringify({ error: deleteErr.message }), { status: 500, headers: corsHeaders });
    }

    return new Response(JSON.stringify({ success: true }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Delete failed" }), { status: 500, headers: corsHeaders });
  }
});
