# Account Deletion + Usage Quota — what changed and why

## 1. Where things live (GitHub vs Supabase) — this isn't actually an either/or

They do two different jobs and always have:

- **GitHub** holds source code and, via GitHub Pages, serves the *static*
  files (index.html/app.js/config.js/styles.css) — it cannot run any logic
  that needs a secret (API keys, service-role access) or needs to react to
  requests. It's a filing cabinet + a dumb file server.
- **Supabase** is where everything stateful and sensitive already lives: the
  database (RLS-scoped per user), auth, and the Edge Functions that hold your
  Anthropic key and now the service-role key. The quota check and account
  deletion both belong here — there's no alternative that makes sense, since
  GitHub Pages literally cannot execute a function.

So nothing about this change moves anything between the two — it adds one
new Supabase table (`ai_usage`), one new Postgres function, and one new Edge
Function. Git/GitHub's only role is versioning that code before you paste/
deploy it into Supabase, same as every `schema-update-*.sql` file so far.

## 2. Token-cost optimization, concretely

In roughly descending order of impact for what you're actually doing (image/PDF → structured JSON extraction):

1. **You already compress images before sending them to Claude** (resize to
   1600px, JPEG re-encode) — this is the single biggest lever for vision
   costs, since Claude's image pricing scales with pixel dimensions. Keep that.
2. **Prompt caching** on your `EXTRACT_PROMPT` system prompt: since the exact
   same multi-paragraph instructions are sent on every single upload, marking
   that block as a cache breakpoint means every call after the first within
   the cache window is billed at a small fraction of normal input price for
   that portion, instead of full price every time. This is a same-day win
   with no behavior change, just an Edge Function tweak.
3. **Model tiering.** Full document extraction (today's `claude-sonnet-4-6`
   or whatever you've since moved to) makes sense for first-pass reading of a
   messy scanned report. But the Home-page weekly insight generation and the
   report-comparison summary are both lighter reasoning tasks over already-
   structured data — a cheaper/faster-tier model is very likely enough there,
   at a fraction of the per-token cost of the main extraction model. Worth
   A/B-ing the quality difference before committing.
4. **Batch processing** for anything that doesn't need an instant reply — the
   weekly Home-insights refresh across all users is the clear candidate: it
   already runs on a "stale if >7 days" schedule rather than live, so there's
   no UX reason it couldn't run as one nightly batch job touching everyone
   due for a refresh, at roughly half the per-token cost of a normal call.
5. **The quota itself** (below) isn't a cost-optimization in the "cheaper
   per call" sense — it's cost-*bounding*: it guarantees a worst case instead
   of an unbounded one. That matters more than any per-call saving once
   anyone outside your own family can sign up.

## 3. Free vs. paid, and the quota that was just added

Recommendation: **don't build a payment/subscription system yet.** You're not
charging anyone right now, and you decided earlier this isn't going to be
commercialized given how crowded the category already is — adding Stripe/
RevenueCat now would be solving a problem you don't have yet. What you *do*
need regardless of monetization is exactly what just got built: a hard cap
so a stranger (or a bug, or a retry loop) can't run up your personal
Anthropic bill. That's the `ai_usage` table + `check_and_increment_usage()`
function in `schema-update-account-lifecycle.sql`.

- Default: 150 AI scans/month per account — generous for real family use,
  a real ceiling against abuse. Adjust the default in the SQL file before
  running it if you want a different number.
- Enforced **server-side**, inside the `ai` Edge Function, before it ever
  calls Anthropic — not in app.js, which a technically-curious user could
  bypass.
- Visible to the user in Settings (already wired into app.js) as a simple
  progress bar — transparency without needing a billing system behind it.

If you ever do decide to charge (post-TestFlight, if you choose to go
public), this same table is exactly what a paid tier would raise the limit
on — the metering infrastructure doesn't change, only whether `scans_limit`
differs by plan. That decision can wait.

## 4. What to actually do with these files

1. Run `schema-update-account-lifecycle.sql` in the Supabase SQL editor.
   Check its verification query's output — every `owner_id`-referencing
   table should show `delete_rule = CASCADE`. If any table doesn't, account
   deletion won't fully clean that table and it needs the same
   `on delete cascade` added before this is trustworthy.
2. Deploy the new function: `supabase functions deploy delete-account`
   (needs the Supabase CLI logged into your project — `supabase login` /
   `supabase link` if you haven't already).
3. **Add the quota check to your existing `ai` Edge Function** (its source
   isn't in this repo, so this has to be a manual insert): right after you
   authenticate the caller and before the Anthropic API call, add:

   ```ts
   const { data: allowed, error: quotaErr } = await supabaseAdmin.rpc(
     "check_and_increment_usage",
     { p_owner_id: user.id },
   );
   if (quotaErr) {
     return new Response(JSON.stringify({ error: "Usage check failed" }), { status: 500, headers: corsHeaders });
   }
   if (!allowed) {
     return new Response(
       JSON.stringify({ error: "Monthly AI scan limit reached. It resets next month, or raise the limit in Supabase." }),
       { status: 429, headers: corsHeaders },
     );
   }
   // ...existing Anthropic call goes here, unchanged
   ```

   (`supabaseAdmin` = the service-role client your `ai` function already
   creates to call Anthropic — reuse it; the RPC call needs service-role,
   not anon, since the function runs `security definer` but is still called
   through PostgREST's permission model.)
4. In app.js, surface the 429 case in the upload-analysis error handling
   (same place that already catches the "JSON Parse error" truncation case)
   with a clear message instead of the generic failure text.
