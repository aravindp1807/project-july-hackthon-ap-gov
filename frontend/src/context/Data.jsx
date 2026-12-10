import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { DEFAULT_TH } from '../lib/density.js';

const NAMES = ['ghats', 'hospitals', 'facilities', 'ambulances', 'help_centres', 'cameras', 'parking_blocks', 'emergency_incidents', 'notifications',
  'traffic_reports', 'missing_persons', 'found_persons', 'reunification_records'];
const empty = Object.fromEntries(NAMES.map((k) => [k, []]));
const Ctx = createContext(null);
export const useData = () => useContext(Ctx);

export function DataProvider({ config, children }) {
  const [data, setData] = useState(empty);
  const [thresholds, setTh] = useState(DEFAULT_TH);
  const [ready, setReady] = useState(false);

  // Poll the backend every 5 s. Collections that did not change keep their old reference (no needless map redraws).
  const load = useCallback(async () => {
    try {
      const { thresholds: th, ...rest } = await api.get('/state');
      setData((prev) => { const next = { ...prev }; for (const k of NAMES) if (JSON.stringify(prev[k]) !== JSON.stringify(rest[k])) next[k] = rest[k]; return next; });
      setTh((p) => (JSON.stringify(p) === JSON.stringify(th) ? p : th));
      setReady(true);
    } catch (e) { console.warn('refresh failed:', e.message); }
  }, []);
  useEffect(() => { load(); const id = setInterval(load, 5000); return () => clearInterval(id); }, [load]);

  const value = useMemo(() => ({ data, ready, reload: load, thresholds, demoMode: config.demo, mode: config.mode }), [data, ready, thresholds, load, config]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
