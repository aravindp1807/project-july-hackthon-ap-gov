import { haversine } from './geo.js';
export const TRAFFIC = {
  clear: { color: '#2e9e5b', mult: 1, label: 'Clear' },
  moderate: { color: '#e6b800', mult: 1.25, label: 'Moderate' },
  heavy: { color: '#f07f1a', mult: 1.7, label: 'Heavy' },
  severe: { color: '#d62d2d', mult: 2.6, label: 'Severe' },
  closed: { color: '#808080', mult: 1, label: 'Closed' },
};
const RANK = ['clear', 'moderate', 'heavy', 'severe', 'closed'];
const CROWD_TO_LEVEL = { 1: 'clear', 2: 'moderate', 3: 'heavy', 4: 'severe' };
const CROWD_MULT = { 1: 1, 2: 1.3, 3: 1.85, 4: 2.8 };
export const activeReports = (list) => (list || []).filter((r) => !r.expires_at || new Date(r.expires_at).getTime() > Date.now());
export function levelAt(p, reports, radius = 450) {
  let best = null, bd = 1e12;
  for (const r of reports) {
    const d = haversine(p, r);
    if (d < radius && d < bd) { bd = d; best = r.level; }
  }
  return best || 'clear';
}
export function crowdAt(p, ghats = [], radius = 320) {
  let bestLvl = 1, bestGhat = null, bd = 1e12;
  for (const g of ghats || []) {
    if (g.lat == null || g.lon == null) continue;
    const d = haversine(p, g);
    const lvl = Number(g.current_level || 1);
    if (d < radius && (lvl > bestLvl || (lvl === bestLvl && d < bd))) {
      bestLvl = lvl;
      bestGhat = g;
      bd = d;
    }
  }
  return { level: bestLvl, ghat: bestGhat };
}
/** coords: [[lat,lon]]. Returns traffic+crowd-coloured segments, adjusted duration, worst levels and closure flag. */
export function analyseRoute(coords, duration, reports, ghats = []) {
  const closed = (reports || []).filter((r) => r.level === 'closed');
  let blocked = false, worst = 'clear', worstTraffic = 'clear', worstCrowd = 1;
  const crowdZonesMap = new Map();
  const lens = [];
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const l = haversine({ lat: coords[i][0], lon: coords[i][1] }, { lat: coords[i + 1][0], lon: coords[i + 1][1] });
    lens.push(l); total += l;
  }
  const segs = [];
  let adj = 0, tLvl = 'clear', cInfo = { level: 1, ghat: null }, effLvl = 'clear';
  for (let i = 0; i < lens.length; i++) {
    if (i % 4 === 0) {
      const p = { lat: coords[i][0], lon: coords[i][1] };
      tLvl = levelAt(p, reports || []);
      cInfo = crowdAt(p, ghats);
      const cLvl = CROWD_TO_LEVEL[cInfo.level] || 'clear';
      effLvl = RANK.indexOf(cLvl) > RANK.indexOf(tLvl) ? cLvl : tLvl;
      if (!blocked && closed.some((c) => haversine(p, c) < 150)) blocked = true;
      if (cInfo.ghat && cInfo.level >= 2) crowdZonesMap.set(cInfo.ghat.id, cInfo.ghat);
    }
    if (RANK.indexOf(tLvl) > RANK.indexOf(worstTraffic)) worstTraffic = tLvl;
    if (cInfo.level > worstCrowd) worstCrowd = cInfo.level;
    if (RANK.indexOf(effLvl) > RANK.indexOf(worst)) worst = effLvl;
    const tMult = TRAFFIC[tLvl].mult || 1;
    const cMult = CROWD_MULT[cInfo.level] || 1;
    const mult = tMult > 1 && cMult > 1 ? Math.max(tMult, cMult) * 1.15 : Math.max(tMult, cMult);
    adj += (lens[i] / (total || 1)) * duration * mult;
    const last = segs[segs.length - 1];
    if (last && last.level === effLvl) last.coords.push(coords[i + 1]);
    else segs.push({ level: effLvl, coords: [coords[i], coords[i + 1]] });
  }
  return {
    segments: segs,
    adjDuration: adj || duration,
    blocked,
    worst,
    worstTraffic,
    worstCrowd,
    crowdZones: Array.from(crowdZonesMap.values()),
  };
}
export const fmtDur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : `${Math.max(1, Math.round(s / 60))} min`);
export const fmtDist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
