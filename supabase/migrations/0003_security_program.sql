-- DripCheck security program schema (idempotent).
--
-- Run after 0002_security_hardening.sql. Re-running is safe.
--
-- Adds:
--   1. a shared, atomic rate-limit counter used across serverless instances
--   2. an append-only security event table for tamper-evident retention
--   3. least-privilege grants: signed-out clients cannot touch app tables
--   4. a retention helper for old counters and events
--
-- Everything here is service-role only. The browser never calls these
-- functions directly.

-- ---------------------------------------------------------------------------
-- 1. Shared rate limits
-- ---------------------------------------------------------------------------
create table if not exists public.rate_limits (
  key text primary key,
  count integer not null check (count > 0),
  reset_at timestamptz not null
);

create index if not exists idx_rate_limits_reset_at on public.rate_limits (reset_at);

alter table public.rate_limits enable row level security;
-- No policies on purpose: only the service role (which bypasses RLS) may read
-- or write counters.
revoke all on public.rate_limits from anon, authenticated;

create or replace function public.consume_rate_limit(
  p_key text,
  p_limit integer,
  p_window_ms bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_count integer;
  v_reset timestamptz;
begin
  if p_limit < 1 or p_window_ms < 1 then
    raise exception 'invalid rate limit arguments';
  end if;

  insert into public.rate_limits as rl (key, count, reset_at)
  values (p_key, 1, v_now + make_interval(secs => p_window_ms / 1000.0))
  on conflict (key) do update
    set count = case when rl.reset_at <= v_now then 1 else rl.count + 1 end,
        reset_at = case when rl.reset_at <= v_now
                        then v_now + make_interval(secs => p_window_ms / 1000.0)
                        else rl.reset_at end
  returning rl.count, rl.reset_at into v_count, v_reset;

  -- Opportunistic garbage collection; the table must not grow without bound.
  if random() < 0.01 then
    delete from public.rate_limits where reset_at < v_now - interval '1 day';
  end if;

  return jsonb_build_object(
    'count', v_count,
    'reset_at', (extract(epoch from v_reset) * 1000)::bigint
  );
end;
$$;

revoke all on function public.consume_rate_limit(text, integer, bigint) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, bigint) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Security events (append-only, service role only)
-- ---------------------------------------------------------------------------
create table if not exists public.security_events (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  event text not null,
  severity text not null check (severity in ('info', 'warn', 'error', 'critical')),
  outcome text,
  actor_hash text,
  route text,
  request_id text,
  meta jsonb not null default '{}'::jsonb
);

create index if not exists idx_security_events_created_at on public.security_events (created_at desc);
create index if not exists idx_security_events_event on public.security_events (event, created_at desc);

alter table public.security_events enable row level security;
revoke all on public.security_events from anon, authenticated;

-- Events are append-only even for the service role: no update/delete path.
create or replace function public.reject_security_event_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'security_events is append-only';
end;
$$;

drop trigger if exists security_events_no_update on public.security_events;
create trigger security_events_no_update
  before update or delete on public.security_events
  for each row execute function public.reject_security_event_mutation();

-- ---------------------------------------------------------------------------
-- 3. Least privilege for signed-out clients
-- ---------------------------------------------------------------------------
-- Every app table is protected by RLS, but `anon` has no reason to reach them
-- at all. Revoking here means a missing policy can never silently expose rows
-- to a signed-out request. `authenticated` keeps its grants; RLS is the gate.
do $$
begin
  revoke all on public.users from anon;
  revoke all on public.items from anon;
  revoke all on public.outfits from anon;
exception when undefined_table then
  null;
end $$;

-- Security-definer helpers must not be callable by signed-out clients.
do $$
declare
  fn record;
begin
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
  loop
    execute format('revoke all on function %s from public, anon', fn.sig);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Retention
-- ---------------------------------------------------------------------------
-- 90 days hot for events (the audit's detection window), 400 days for the
-- archived copy. Run from a scheduled job (pg_cron or an external cron).
create or replace function public.purge_security_retention(
  p_event_days integer default 400,
  p_counter_days integer default 7
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.security_events
  where created_at < now() - make_interval(days => p_event_days);
  delete from public.rate_limits
  where reset_at < now() - make_interval(days => p_counter_days);
end;
$$;

revoke all on function public.purge_security_retention(integer, integer) from public, anon, authenticated;
grant execute on function public.purge_security_retention(integer, integer) to service_role;
