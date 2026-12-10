import { haversine } from './geo.js';
export const TRAFFIC = {
  clear: { color: '#2e9e5b', mult: 1, label: 'Clear' },
  moderate: { color: '#e6b800', mult: 1.25, label: 'Moderate' },
  heavy: { color: '#f07f1a', mult: 1.7, label: 'Heavy' },
  severe: { color: '#d62d2d', mult: 2.6, label: 'Severe' },
  closed: { color: '#808080', mult: 1, label: 'Closed' },
};
const RANK = ['clear', 'moderate', 'heavy', 'severe', 'closed'];
export const activeReports = (list) => (list || []).filter((r) => !r.expires_at || new Date(r.expires_at).getTime() > Date.now());
export function levelAt(p, reports, radius = 450) {
  let best = null, bd = 1e12;
  for (const r of reports) {
    const d = haversine(p, r);
    if (d < radius && d < bd) { bd = d; best = r.level; }
  }
  return best || 'clear';
}
/** coords: [[lat,lon]]. Returns traffic-coloured segments, traffic-adjusted duration and closure flag. */
export function analyseRoute(coords, duration, reports) {
  const closed = reports.filter((r) => r.level === 'closed');
  let blocked = false, worst = 'clear';
  const lens = [];
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const l = haversine({ lat: coords[i][0], lon: coords[i][1] }, { lat: coords[i + 1][0], lon: coords[i + 1][1] });
    lens.push(l); total += l;
  }
  const segs = [];
  let adj = 0, lvl = 'clear';
  for (let i = 0; i < lens.length; i++) {
    if (i % 4 === 0) {
      const p = { lat: coords[i][0], lon: coords[i][1] };
      lvl = levelAt(p, reports);
      if (!blocked && closed.some((c) => haversine(p, c) < 150)) blocked = true;
    }
    if (RANK.indexOf(lvl) > RANK.indexOf(worst)) worst = lvl;
    adj += (lens[i] / (total || 1)) * duration * (TRAFFIC[lvl].mult || 1);
    const last = segs[segs.length - 1];
    if (last && last.level === lvl) last.coords.push(coords[i + 1]);
    else segs.push({ level: lvl, coords: [coords[i], coords[i + 1]] });
  }
  return { segments: segs, adjDuration: adj || duration, blocked, worst };
}
export const fmtDur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : `${Math.max(1, Math.round(s / 60))} min`);
export const fmtDist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
