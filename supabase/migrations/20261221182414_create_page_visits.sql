create table if not exists public.page_visits (
  id uuid primary key,
  visitor_id uuid not null,
  page_path text not null check (char_length(page_path) between 1 and 2048),
  country_code text check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  duration_seconds integer not null default 0 check (duration_seconds between 0 and 86400),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists page_visits_visitor_id_idx on public.page_visits (visitor_id);
create index if not exists page_visits_last_seen_at_idx on public.page_visits (last_seen_at);
create index if not exists page_visits_country_code_idx on public.page_visits (country_code);

alter table public.page_visits enable row level security;
revoke all on public.page_visits from anon, authenticated;
grant all on public.page_visits to service_role;

create or replace function public.record_page_visit(
  p_visit_id uuid,
  p_visitor_id uuid,
  p_page_path text,
  p_country_code text,
  p_duration_seconds integer
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  insert into page_visits (
    id,
    visitor_id,
    page_path,
    country_code,
    duration_seconds,
    last_seen_at
  )
  values (
    p_visit_id,
    p_visitor_id,
    p_page_path,
    p_country_code,
    p_duration_seconds,
    now()
  )
  on conflict (id) do update
  set duration_seconds = greatest(page_visits.duration_seconds, excluded.duration_seconds),
      country_code = coalesce(excluded.country_code, page_visits.country_code),
      last_seen_at = greatest(page_visits.last_seen_at, excluded.last_seen_at);
end;
$$;

revoke all on function public.record_page_visit(uuid, uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.record_page_visit(uuid, uuid, text, text, integer) to service_role;
