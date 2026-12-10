-- GODAVARI SURAKSHA – DEMO seed. Everything here is is_demo=true / verified=false.
-- Coordinates are APPROXIMATE PLACEHOLDERS near Rajamahendravaram, NOT official ghat locations.
-- Replace with verified data via Admin > Import (CSV / GeoJSON).

insert into help_centres (name, name_te, lat, lon, phone, source, is_demo) values
 ('DEMO Help Centre 1', 'డెమో సహాయ కేంద్రం 1', 17.0040, 81.7800, null, 'demo', true),
 ('DEMO Help Centre 2', 'డెమో సహాయ కేంద్రం 2', 16.9980, 81.7850, null, 'demo', true),
 ('DEMO Help Centre 3', 'డెమో సహాయ కేంద్రం 3', 17.0110, 81.7720, null, 'demo', true),
 ('DEMO Help Centre 4 (remote)', 'డెమో సహాయ కేంద్రం 4', 16.9900, 81.7900, null, 'demo', true);

insert into ghats (name, name_te, lat, lon, area_sqm, capacity, verified, source, is_demo) values
 ('DEMO Ghat 1 (unverified)', 'డెమో ఘాట్ 1', 17.0070, 81.7710, 6000, 24000, false, 'demo', true),
 ('DEMO Ghat 2 (unverified)', 'డెమో ఘాట్ 2', 17.0030, 81.7740, 4500, 18000, false, 'demo', true),
 ('DEMO Ghat 3 (unverified)', 'డెమో ఘాట్ 3', 16.9990, 81.7760, 9000, 36000, false, 'demo', true),
 ('DEMO Ghat 4 (unverified)', 'డెమో ఘాట్ 4', 16.9950, 81.7790, 3000, 12000, false, 'demo', true),
 ('DEMO Ghat 5 (unverified)', 'డెమో ఘాట్ 5', 17.0100, 81.7690, 2500, 9000, false, 'demo', true),
 ('DEMO Ghat 6 (unverified)', 'డెమో ఘాట్ 6', 16.9910, 81.7830, 7500, 30000, false, 'demo', true),
 ('DEMO Ghat 7 (unverified)', 'డెమో ఘాట్ 7', 17.0150, 81.7660, 12000, 48000, false, 'demo', true),
 ('DEMO Ghat 8 (unverified)', 'డెమో ఘాట్ 8', 16.9870, 81.7870, 3500, 14000, false, 'demo', true);

insert into hospitals (name, kind, lat, lon, beds_available, source, is_demo) values
 ('DEMO Hospital A', 'hospital', 17.0005, 81.7900, 40, 'demo', true),
 ('DEMO Hospital B', 'hospital', 16.9960, 81.7990, 25, 'demo', true),
 ('DEMO Medical Camp 1', 'medical_camp', 17.0040, 81.7770, 10, 'demo', true),
 ('DEMO Medical Camp 2', 'medical_camp', 16.9930, 81.7800, 8, 'demo', true);

insert into facilities (name, kind, lat, lon, source, is_demo, note) values
 ('DEMO Ambulance Station 1', 'ambulance_station', 17.0020, 81.7880, 'demo', true, null),
 ('DEMO Ambulance Station 2', 'ambulance_station', 16.9970, 81.7860, 'demo', true, null),
 ('DEMO Parking 1', 'parking', 17.0060, 81.7830, 'demo', true, null),
 ('DEMO Parking 2', 'parking', 16.9940, 81.7890, 'demo', true, null),
 ('DEMO Ambulance Access Point 1', 'ambulance_access', 17.0060, 81.7740, 'demo', true, 'Nearest road-accessible point'),
 ('DEMO Ambulance Access Point 2', 'ambulance_access', 16.9985, 81.7790, 'demo', true, null),
 ('DEMO Ambulance Access Point 3', 'ambulance_access', 16.9920, 81.7850, 'demo', true, null),
 ('DEMO Bike Ambulance Point 1', 'bike_ambulance', 17.0045, 81.7760, 'demo', true, null),
 ('DEMO Bike Ambulance Point 2', 'bike_ambulance', 16.9955, 81.7810, 'demo', true, null),
 ('DEMO Stretcher Relay 1', 'stretcher_relay', 17.0050, 81.7730, 'demo', true, null),
 ('DEMO Stretcher Relay 2', 'stretcher_relay', 16.9975, 81.7775, 'demo', true, null),
 ('DEMO Stretcher Relay 3', 'stretcher_relay', 16.9930, 81.7820, 'demo', true, null),
 ('DEMO Emergency Access 1', 'emergency_access', 17.0090, 81.7700, 'demo', true, null),
 ('DEMO Emergency Access 2', 'emergency_access', 16.9890, 81.7860, 'demo', true, null);

