import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../lib/api.js';
import { useData } from '../context/Data.jsx';
import { LEVELS } from '../lib/density.js';

const C = ({ title, children, h = 240 }) => <div className="card"><h3>{title}</h3><div style={{ height: h }}><ResponsiveContainer>{children}</ResponsiveContainer></div></div>;

export default function Analytics() {
  const { data, demoMode } = useData();
  const [d, setD] = useState({}), [ghat, setGhat] = useState('');
  const load = async () => { try { setD(await api.get('/analytics')); } catch {} };
  useEffect(() => { load(); }, []);
  useEffect(() => { if (!ghat && data.ghats[0]) setGhat(data.ghats[0].id); }, [data.ghats]);
  const trend = (d.trend || []).filter((r) => r.ghat_id === ghat).sort((a, b) => a.hour.localeCompare(b.hour)).map((r) => ({ t: new Date(r.hour).toLocaleString([], { day: '2-digit', hour: '2-digit' }), avg: +r.avg_density, peak: r.peak_people }));
  const days = {};
  (d.alerts || []).forEach((r) => { (days[r.day] ||= { day: r.day, High: 0, Critical: 0 })[r.level === 4 ? 'Critical' : 'High'] += r.alerts; });
  const resp = (d.resp || []).sort((a, b) => a.day.localeCompare(b.day)).map((r) => ({ day: r.day, dispatch: +(r.avg_dispatch_s / 60).toFixed(1), arrival: +(r.avg_arrival_s / 60).toFixed(1) }));
  const ghatBars = data.ghats.map((g) => ({ name: g.name.replace(' (unverified)', ''), density: +g.current_density, level: g.current_level, people: g.current_people }));
  const r = d.reun;
  return (
    <div className="page">
      {demoMode && <p className="note">Charts include DEMO/simulated records where flagged in the database.</p>}
      <div className="cards">
        <div className="stat"><span>Missing reports</span><b>{r?.total_missing ?? '—'}</b></div>
        <div className="stat"><span>Reunited</span><b>{r?.reunited ?? '—'}</b></div>
        <div className="stat"><span>Reunification success rate</span><b>{r?.total_missing ? Math.round((r.reunited / r.total_missing) * 100) + '%' : '—'}</b></div>
        <div className="stat"><span>Still active</span><b>{r?.active ?? '—'}</b></div>
        <button onClick={load}>Refresh</button>
      </div>
      <div className="grid2 even">
        <C title="Ghat-wise crowd comparison (people/m²)"><BarChart data={ghatBars}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" /><YAxis /><Tooltip />
          <Bar dataKey="density">{ghatBars.map((g, i) => <Cell key={i} fill={LEVELS[g.level].color} />)}</Bar></BarChart></C>
        <div><select value={ghat} onChange={(e) => setGhat(e.target.value)}>{data.ghats.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
          <C title="Crowd density trend (72h, hourly avg)" h={210}><LineChart data={trend}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="t" minTickGap={30} /><YAxis /><Tooltip />
            <Line dataKey="avg" stroke="#0A6B3A" dot={false} strokeWidth={2} /></LineChart></C></div>
        <C title="Critical / high alert statistics (per day)"><BarChart data={Object.values(days)}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="day" /><YAxis allowDecimals={false} /><Tooltip /><Legend />
          <Bar dataKey="High" stackId="a" fill={LEVELS[3].color} /><Bar dataKey="Critical" stackId="a" fill={LEVELS[4].color} /></BarChart></C>
        <C title="Emergency response times (minutes)"><LineChart data={resp}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="day" /><YAxis /><Tooltip /><Legend />
          <Line dataKey="dispatch" name="Report → dispatch" stroke="#F2B632" strokeWidth={2} /><Line dataKey="arrival" name="Report → arrival" stroke="#d62d2d" strokeWidth={2} /></LineChart></C>
        <C title="Ambulance utilization"><BarChart data={d.util || []}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="call_sign" /><YAxis allowDecimals={false} /><Tooltip /><Legend />
          <Bar dataKey="dispatches" fill="#0A6B3A" /><Bar dataKey="busy_minutes" name="busy minutes" fill="#4F6258" /></BarChart></C>
        <C title="Missing-person reports per day"><BarChart data={d.daily || []}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="day" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="reports" fill="#0A6B3A" /></BarChart></C>
      </div>
    </div>
  );
}
