-- ════════════════════════════════════════════════════════════
--  HealthHub · Account lifecycle + usage quota
--  Run this in: Supabase Dashboard → SQL Editor → New Query → Run
--
--  Adds:
--   1. ai_usage table + a server-side function the `ai` Edge Function
--      calls BEFORE every Anthropic request, so a free/unmetered account
--      can never run up your API bill unbounded.
--   2. A sanity check confirming account deletion (auth.users row deleted)
--      already cascades through every owner_id-scoped table — it does,
--      IF every table followed the same pattern as the original schema.
-- ════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────
--  USAGE QUOTA
-- ─────────────────────────────────────────
create table if not exists public.ai_usage (
  owner_id      uuid references auth.users on delete cascade primary key,
  period_start  timestamptz not null default now(),   -- start of this user's current 7-day window
  scans_used    integer not null default 0,
  scans_limit   integer not null default 40,          -- per 7 days; about the old 150/month, refilled weekly
  updated_at    timestamptz default now()
);

-- Safe if you already ran the earlier (monthly) version of this file: converts it.
alter table public.ai_usage alter column period_start type timestamptz;
alter table public.ai_usage alter column period_start set default now();
alter table public.ai_usage alter column scans_limit set default 40;
update public.ai_usage set scans_limit = 40 where scans_limit = 150;
drop function if exists public.check_and_increment_usage(uuid, integer);

alter table public.ai_usage enable row level security;

drop policy if exists "own usage" on public.ai_usage;
create policy "own usage" on public.ai_usage
  for select using (auth.uid() = owner_id);
-- Deliberately no insert/update policy for the client — only the security
-- definer function below (and the service-role key) can change these rows.
-- That's what makes the quota tamper-proof from the app side.

-- Call this from the `ai` Edge Function, with the service-role client,
-- BEFORE calling Anthropic. Returns true = allowed, false = over quota.
-- The window opens on a user's first request and refills in full 7 days later.
create or replace function public.check_and_increment_usage(p_owner_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.ai_usage;
begin
  insert into public.ai_usage (owner_id) values (p_owner_id) on conflict (owner_id) do nothing;
  select * into v_row from public.ai_usage where owner_id = p_owner_id for update;

  if v_row.period_start <= now() - interval '7 days' then
    update public.ai_usage set period_start = now(), scans_used = 0, updated_at = now()
      where owner_id = p_owner_id returning * into v_row;
  end if;

  if v_row.scans_used >= v_row.scans_limit then
    return false;
  end if;

  update public.ai_usage set scans_used = scans_used + 1, updated_at = now() where owner_id = p_owner_id;
  return true;
end;
$$;

-- IMPORTANT: Supabase exposes public functions to every client by default. Without
-- these lines anyone could call this directly and burn another user's quota.
revoke execute on function public.check_and_increment_usage(uuid) from public, anon, authenticated;
grant  execute on function public.check_and_increment_usage(uuid) to service_role;

-- ─────────────────────────────────────────
--  VERIFY: does deleting auth.users really wipe everything?
--  Run this and confirm every row says 'CASCADE'. If any says something
--  else (or the table is missing here), that table needs
--  `references auth.users on delete cascade` added before account
--  deletion can be trusted to be complete.
-- ─────────────────────────────────────────
select
  tc.table_name,
  rc.update_rule,
  rc.delete_rule
from information_schema.referential_constraints rc
join information_schema.table_constraints tc on tc.constraint_name = rc.constraint_name
join information_schema.key_column_usage kcu on kcu.constraint_name = tc.constraint_name
where kcu.column_name in ('owner_id')
  and tc.table_schema = 'public'
order by tc.table_name;
