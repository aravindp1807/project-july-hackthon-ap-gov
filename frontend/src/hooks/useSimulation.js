import { useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase.js';

const LEVELS = ['clear', 'clear', 'moderate', 'moderate', 'heavy', 'severe'];
/** DEMO MODE crowd/traffic/incident simulation. Writes clearly flagged is_demo=true rows. */
export function useSimulation(enabled, ghats, userId) {
  const ref = useRef(ghats);
  ref.current = ghats;
  useEffect(() => {
    if (!enabled || !supabase) return;
    const state = {};
    let tick = 0, stop = false;
    const run = async () => {
      const gs = ref.current;
      if (stop || !gs.length) return;
      tick++;
      const rows = gs.map((g, i) => {
        const prev = state[g.id] ?? g.current_people ?? 0;
        const target = g.capacity * (0.2 + 1.1 * Math.abs(Math.sin(tick / 25 + i * 1.3)));
        const next = Math.max(0, Math.round(prev + (target - prev) * 0.2 + (Math.random() - 0.5) * g.capacity * 0.03));
        state[g.id] = next;
        return {
          ghat_id: g.id, estimated_people: next, source: 'simulation', is_demo: true,
          entry_flow: Math.round(40 + Math.random() * 120 + Math.max(0, next - prev)),
          exit_flow: Math.round(40 + Math.random() * 120 + Math.max(0, prev - next)),
        };
      });
      await supabase.from('crowd_readings').insert(rows);
      if (tick % 3 === 0) {
        const g = gs[Math.floor(Math.random() * gs.length)];
        const reps = Array.from({ length: 3 }, () => ({
          lat: g.lat + (Math.random() - 0.5) * 0.008, lon: g.lon + (Math.random() - 0.5) * 0.008,
          level: LEVELS[Math.floor(Math.random() * LEVELS.length)], source: 'simulation', is_demo: true,
          expires_at: new Date(Date.now() + 10 * 60000).toISOString(),
        }));
        await supabase.from('traffic_reports').insert(reps);
      }
      if (tick % 15 === 0 && Math.random() < 0.5) {
        const g = gs[Math.floor(Math.random() * gs.length)];
        await supabase.from('emergency_incidents').insert({
          type: ['medical', 'drowning', 'accident'][Math.floor(Math.random() * 3)], severity: 1 + Math.floor(Math.random() * 3),
          description: 'DEMO simulated incident', lat: g.lat + (Math.random() - 0.5) * 0.003, lon: g.lon + (Math.random() - 0.5) * 0.003,
          ghat_id: g.id, is_demo: true, reported_by: userId,
        });
      }
    };
    run();
    const id = setInterval(run, 8000);
    return () => { stop = true; clearInterval(id); };
  }, [enabled, userId]);
}
