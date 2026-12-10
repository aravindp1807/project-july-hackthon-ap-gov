// Tiny client for our own backend (same origin; Vite proxies /api to the Python server in dev). Login token kept in localStorage.
const KEY = 'gs_token', USER = 'gs_user';
export const getKey = () => localStorage.getItem(KEY) || '';
export const getUser = () => { try { return JSON.parse(localStorage.getItem(USER)); } catch { return null; } };
export const setSession = (token, user) => { if (token) { localStorage.setItem(KEY, token); localStorage.setItem(USER, JSON.stringify(user)); } else { localStorage.removeItem(KEY); localStorage.removeItem(USER); } };

async function call(method, path, body) {
  const r = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getKey() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (r.status === 401) { window.dispatchEvent(new Event('gs-unauthorized')); throw new Error(path === '/login' ? 'Wrong username or password' : 'Please sign in again'); }
  if (!r.ok) {
    let m = r.statusText;
    try { const j = await r.json(); m = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch {}
    throw new Error(m);
  }
  return r.json();
}
async function callForm(path, formData) {
  const r = await fetch('/api' + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + getKey() },
    body: formData,
  });
  if (r.status === 401) { window.dispatchEvent(new Event('gs-unauthorized')); throw new Error('Please sign in again'); }
  if (!r.ok) {
    let m = r.statusText;
    try { const j = await r.json(); m = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch {}
    throw new Error(m);
  }
  return r.json();
}
export const api = {
  get: (p) => call('GET', p),
  post: (p, b) => call('POST', p, b),
  postForm: (p, fd) => callForm(p, fd),
  patch: (p, b) => call('PATCH', p, b),
  put: (p, b) => call('PUT', p, b),
  del: (p) => call('DELETE', p),
  photo: async (id) => { const r = await fetch('/api/photo/' + id, { headers: { Authorization: 'Bearer ' + getKey() } }); if (!r.ok) throw new Error('no photo'); return URL.createObjectURL(await r.blob()); },
};
// await safe(api.post(...)) -> { data, error } so callers can keep `if (error)` style
export const safe = (p) => p.then((data) => ({ data, error: null }), (error) => ({ data: null, error }));
