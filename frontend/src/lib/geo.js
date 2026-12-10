import Papa from 'papaparse';
import turfArea from '@turf/area';
import turfCentroid from '@turf/centroid';

export function haversine(a, b) {
  const R = 6371000, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export const nearest = (p, list, n = 1) =>
  list.map((x) => ({ ...x, _d: haversine(p, x) })).sort((a, b) => a._d - b._d).slice(0, n);

export function cumulative(coords) {
  const c = [0];
  for (let i = 1; i < coords.length; i++)
    c.push(c[i - 1] + haversine({ lat: coords[i - 1][0], lon: coords[i - 1][1] }, { lat: coords[i][0], lon: coords[i][1] }));
  return c;
}
export function pointAt(coords, cum, d) {
  if (d <= 0) return coords[0];
  if (d >= cum[cum.length - 1]) return coords[coords.length - 1];
  let i = 1;
  while (cum[i] < d) i++;
  const f = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
  return [coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * f, coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * f];
}

const SOURCES = ['official', 'osm', 'manual', 'demo'];
function validate(r) {
  const errors = [];
  if (!r.name) errors.push('name missing');
  if (!(r.lat >= -90 && r.lat <= 90)) errors.push('lat invalid');
  if (!(r.lon >= -180 && r.lon <= 180)) errors.push('lon invalid');
  if (!(r.area_sqm > 0)) errors.push('area_sqm must be > 0 (not guessed)');
  if (!(r.capacity > 0)) errors.push('capacity must be > 0 (not guessed)');
  return errors;
}
function build(p, geometry) {
  const src = SOURCES.includes(String(p.source).toLowerCase()) ? String(p.source).toLowerCase() : 'manual';
  const ref = p.source_ref ? String(p.source_ref) : null;
  const flag = ['true', '1', 'yes'].includes(String(p.verified).toLowerCase());
  const row = {
    name: p.name ? String(p.name).trim() : '',
    name_te: p.name_te || null,
    lat: Number(p.lat), lon: Number(p.lon),
    area_sqm: Number(p.area_sqm), capacity: parseInt(p.capacity, 10),
    source: src, source_ref: ref,
    verified: flag && !!ref, // verified requires a cited source reference
    geometry: geometry || null,
  };
  return { row, errors: validate(row) };
}
export function parseCsvGhats(text) {
  const { data } = Papa.parse(text, { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase() });
  return data.map((r) => build(r));
}
export function parseGeoJsonGhats(text) {
  const gj = JSON.parse(text);
  const feats = gj.type === 'FeatureCollection' ? gj.features : gj.type === 'Feature' ? [gj] : [];
  return feats.map((f) => {
    const p = { ...(f.properties || {}) };
    let geometry = null;
    if (f.geometry?.type === 'Point') {
      [p.lon, p.lat] = f.geometry.coordinates;
    } else if (/Polygon/.test(f.geometry?.type || '')) {
      const c = turfCentroid(f).geometry.coordinates;
      [p.lon, p.lat] = c;
      if (!p.area_sqm) p.area_sqm = Math.round(turfArea(f)); // computed from the supplied polygon
      geometry = f.geometry;
    }
    return build(p, geometry);
  });
}
export const CSV_TEMPLATE =
  'name,name_te,lat,lon,area_sqm,capacity,source,source_ref,verified\n' +
  'Example Ghat (replace),,0,0,1000,4000,manual,,false\n';
