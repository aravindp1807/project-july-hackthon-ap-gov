// Road-network routing straight from the free public OpenStreetMap-based OSRM servers (no key, no account).
// They are fair-use / best-effort: for the real festival, self-host OSRM (free) and set the two URLs in frontend/.env.
const OSRM = (import.meta.env.VITE_OSRM_URL || 'https://router.project-osrm.org').replace(/\/$/, '');
const FOOT = (import.meta.env.VITE_OSRM_FOOT_URL || 'https://routing.openstreetmap.de/routed-foot').replace(/\/$/, '');

function fromOsrm(j) {
  if (j.code !== 'Ok') throw new Error(j.message || j.code);
  return j.routes.map((r) => ({ coords: r.geometry.coordinates.map(([x, y]) => [y, x]), distance: r.distance, duration: r.duration }));
}
export async function driveRoute(a, b, alternatives = true) {
  const r = await fetch(`${OSRM}/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?alternatives=${alternatives}&overview=full&geometries=geojson`);
  if (!r.ok) throw new Error('OSRM ' + r.status);
  return fromOsrm(await r.json());
}
export async function walkRoute(a, b) {
  const r = await fetch(`${FOOT}/route/v1/foot/${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson`);
  if (!r.ok) throw new Error('foot routing ' + r.status);
  return fromOsrm(await r.json())[0];
}
