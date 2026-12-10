// Real geographic data from OpenStreetMap via Overpass. Imported facilities are stored as UNVERIFIED.
const BBOX = '16.90,81.65,17.12,81.90';
const KEY = 'gs_osm_base_v1';
const OVERPASS = 'https://overpass-api.de/api/interpreter';
async function overpass(q) {
  const r = await fetch(OVERPASS, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  if (!r.ok) throw new Error('Overpass ' + r.status);
  return r.json();
}
export async function loadOsmBase() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY));
    if (c && Date.now() - c.t < 7 * 864e5) return c.d;
  } catch {}
  const j = await overpass(`[out:json][timeout:40];(way["waterway"="river"]["name"~"Godavari|Gautami|Gowthami|Vasishta|Vainateyam",i](${BBOX});way["bridge"]["highway"](${BBOX});way["bridge"]["railway"](${BBOX}););out geom tags;`);
  const river = [], bridges = [];
  for (const el of j.elements) {
    if (!el.geometry) continue;
    const coords = el.geometry.map((p) => [p.lat, p.lon]);
    if (el.tags?.waterway) river.push({ name: el.tags.name, coords });
    else bridges.push({ name: el.tags?.name || el.tags?.ref || 'Bridge', coords, rail: !!el.tags?.railway });
  }
  const d = { river, bridges };
  try { localStorage.setItem(KEY, JSON.stringify({ t: Date.now(), d })); } catch {}
  return d;
}
export async function fetchOsmFacilities() {
  const j = await overpass(`[out:json][timeout:40];(nwr["amenity"~"^(hospital|clinic)$"](${BBOX});nwr["emergency"="ambulance_station"](${BBOX});nwr["amenity"="parking"]["name"](${BBOX}););out center tags;`);
  const out = [];
  for (const e of j.elements) {
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    if (lat == null) continue;
    const t = e.tags || {}, ref = `osm:${e.type}/${e.id}`;
    const name = t.name || t['name:en'] || `(unnamed ${t.amenity || t.emergency})`;
    const base = { name, lat, lon, source: 'osm', source_ref: ref, verified: false };
    if (/hospital|clinic/.test(t.amenity || '')) out.push({ table: 'hospitals', row: { ...base, kind: 'hospital', phone: t.phone || null } });
    else if (t.emergency === 'ambulance_station') out.push({ table: 'facilities', row: { ...base, kind: 'ambulance_station' } });
    else if (t.amenity === 'parking') out.push({ table: 'facilities', row: { ...base, kind: 'parking' } });
  }
  return out;
}
