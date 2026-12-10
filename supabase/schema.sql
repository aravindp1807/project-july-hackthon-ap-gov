-- GODAVARI SURAKSHA – Supabase schema (PostgreSQL). Run in Supabase SQL editor, then seed.sql.
create extension if not exists pg_trgm;
create extension if not exists pgcrypto;

-- ---------- helper ----------
create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ---------- core tables ----------
create table help_centres (
  id uuid primary key default gen_random_uuid(),
  name text not null, name_te text,
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  phone text, verified boolean not null default false,
  source text not null default 'manual' check (source in ('official','osm','manual','demo')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text, full_name text,
  role text not null default 'volunteer'
    check (role in ('administrator','police_officer','medical_officer','volunteer')),
  help_centre_id uuid references help_centres(id) on delete set null,
  phone text, language text not null default 'en' check (language in ('en','te')),
  created_at timestamptz not null default now()
);

create table app_settings (key text primary key, value jsonb not null, updated_at timestamptz default now());
insert into app_settings values
 ('density_thresholds','{"moderate":1.5,"high":3,"critical":5}'::jsonb, now()),
 ('alert_levels','[{"level":1,"name":"Low"},{"level":2,"name":"Moderate"},{"level":3,"name":"High"},{"level":4,"name":"Critical"}]'::jsonb, now());

create table ghats (
  id uuid primary key default gen_random_uuid(),
  name text not null, name_te text,
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  geometry jsonb,                                  -- optional GeoJSON polygon
  area_sqm numeric not null check (area_sqm > 0),
  capacity integer not null check (capacity > 0),
  verified boolean not null default false,         -- true only after admin confirms against an official source
  source text not null default 'manual' check (source in ('official','osm','manual','demo')),
  source_ref text,
  is_demo boolean not null default false,
  current_people integer not null default 0,
  current_density numeric not null default 0,
  current_level smallint not null default 1,
  entry_flow integer not null default 0,
  exit_flow integer not null default 0,
  last_reading_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger t_ghats_upd before update on ghats for each row execute function set_updated_at();

create table crowd_readings (
  id bigserial primary key,
  ghat_id uuid not null references ghats(id) on delete cascade,
  estimated_people integer not null check (estimated_people >= 0),
  entry_flow integer not null default 0 check (entry_flow >= 0),
  exit_flow integer not null default 0 check (exit_flow >= 0),
  density numeric, alert_level smallint,
  source text not null default 'manual' check (source in ('manual','simulation','yolo','cctv','drone','sensor')),
  is_demo boolean not null default false,
  recorded_at timestamptz not null default now()
);
create index on crowd_readings (ghat_id, recorded_at desc);
create index on crowd_readings (recorded_at desc);

create table hospitals (
  id uuid primary key default gen_random_uuid(),
  name text not null, name_te text,
  kind text not null default 'hospital' check (kind in ('hospital','medical_camp')),
  lat double precision not null, lon double precision not null,
  phone text, beds_available integer,
  verified boolean not null default false,
  source text not null default 'manual' check (source in ('official','osm','manual','demo')),
  source_ref text, is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

-- ambulance stations, parking, last-mile access points
create table facilities (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('ambulance_station','parking','ambulance_access','bike_ambulance','stretcher_relay','emergency_access')),
  lat double precision not null, lon double precision not null,
  note text, verified boolean not null default false,
  source text not null default 'manual' check (source in ('official','osm','manual','demo')),
  source_ref text, is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table ambulances (
  id uuid primary key default gen_random_uuid(),
  call_sign text not null unique,
  kind text not null default 'ALS' check (kind in ('ALS','BLS','bike')),
  station_id uuid references facilities(id) on delete set null,
  lat double precision not null, lon double precision not null,
  status text not null default 'available' check (status in ('available','dispatched','on_scene','transporting','offline')),
  crew text, is_demo boolean not null default false,
  updated_at timestamptz not null default now()
);
create trigger t_amb_upd before update on ambulances for each row execute function set_updated_at();

create sequence incident_seq;
create table emergency_incidents (
  id uuid primary key default gen_random_uuid(),
  incident_ref text unique not null default ('GS-INC-' || lpad(nextval('incident_seq')::text, 5, '0')),
  type text not null default 'medical' check (type in ('medical','stampede_risk','drowning','accident','other')),
  severity smallint not null default 2 check (severity between 1 and 4),
  description text,
  lat double precision not null, lon double precision not null,
  ghat_id uuid references ghats(id) on delete set null,
  status text not null default 'reported'
    check (status in ('reported','dispatched','on_scene','transporting','completed','cancelled')),
  ambulance_id uuid references ambulances(id) on delete set null,
  hospital_id uuid references hospitals(id) on delete set null,
  access_point_id uuid references facilities(id) on delete set null,
  route_distance_m integer, eta_s integer,
  external_dispatch_ref text,                      -- reserved for future official 108 integration
  is_demo boolean not null default false,
  reported_by uuid references profiles(id),
  reported_at timestamptz not null default now(),
  dispatched_at timestamptz, arrived_at timestamptz, completed_at timestamptz
);
create index on emergency_incidents (status);
create index on emergency_incidents (reported_at desc);

create table roads (
  id uuid primary key default gen_random_uuid(),
  name text, osm_way_id bigint,
  kind text not null default 'road' check (kind in ('road','bridge')),
  geometry jsonb not null,                          -- GeoJSON LineString
  status text not null default 'open' check (status in ('open','closed')),
  note text, is_demo boolean not null default false,
  updated_by uuid references profiles(id), updated_at timestamptz not null default now()
);

create table traffic_reports (
  id uuid primary key default gen_random_uuid(),
  lat double precision not null, lon double precision not null,
  road_id uuid references roads(id) on delete set null,
  level text not null check (level in ('clear','moderate','heavy','severe','closed')),
  source text not null default 'manual' check (source in ('manual','provider','simulation')),
  is_demo boolean not null default false,
  reported_by uuid references profiles(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz
);

-- ---------- missing / found ----------
create sequence missing_seq; create sequence found_seq;
create table missing_persons (
  id uuid primary key default gen_random_uuid(),
  case_ref text unique not null default ('GS-M-' || lpad(nextval('missing_seq')::text, 5, '0')),
  full_name text not null,
  age smallint check (age between 0 and 120),
  gender text check (gender in ('male','female','other')),
  photo_path text, photo_consent boolean not null default false,
  consent_by text,
  last_seen_lat double precision, last_seen_lon double precision, last_seen_text text,
  clothing text,
  guardian_name text, guardian_phone text,
  wristband_id text unique,
  help_centre_id uuid references help_centres(id) on delete set null,
  status text not null default 'reported'
    check (status in ('reported','searching','possible_match','verification_pending','reunited','closed')),
  is_demo boolean not null default false,
  reported_by uuid references profiles(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint photo_needs_consent check (photo_path is null or photo_consent)
);
create trigger t_mp_upd before update on missing_persons for each row execute function set_updated_at();
create index on missing_persons (status); create index on missing_persons (help_centre_id);
create index on missing_persons using gin (full_name gin_trgm_ops);

create table found_persons (
  id uuid primary key default gen_random_uuid(),
  case_ref text unique not null default ('GS-F-' || lpad(nextval('found_seq')::text, 5, '0')),
  full_name text,
  age smallint check (age between 0 and 120),
  gender text check (gender in ('male','female','other')),
  photo_path text, photo_consent boolean not null default false,
  consent_by text,
  found_lat double precision, found_lon double precision, found_text text,
  clothing text,
  finder_name text, finder_phone text,
  wristband_id text unique,
  help_centre_id uuid references help_centres(id) on delete set null,
  status text not null default 'reported'
    check (status in ('reported','searching','possible_match','verification_pending','reunited','closed')),
  is_demo boolean not null default false,
  reported_by uuid references profiles(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint fphoto_needs_consent check (photo_path is null or photo_consent)
);
create trigger t_fp_upd before update on found_persons for each row execute function set_updated_at();
create index on found_persons (status); create index on found_persons (help_centre_id);

create table wristbands (
  id uuid primary key default gen_random_uuid(),
  code text unique not null check (code ~ '^GS-[A-Z0-9]{4,12}$'),   -- QR payload = code only, no personal data
  help_centre_id uuid references help_centres(id) on delete set null,
  status text not null default 'issued' check (status in ('issued','linked','void')),
  linked_kind text check (linked_kind in ('missing','found')),
  linked_id uuid,
  is_demo boolean not null default false,
  issued_by uuid references profiles(id), issued_at timestamptz not null default now()
);

create table reunification_records (
  id uuid primary key default gen_random_uuid(),
  missing_id uuid not null references missing_persons(id) on delete cascade,
  found_id uuid not null references found_persons(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','confirmed','rejected')),
  match_basis text, guardian_id_checked boolean not null default false,
  verified_by uuid references profiles(id), verified_at timestamptz,
  notes text, is_demo boolean not null default false,
  created_by uuid references profiles(id), created_at timestamptz not null default now(),
  constraint confirmed_needs_human check (status <> 'confirmed' or (verified_by is not null and guardian_id_checked))
);

create table audit_logs (
  id bigserial primary key,
  actor uuid, action text not null, table_name text not null, record_id text,
  changed_columns text[], created_at timestamptz not null default now()   -- no PII values are stored
);
create index on audit_logs (created_at desc);

create table notifications (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('crowd_alert','incident','missing_person','system')),
  level smallint not null default 1 check (level between 1 and 4),
  title text not null, body text,
  ghat_id uuid references ghats(id) on delete cascade,
  incident_id uuid references emergency_incidents(id) on delete cascade,
  is_demo boolean not null default false,
  acknowledged_by uuid references profiles(id), acknowledged_at timestamptz,
  created_at timestamptz not null default now()
);
create index on notifications (created_at desc);

-- ---------- role helpers ----------
create or replace function app_role() returns text language sql stable security definer set search_path = public as
$$ select role from profiles where id = auth.uid() $$;
create or replace function my_centre() returns uuid language sql stable security definer set search_path = public as
$$ select help_centre_id from profiles where id = auth.uid() $$;
create or replace function has_role(variadic r text[]) returns boolean language sql stable as
$$ select coalesce(app_role() = any(r), false) $$;
create or replace function can_see_centre(c uuid) returns boolean language sql stable as
$$ select has_role('administrator','police_officer','medical_officer')
        or (has_role('volunteer') and c is not distinct from my_centre()) $$;

-- first user becomes administrator; others volunteers
create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, full_name, role)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)),
          case when (select count(*) from profiles) = 0 then 'administrator' else 'volunteer' end);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

create or replace function prevent_role_escalation() returns trigger language plpgsql as $$
begin
  if (new.role is distinct from old.role) and auth.uid() is not null and not has_role('administrator') then
    raise exception 'Only administrators can change roles';
  end if;
  return new;
end $$;
create trigger t_profiles_role before update on profiles for each row execute function prevent_role_escalation();

-- ---------- crowd density engine ----------
create or replace function crowd_before() returns trigger language plpgsql as $$
declare area numeric; th jsonb; d numeric;
begin
  select area_sqm into area from ghats where id = new.ghat_id;
  select value into th from app_settings where key = 'density_thresholds';
  d := round(new.estimated_people / area, 3);                 -- Density = people / area (m²)
  new.density := d;
  new.alert_level := case when d >= (th->>'critical')::numeric then 4
                          when d >= (th->>'high')::numeric then 3
                          when d >= (th->>'moderate')::numeric then 2 else 1 end;
  return new;
end $$;
create trigger trg_crowd_before before insert on crowd_readings for each row execute function crowd_before();

create or replace function crowd_after() returns trigger language plpgsql security definer set search_path = public as $$
declare g ghats%rowtype;
begin
  select * into g from ghats where id = new.ghat_id for update;
  if g.last_reading_at is null or new.recorded_at >= g.last_reading_at then
    if new.recorded_at > now() - interval '5 minutes' and new.alert_level >= 3 and new.alert_level > g.current_level then
      insert into notifications (type, level, title, body, ghat_id, is_demo)
      values ('crowd_alert', new.alert_level,
              (case new.alert_level when 4 then 'CRITICAL' else 'HIGH' end) || ' crowd density – ' || g.name,
              format('%s people, %s per m² (area %s m²)', new.estimated_people, new.density, g.area_sqm),
              g.id, new.is_demo);
    end if;
    update ghats set current_people = new.estimated_people, current_density = new.density,
      current_level = new.alert_level, entry_flow = new.entry_flow, exit_flow = new.exit_flow,
      last_reading_at = new.recorded_at where id = g.id;
  end if;
  return null;
end $$;
create trigger trg_crowd_after after insert on crowd_readings for each row execute function crowd_after();

-- notify on new incidents
create or replace function incident_notify() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into notifications (type, level, title, body, incident_id, is_demo)
  values ('incident', least(4, new.severity + 1), 'Emergency ' || new.incident_ref || ' (' || new.type || ')', new.description, new.id, new.is_demo);
  return null;
end $$;
create trigger trg_incident_notify after insert on emergency_incidents for each row execute function incident_notify();

-- ---------- reunification workflow (human verification enforced in DB) ----------
create or replace function guard_reunited() returns trigger language plpgsql as $$
begin
  if new.status = 'reunited' and old.status <> 'reunited' and coalesce(current_setting('app.reunify', true), '') <> 'on' then
    raise exception 'Reunited status requires verified confirmation (confirm_reunification)';
  end if;
  return new;
end $$;
create trigger t_mp_guard before update on missing_persons for each row execute function guard_reunited();
create trigger t_fp_guard before update on found_persons for each row execute function guard_reunited();

create or replace function suggest_matches(p_kind text, p_id uuid)
returns table (other_id uuid, other_ref text, score int, reasons text[], other_age int, other_status text, other_centre text)
language plpgsql stable security definer set search_path = public as $$
begin
  if app_role() is null then raise exception 'not authorised'; end if;
  if p_kind = 'missing' then
    return query
    select f.id, f.case_ref, s.sc, s.rs, f.age::int, f.status, hc.name
    from missing_persons m
    join found_persons f on f.status not in ('reunited','closed')
    left join help_centres hc on hc.id = f.help_centre_id
    cross join lateral (
      select (case when m.wristband_id is not null and m.wristband_id = f.wristband_id then 100 else 0 end
            + case when m.age is not null and f.age is not null and abs(m.age - f.age) <= 2 then 20
                   when m.age is not null and f.age is not null and abs(m.age - f.age) <= 5 then 10 else 0 end
            + round(30 * coalesce(similarity(m.full_name, f.full_name), 0))
            + round(20 * coalesce(similarity(m.clothing, f.clothing), 0))
            + case when m.gender is not null and m.gender = f.gender then 5 else 0 end)::int as sc,
            array_remove(array[
              case when m.wristband_id is not null and m.wristband_id = f.wristband_id then 'wristband' end,
              case when m.age is not null and f.age is not null and abs(m.age - f.age) <= 5 then 'age' end,
              case when coalesce(similarity(m.full_name, f.full_name),0) > 0.3 then 'name' end,
              case when coalesce(similarity(m.clothing, f.clothing),0) > 0.2 then 'clothing' end], null) as rs
    ) s
    where m.id = p_id and s.sc >= 25 order by s.sc desc limit 10;
  else
    return query
    select m.id, m.case_ref, s.sc, s.rs, m.age::int, m.status, hc.name
    from found_persons f
    join missing_persons m on m.status not in ('reunited','closed')
    left join help_centres hc on hc.id = m.help_centre_id
    cross join lateral (
      select (case when m.wristband_id is not null and m.wristband_id = f.wristband_id then 100 else 0 end
            + case when m.age is not null and f.age is not null and abs(m.age - f.age) <= 2 then 20
                   when m.age is not null and f.age is not null and abs(m.age - f.age) <= 5 then 10 else 0 end
            + round(30 * coalesce(similarity(m.full_name, f.full_name), 0))
            + round(20 * coalesce(similarity(m.clothing, f.clothing), 0))
            + case when m.gender is not null and m.gender = f.gender then 5 else 0 end)::int as sc,
            array_remove(array[
              case when m.wristband_id is not null and m.wristband_id = f.wristband_id then 'wristband' end,
              case when m.age is not null and f.age is not null and abs(m.age - f.age) <= 5 then 'age' end,
              case when coalesce(similarity(m.full_name, f.full_name),0) > 0.3 then 'name' end,
              case when coalesce(similarity(m.clothing, f.clothing),0) > 0.2 then 'clothing' end], null) as rs
    ) s
    where f.id = p_id and s.sc >= 25 order by s.sc desc limit 10;
  end if;
end $$;

create or replace function propose_match(p_missing uuid, p_found uuid, p_basis text) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if app_role() is null then raise exception 'not authorised'; end if;
  insert into reunification_records (missing_id, found_id, match_basis, created_by)
  values (p_missing, p_found, p_basis, auth.uid()) returning id into rid;
  update missing_persons set status = 'verification_pending' where id = p_missing and status <> 'reunited';
  update found_persons set status = 'verification_pending' where id = p_found and status <> 'reunited';
  return rid;
end $$;

create or replace function confirm_reunification(p_record uuid, p_guardian_checked boolean, p_notes text) returns void
language plpgsql security definer set search_path = public as $$
declare r reunification_records%rowtype;
begin
  if not has_role('administrator','police_officer') then raise exception 'Only police/administrators can confirm reunification'; end if;
  if not p_guardian_checked then raise exception 'Guardian identity must be verified in person'; end if;
  select * into r from reunification_records where id = p_record and status = 'pending' for update;
  if not found then raise exception 'No pending record'; end if;
  perform set_config('app.reunify', 'on', true);
  update reunification_records set status='confirmed', guardian_id_checked=true, verified_by=auth.uid(),
         verified_at=now(), notes=p_notes where id = p_record;
  update missing_persons set status='reunited' where id = r.missing_id;
  update found_persons set status='reunited' where id = r.found_id;
end $$;

create or replace function reject_match(p_record uuid, p_notes text) returns void
language plpgsql security definer set search_path = public as $$
declare r reunification_records%rowtype;
begin
  if not has_role('administrator','police_officer') then raise exception 'not authorised'; end if;
  select * into r from reunification_records where id = p_record and status = 'pending' for update;
  if not found then raise exception 'No pending record'; end if;
  update reunification_records set status='rejected', verified_by=auth.uid(), verified_at=now(), notes=p_notes where id=p_record;
  update missing_persons set status='searching' where id=r.missing_id;
  update found_persons set status='searching' where id=r.found_id;
end $$;

-- ---------- audit ----------
create or replace function audit_row() returns trigger language plpgsql security definer set search_path = public as $$
declare cols text[] := '{}'; k text; rid text;
begin
  if tg_op = 'UPDATE' then
    for k in select key from jsonb_each(to_jsonb(new)) loop
      if to_jsonb(new)->k is distinct from to_jsonb(old)->k then cols := cols || k; end if;
    end loop;
  end if;
  rid := coalesce(to_jsonb(new)->>'id', to_jsonb(old)->>'id');
  insert into audit_logs (actor, action, table_name, record_id, changed_columns) values (auth.uid(), tg_op, tg_table_name, rid, cols);
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['missing_persons','found_persons','reunification_records','emergency_incidents','ghats','profiles','wristbands','roads'] loop
    execute format('create trigger t_audit_%1$s after insert or update or delete on %1$s for each row execute function audit_row()', t);
  end loop; end $$;

-- ---------- analytics views (RLS applies to caller) ----------
create view v_ghat_trend with (security_invoker = true) as
select ghat_id, date_trunc('hour', recorded_at) as hour, round(avg(density),3) as avg_density, max(estimated_people) as peak_people
from crowd_readings where recorded_at > now() - interval '72 hours' group by 1,2;

create view v_alert_stats with (security_invoker = true) as
select date_trunc('day', created_at)::date as day, level, count(*)::int as alerts
from notifications where type = 'crowd_alert' group by 1,2;

create view v_response_times with (security_invoker = true) as
select date_trunc('day', reported_at)::date as day, count(*)::int as incidents,
  round(avg(extract(epoch from (dispatched_at - reported_at)))::numeric,0) as avg_dispatch_s,
  round(avg(extract(epoch from (arrived_at - reported_at)))::numeric,0) as avg_arrival_s
from emergency_incidents where arrived_at is not null group by 1;

create view v_ambulance_utilization with (security_invoker = true) as
select a.id, a.call_sign, count(i.id)::int as dispatches,
  coalesce(round(sum(extract(epoch from (i.completed_at - i.dispatched_at)))/60)::int, 0) as busy_minutes
from ambulances a left join emergency_incidents i on i.ambulance_id = a.id and i.dispatched_at is not null
group by a.id, a.call_sign;

create view v_missing_daily with (security_invoker = true) as
select date_trunc('day', created_at)::date as day, count(*)::int as reports from missing_persons group by 1;

create view v_reunification_stats with (security_invoker = true) as
select (select count(*) from missing_persons)::int as total_missing,
       (select count(*) from missing_persons where status='reunited')::int as reunited,
       (select count(*) from missing_persons where status not in ('reunited','closed'))::int as active,
       (select count(*) from reunification_records where status='confirmed')::int as confirmed_records;

-- ---------- row level security ----------
do $$ declare t text; begin
  foreach t in array array['profiles','help_centres','app_settings','ghats','crowd_readings','hospitals','facilities','ambulances',
    'emergency_incidents','roads','traffic_reports','missing_persons','found_persons','wristbands','reunification_records','audit_logs','notifications'] loop
    execute format('alter table %I enable row level security', t);
  end loop; end $$;

-- read: any authenticated staff member; write: by role
do $$ declare t text; begin
  foreach t in array array['help_centres','app_settings','ghats','crowd_readings','hospitals','facilities','ambulances','emergency_incidents','roads','traffic_reports','notifications'] loop
    execute format('create policy "%1$s read" on %1$s for select to authenticated using (app_role() is not null)', t);
  end loop; end $$;

create policy "profiles read" on profiles for select to authenticated using (id = auth.uid() or app_role() is not null);
create policy "profiles update" on profiles for update to authenticated
  using (id = auth.uid() or has_role('administrator')) with check (id = auth.uid() or has_role('administrator'));

create policy "centres admin" on help_centres for all to authenticated using (has_role('administrator')) with check (has_role('administrator'));
create policy "settings admin" on app_settings for all to authenticated using (has_role('administrator')) with check (has_role('administrator'));
create policy "ghats admin" on ghats for all to authenticated using (has_role('administrator')) with check (has_role('administrator'));
create policy "readings insert" on crowd_readings for insert to authenticated with check (has_role('administrator','police_officer'));
create policy "hospitals admin" on hospitals for all to authenticated using (has_role('administrator')) with check (has_role('administrator'));
create policy "facilities admin" on facilities for all to authenticated using (has_role('administrator')) with check (has_role('administrator'));
create policy "amb insert" on ambulances for insert to authenticated with check (has_role('administrator'));
create policy "amb delete" on ambulances for delete to authenticated using (has_role('administrator'));
create policy "amb update" on ambulances for update to authenticated using (has_role('administrator','police_officer','medical_officer'));
create policy "inc insert" on emergency_incidents for insert to authenticated with check (has_role('administrator','police_officer','medical_officer'));
create policy "inc update" on emergency_incidents for update to authenticated using (has_role('administrator','police_officer','medical_officer'));
create policy "roads admin" on roads for all to authenticated using (has_role('administrator','police_officer')) with check (has_role('administrator','police_officer'));
create policy "traffic insert" on traffic_reports for insert to authenticated with check (has_role('administrator','police_officer'));
create policy "traffic admin" on traffic_reports for delete to authenticated using (has_role('administrator'));
create policy "notif ack" on notifications for update to authenticated using (app_role() is not null);

-- children's data: staff only; volunteers restricted to their own help centre
create policy "mp read" on missing_persons for select to authenticated using (can_see_centre(help_centre_id));
create policy "mp insert" on missing_persons for insert to authenticated with check (app_role() is not null and (has_role('volunteer') = false or help_centre_id is not distinct from my_centre()));
create policy "mp update" on missing_persons for update to authenticated using (can_see_centre(help_centre_id));
create policy "mp delete" on missing_persons for delete to authenticated using (has_role('administrator'));
create policy "fp read" on found_persons for select to authenticated using (can_see_centre(help_centre_id));
create policy "fp insert" on found_persons for insert to authenticated with check (app_role() is not null and (has_role('volunteer') = false or help_centre_id is not distinct from my_centre()));
create policy "fp update" on found_persons for update to authenticated using (can_see_centre(help_centre_id));
create policy "fp delete" on found_persons for delete to authenticated using (has_role('administrator'));
create policy "wb read" on wristbands for select to authenticated using (app_role() is not null);
create policy "wb insert" on wristbands for insert to authenticated with check (app_role() is not null);
create policy "wb update" on wristbands for update to authenticated using (app_role() is not null);
create policy "reunion read" on reunification_records for select to authenticated using (has_role('administrator','police_officer','medical_officer'));
create policy "audit read" on audit_logs for select to authenticated using (has_role('administrator'));

-- ---------- storage (private bucket for consented photos; access through signed URLs) ----------
insert into storage.buckets (id, name, public) values ('case-photos', 'case-photos', false) on conflict do nothing;
create policy "photos read" on storage.objects for select to authenticated using (bucket_id = 'case-photos' and app_role() is not null);
create policy "photos insert" on storage.objects for insert to authenticated with check (bucket_id = 'case-photos' and app_role() is not null);
create policy "photos delete" on storage.objects for delete to authenticated using (bucket_id = 'case-photos' and has_role('administrator'));

-- ---------- realtime ----------
alter publication supabase_realtime add table ghats, crowd_readings, emergency_incidents, ambulances, notifications,
  missing_persons, found_persons, reunification_records, traffic_reports, roads, hospitals, facilities, help_centres, wristbands, app_settings;
