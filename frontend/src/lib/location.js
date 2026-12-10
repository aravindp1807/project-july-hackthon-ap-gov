const KEY = 'gs_device_loc';

export function getSavedLocation() {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (typeof p?.lat === 'number' && typeof p?.lon === 'number') return p;
  } catch {}
  return null;
}

export function saveLocation(loc) {
  if (!loc || typeof loc.lat !== 'number' || typeof loc.lon !== 'number') return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...loc, ts: Date.now() }));
  } catch {}
}

export async function askAiWithLocation({ text, lat, lon, lang = 'auto', speak = false }) {
  const fd = new FormData();
  fd.append('text', text);
  fd.append('lang', lang);
  fd.append('speak', speak ? 'true' : 'false');
  if (lat != null && lon != null) {
    fd.append('lat', String(lat));
    fd.append('lon', String(lon));
  }
  const r = await fetch('/api/elder/ask', { method: 'POST', body: fd });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.detail || 'Could not reach AI assistant');
  return j;
}
