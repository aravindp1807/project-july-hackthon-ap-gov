import { api } from './api.js';
// Help-centre registration keeps working with no signal: cases queue in the browser and sync when back online.
const KEY = 'gs_offline_queue_v1';
export const getQueue = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const setQueue = (q) => localStorage.setItem(KEY, JSON.stringify(q));
export function enqueue(item) {
  const q = getQueue();
  q.push({ ...item, qid: crypto.randomUUID(), queued_at: new Date().toISOString() });
  try { setQueue(q); } catch { throw new Error('Offline storage is full. Sync before adding more.'); }
  return q.length;
}
export const newWristbandCode = () => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.getRandomValues(new Uint8Array(8));
  return 'GS-' + [...b].map((x) => A[x % A.length]).join('');
};
// The server stores the photo (only if consent was given) and links the wristband.
export async function saveCase(kind, row, photoDataUrl) {
  const table = kind === 'missing' ? 'missing_persons' : 'found_persons';
  const saved = await api.post('/data/' + table, { ...row, photo: row.photo_consent ? photoDataUrl : null });
  return saved.id;
}
export async function syncQueue() {
  let synced = 0, failed = 0;
  for (const item of getQueue()) {
    try { await saveCase(item.kind, item.row, item.photo); setQueue(getQueue().filter((x) => x.qid !== item.qid)); synced++; }
    catch { failed++; }
  }
  return { synced, failed };
}
export const isNetworkError = (e) => e instanceof TypeError || /fetch|network/i.test(e?.message || '');
