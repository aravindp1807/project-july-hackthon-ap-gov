import { createContext, useContext, useEffect, useState } from 'react';
import { api, getKey, getUser, setSession } from '../lib/api.js';

// Real accounts with 4 roles: admin, police, medical, volunteer. The server enforces what each role may do.
const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);
export function AuthProvider({ children }) {
  const [user, setUser] = useState(getKey() ? getUser() : null);
  useEffect(() => {
    const out = () => { setSession(''); setUser(null); };
    window.addEventListener('gs-unauthorized', out);
    return () => window.removeEventListener('gs-unauthorized', out);
  }, []);
  const signIn = async (username, password) => {
    try { const r = await api.post('/login', { username, password }); setSession(r.token, r.user); setUser(r.user); return null; } catch (e) { return e.message; }
  };
  const signUp = async (username, password, name) => {
    try { const r = await api.post('/register', { username, password, name }); setSession(r.token, r.user); setUser(r.user); return null; } catch (e) { return e.message; }
  };
  const signOut = () => { setSession(''); setUser(null); };
  return <Ctx.Provider value={{ user, authed: !!user, signIn, signUp, signOut }}>{children}</Ctx.Provider>;
}
