import { useEffect, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../lib/supabase.js';
import { LEVELS, fmt } from '../lib/density.js';
import { useI18n } from '../context/I18n.jsx';

export default function GhatPanel({ ghat, thresholds }) {
  const { t } = useI18n();
  const [hist, setHist] = useState([]);
  useEffect(() => {
    if (!ghat) return;
    const since = new Date(Date.now() - 24 * 3600e3).toISOString();
    supabase.from('crowd_readings').select('recorded_at,density,estimated_people').eq('ghat_id', ghat.id).gte('recorded_at', since).order('recorded_at').limit(1000)
      .then(({ data }) => setHist((data || []).map((r) => ({ ts: new Date(r.recorded_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), density: +r.density, people: r.estimated_people }))));
  }, [ghat?.id, ghat?.last_reading_at]);
  if (!ghat) return <div className="card muted">Select a ghat on the map or table.</div>;
  const lv = LEVELS[ghat.current_level];
  return (
    <div className="card">
      <h3>{ghat.name}</h3>
      <p>{ghat.verified ? <span className="tag ok">Verified location</span> : <span className="tag warn">UNVERIFIED – not official</span>} {ghat.is_demo && <span className="tag demo">DEMO</span>}</p>
      <div className="kv">
        <span>Alert level</span><b style={{ color: lv.color }}>{t(lv.name)} ({ghat.current_level}/4)</b>
        <span>Estimated crowd</span><b>{fmt(ghat.current_people)}</b>
        <span>Area</span><b>{fmt(ghat.area_sqm)} m²</b>
        <span>People per m²</span><b>{fmt(ghat.current_density, 2)}</b>
        <span>Capacity</span><b>{fmt(ghat.capacity)} ({fmt((ghat.current_people / ghat.capacity) * 100)}%)</b>
        <span>Entry / exit flow</span><b>{fmt(ghat.entry_flow)} / {fmt(ghat.exit_flow)} per interval</b>
        <span>Updated</span><b>{ghat.last_reading_at ? new Date(ghat.last_reading_at).toLocaleTimeString() : '—'}</b>
        <span>Coordinates</span><b>{ghat.lat.toFixed(5)}, {ghat.lon.toFixed(5)}</b>
        <span>Source</span><b>{ghat.source}{ghat.source_ref ? ` (${ghat.source_ref})` : ''}</b>
      </div>
      <h4>Density – last 24h (people/m²)</h4>
      <div style={{ height: 180 }}>
        <ResponsiveContainer>
          <LineChart data={hist}>
            <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="ts" minTickGap={40} /><YAxis width={34} />
            <Tooltip />
            <ReferenceLine y={thresholds.moderate} stroke={LEVELS[2].color} strokeDasharray="4 4" />
            <ReferenceLine y={thresholds.high} stroke={LEVELS[3].color} strokeDasharray="4 4" />
            <ReferenceLine y={thresholds.critical} stroke={LEVELS[4].color} strokeDasharray="4 4" />
            <Line type="monotone" dataKey="density" stroke="#1565c0" dot={false} strokeWidth={2} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
