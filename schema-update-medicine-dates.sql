-- HealthHub · medicine stop dates
-- Run in Supabase → SQL Editor BEFORE merging the medicine-safety pull request.
-- Safe to run more than once. Existing medicines are not changed.
alter table public.medicines add column if not exists end_date date;
