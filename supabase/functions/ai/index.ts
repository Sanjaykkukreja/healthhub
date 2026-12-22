// HealthHub · ai Edge Function
//
// Deploy with: supabase functions deploy ai
// REPLACES the version currently running in Supabase. That version accepts the
// public anon key, which is visible in config.js, so anyone could spend your
// Anthropic credit. This one only answers signed-in users, within their quota.
//
// Before deploying: run schema-update-account-lifecycle.sql, and keep a copy of
// the current function from the Supabase dashboard in case you need to go back.
// Uses the ANTHROPIC_API_KEY secret you already have.

import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// The server picks the model, not the browser. To move to a newer model, change
// this one line and redeploy — no app update needed.
const MODEL = "claude-sonnet-4-6";
const MAX_OUTPUT_TOKENS = 3200;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  try {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // The anon key is a valid token but not a user, so it stops here.
    const { data: { user }, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !user) return reply(401, { error: "Please sign in to use AI features." });

    const body = await req.json();
    if (!Array.isArray(body?.messages) || body.messages.length === 0) return reply(400, { error: "No message to send" });

    const { data: allowed, error: quotaErr } = await admin.rpc("check_and_increment_usage", { p_owner_id: user.id });
    if (quotaErr) return reply(500, { error: "Usage check failed" });
    if (!allowed) {
      return reply(429, { error: "Weekly AI limit reached. It refills within 7 days. You can still add records manually." });
    }

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: Math.min(Number(body.max_tokens) || 1000, MAX_OUTPUT_TOKENS),
        messages: body.messages,
        ...(body.system ? { system: body.system } : {}),
      }),
    });
    return reply(res.status, await res.json());
  } catch (_e) {
    return reply(500, { error: "AI request failed" });
  }
});
