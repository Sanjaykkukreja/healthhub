# Finishing HealthHub as a private family app

About 15 minutes. No command line and no database script.

1. **Anthropic console:** set a low monthly spend limit.
2. **Supabase → Edge Functions → `ai`:** copy the current code into a text file on
   your computer, as a backup.
3. **GitHub:** merge pull request #3 and wait for the green tick. Do this before
   step 4, or AI features stop until it is live.
4. **Supabase → Edge Functions → `ai` → Code:** replace everything with the contents
   of `supabase/functions/ai/index.ts` from this repo, then Deploy.
5. **Supabase → Authentication:** in the sign-in settings, turn off new user sign-ups.
   Your own login keeps working.
6. **Supabase → Authentication → URL Configuration:** set Site URL to
   `https://sanjaykkukreja.github.io/HealthHub/`. Under Redirect URLs add
   `https://sanjaykkukreja.github.io/HealthHub/**` and the same with `healthhub`.
7. **Check:** open the app, hard-refresh, upload one report, and ask the AI one question.
   Then sign out and try "Forgot password" once.

If AI stops working after step 4, paste your backup back in and Deploy.