insert into ambulances (call_sign, kind, station_id, lat, lon, status, crew, is_demo)
select v.cs, v.k, f.id, f.lat, f.lon, 'available', 'DEMO crew', true
from (values ('DEMO-AMB-1','ALS','DEMO Ambulance Station 1'),('DEMO-AMB-2','BLS','DEMO Ambulance Station 1'),
             ('DEMO-AMB-3','ALS','DEMO Ambulance Station 2'),('DEMO-AMB-4','BLS','DEMO Ambulance Station 2'),
             ('DEMO-BIKE-1','bike','DEMO Ambulance Station 1'),('DEMO-BIKE-2','bike','DEMO Ambulance Station 2')) v(cs,k,st)
join facilities f on f.name = v.st;

-- 48h of simulated crowd history (triggers compute density + alert level)
insert into crowd_readings (ghat_id, estimated_people, entry_flow, exit_flow, source, is_demo, recorded_at)
select g.id,
       greatest(0, round(g.capacity * least(1.05, 0.12 + 0.55 * abs(sin(h / 7.0 + g.ord)) + random() * 0.08)))::int,
       (20 + random() * 200)::int, (20 + random() * 200)::int, 'simulation', true, now() - (h || ' hours')::interval
from (select id, capacity, row_number() over (order by name) as ord from ghats) g, generate_series(0, 47) h;

insert into traffic_reports (lat, lon, level, source, is_demo, expires_at) values
 (17.0000, 81.7820, 'heavy', 'simulation', true, now() + interval '1 day'),
 (16.9985, 81.7870, 'severe', 'simulation', true, now() + interval '1 day'),
 (17.0030, 81.7850, 'moderate', 'simulation', true, now() + interval '1 day'),
 (16.9950, 81.7920, 'clear', 'simulation', true, now() + interval '1 day'),
 (17.0070, 81.7790, 'closed', 'simulation', true, now() + interval '1 day');

-- historical completed incidents for analytics
insert into emergency_incidents (type, severity, description, lat, lon, status, ambulance_id, hospital_id, is_demo,
                                 reported_at, dispatched_at, arrived_at, completed_at, route_distance_m, eta_s)
select 'medical', 2, 'DEMO incident', 17.0 + random()*0.01, 81.775 + random()*0.01, 'completed',
       (select id from ambulances order by random() limit 1), (select id from hospitals where kind='hospital' order by random() limit 1), true,
       now() - (n * interval '3 hours'), now() - (n * interval '3 hours') + interval '40 seconds',
       now() - (n * interval '3 hours') + ((240 + random()*420)::int || ' seconds')::interval,
       now() - (n * interval '3 hours') + interval '35 minutes', (1500 + random()*3000)::int, (300 + random()*300)::int
from generate_series(1, 10) n;

-- demo missing / found cases (fictional)
insert into wristbands (code, help_centre_id, status, is_demo)
select c, (select id from help_centres order by name limit 1), 'issued', true
from unnest(array['GS-DEMO0001','GS-DEMO0002','GS-DEMO0003','GS-DEMO0004','GS-DEMO0005','GS-DEMO0006']) c;

insert into missing_persons (full_name, age, gender, last_seen_text, clothing, guardian_name, guardian_phone, wristband_id, help_centre_id, status, is_demo)
select v.n, v.a, v.g, v.l, v.c, 'DEMO Guardian', '0000000000', v.w, (select id from help_centres where name = 'DEMO Help Centre 1'), v.s, true
from (values
 ('Demo Child One', 7, 'male',  'Near DEMO Ghat 2', 'red shirt, blue shorts', 'GS-DEMO0001', 'searching'),
 ('Demo Child Two', 9, 'female','Near DEMO Ghat 3', 'yellow frock', 'GS-DEMO0002', 'reported'),
 ('Demo Elder Three', 68, 'male','Parking 1', 'white dhoti, saffron towel', 'GS-DEMO0003', 'searching'),
 ('Demo Child Four', 5, 'female','Near DEMO Ghat 6', 'green dress', null, 'reported')) v(n,a,g,l,c,w,s);

insert into found_persons (full_name, age, gender, found_text, clothing, finder_name, wristband_id, help_centre_id, status, is_demo)
select v.n, v.a, v.g, v.l, v.c, 'DEMO Volunteer', v.w, (select id from help_centres where name = 'DEMO Help Centre 2'), 'reported', true
from (values
 ('Demo Child 1', 7, 'male', 'Near DEMO Ghat 3', 'red shirt, blue shorts', 'GS-DEMO0001'),
 (null, 5, 'female', 'Near DEMO Ghat 7', 'green dress', null)) v(n,a,g,l,c,w);

insert into notifications (type, level, title, body, is_demo) values
 ('system', 1, 'DEMO MODE data loaded', 'All seeded operational data is simulated. Geographic base map data comes from OpenStreetMap.', true);

insert into app_settings values ('demo_mode','{"on":true}'::jsonb, now()) on conflict (key) do nothing;
