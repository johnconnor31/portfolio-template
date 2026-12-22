create table if not exists public.page_visitors (
  id uuid primary key,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  visit_count integer not null default 0,
  page_view_count integer not null default 0,
  total_duration_seconds integer not null default 0,
  location text,
  device_type text,
  browser text,
  operating_system text,
  language text,
  timezone text,
  screen_width integer,
  screen_height integer
);

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'page_visits'
      and column_name = 'country_code'
  ) then
    alter table public.page_visits rename column country_code to location;
  end;
end;
$$;

alter table public.page_visits
  add column if not exists location text,
  add column if not exists referrer text,
  add column if not exists device_type text,
  add column if not exists browser text,
  add column if not exists operating_system text,
  add column if not exists language text,
  add column if not exists timezone text,
  add column if not exists viewport_width integer,
  add column if not exists viewport_height integer;

alter table public.page_visitors
  add column if not exists location text;

create index if not exists page_visitors_last_seen_at_idx on public.page_visitors (last_seen_at);
create index if not exists page_visitors_location_idx on public.page_visitors (location);

alter table public.page_visitors enable row level security;
revoke all on public.page_visitors from anon, authenticated;
grant all on public.page_visitors to service_role;

insert into public.page_visitors (
  id,
  first_seen_at,
  last_seen_at,
  visit_count,
  page_view_count,
  total_duration_seconds,
  location
)
select
  visitor_id,
  min(created_at),
  max(last_seen_at),
  count(distinct id),
  count(*),
  coalesce(sum(duration_seconds), 0),
  max(location)
from public.page_visits
group by visitor_id
on conflict (id) do update
set first_seen_at = least(page_visitors.first_seen_at, excluded.first_seen_at),
    last_seen_at = greatest(page_visitors.last_seen_at, excluded.last_seen_at),
    visit_count = greatest(page_visitors.visit_count, excluded.visit_count),
    page_view_count = greatest(page_visitors.page_view_count, excluded.page_view_count),
    total_duration_seconds = greatest(page_visitors.total_duration_seconds, excluded.total_duration_seconds),
    location = coalesce(page_visitors.location, excluded.location);

create or replace function public.record_page_visit_v2(
  p_visit_id uuid,
  p_visitor_id uuid,
  p_page_path text,
  p_location text,
  p_duration_seconds integer,
  p_referrer text,
  p_device_type text,
  p_browser text,
  p_operating_system text,
  p_language text,
  p_timezone text,
  p_viewport_width integer,
  p_viewport_height integer,
  p_screen_width integer,
  p_screen_height integer
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_is_new_visit boolean;
  v_previous_duration integer;
  v_duration_delta integer;
begin
  v_is_new_visit := not exists (
    select 1 from page_visits where id = p_visit_id
  );
  v_previous_duration := coalesce(
    (select duration_seconds from page_visits where id = p_visit_id),
    0
  );
  v_duration_delta := greatest(p_duration_seconds - v_previous_duration, 0);

  insert into page_visits (
    id,
    visitor_id,
    page_path,
    location,
    duration_seconds,
    referrer,
    device_type,
    browser,
    operating_system,
    language,
    timezone,
    viewport_width,
    viewport_height,
    last_seen_at
  )
  values (
    p_visit_id,
    p_visitor_id,
    p_page_path,
    p_location,
    p_duration_seconds,
    p_referrer,
    p_device_type,
    p_browser,
    p_operating_system,
    p_language,
    p_timezone,
    p_viewport_width,
    p_viewport_height,
    now()
  )
  on conflict (id) do update
  set duration_seconds = greatest(page_visits.duration_seconds, excluded.duration_seconds),
      page_path = excluded.page_path,
      location = coalesce(excluded.location, page_visits.location),
      referrer = coalesce(excluded.referrer, page_visits.referrer),
      device_type = coalesce(excluded.device_type, page_visits.device_type),
      browser = coalesce(excluded.browser, page_visits.browser),
      operating_system = coalesce(excluded.operating_system, page_visits.operating_system),
      language = coalesce(excluded.language, page_visits.language),
      timezone = coalesce(excluded.timezone, page_visits.timezone),
      viewport_width = coalesce(excluded.viewport_width, page_visits.viewport_width),
      viewport_height = coalesce(excluded.viewport_height, page_visits.viewport_height),
      last_seen_at = greatest(page_visits.last_seen_at, excluded.last_seen_at);

  insert into page_visitors (
    id,
    location,
    device_type,
    browser,
    operating_system,
    language,
    timezone,
    screen_width,
    screen_height,
    visit_count,
    page_view_count,
    total_duration_seconds,
    last_seen_at
  )
  values (
    p_visitor_id,
    p_location,
    p_device_type,
    p_browser,
    p_operating_system,
    p_language,
    p_timezone,
    p_screen_width,
    p_screen_height,
    case when v_is_new_visit then 1 else 0 end,
    case when v_is_new_visit then 1 else 0 end,
    v_duration_delta,
    now()
  )
  on conflict (id) do update
  set last_seen_at = greatest(page_visitors.last_seen_at, excluded.last_seen_at),
      visit_count = page_visitors.visit_count + case when v_is_new_visit then 1 else 0 end,
      page_view_count = page_visitors.page_view_count + case when v_is_new_visit then 1 else 0 end,
      total_duration_seconds = page_visitors.total_duration_seconds + v_duration_delta,
      location = coalesce(excluded.location, page_visitors.location),
      device_type = coalesce(excluded.device_type, page_visitors.device_type),
      browser = coalesce(excluded.browser, page_visitors.browser),
      operating_system = coalesce(excluded.operating_system, page_visitors.operating_system),
      language = coalesce(excluded.language, page_visitors.language),
      timezone = coalesce(excluded.timezone, page_visitors.timezone),
      screen_width = coalesce(excluded.screen_width, page_visitors.screen_width),
      screen_height = coalesce(excluded.screen_height, page_visitors.screen_height);
end;
$$;

revoke all on function public.record_page_visit_v2(uuid, uuid, text, text, integer, text, text, text, text, text, text, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.record_page_visit_v2(uuid, uuid, text, text, integer, text, text, text, text, text, text, integer, integer, integer, integer) to service_role;
