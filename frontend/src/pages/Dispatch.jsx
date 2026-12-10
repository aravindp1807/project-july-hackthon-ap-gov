import { useEffect, useMemo, useRef, useState } from 'react';
import { api, safe } from '../lib/api.js';
import { useData } from '../context/Data.jsx';
import { cumulative, haversine, nearest, pointAt } from '../lib/geo.js';
import { getSavedLocation, saveLocation } from '../lib/location.js';
import { driveRoute, walkRoute } from '../lib/routing.js';
import { TRAFFIC, activeReports, analyseRoute, fmtDist, fmtDur } from '../lib/traffic.js';
import MapView from '../components/MapView.jsx';

const est = (a, b, kmh = 25) => { const d = haversine(a, b) * 1.4; return { distance: d, duration: d / (kmh / 3.6), estimated: true }; };
const ACTIVE = ['reported', 'dispatched', 'on_scene', 'transporting'];

export default function Dispatch() {
  const { data, demoMode, thresholds, reload } = useData();
  const canWrite = true;
  const [em, setEm] = useState(null);
  const [incId, setIncId] = useState(null);
  const [form, setForm] = useState({ type: 'medical', severity: 2, description: '' });
  const [cands, setCands] = useState([]);
  const [ambId, setAmbId] = useState('');
  const [destId, setDestId] = useState('');
  const [alts, setAlts] = useState({ scene: [], dest: [] });
  const [pick, setPick] = useState({ scene: 0, dest: 0 });
  const [last, setLast] = useState({ access: [], bike: [], relay: [] });
  const [accId, setAccId] = useState('');
  const [walk, setWalk] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [closeMode, setCloseMode] = useState(false);
  const [liveAmb, setLiveAmb] = useState({});
  const [speed, setSpeed] = useState(10);
  const [fit, setFit] = useState(0);
  const plans = useRef({}), anim = useRef({ stop: false });

  const reports = useMemo(() => activeReports(data.traffic_reports), [data.traffic_reports]);
  const trafficDemo = reports.length === 0 || reports.some((r) => r.is_demo);
  const dests = useMemo(() => (em ? nearest(em, data.hospitals, 50) : data.hospitals), [em, data.hospitals]);
  const amb = data.ambulances.find((a) => a.id === ambId);
  const dest = data.hospitals.find((h) => h.id === destId);
  useEffect(() => () => { anim.current.stop = true; }, []);

  // emergency selected -> default hospital, ambulance ranking, last-mile
  useEffect(() => {
    if (!em) return;
    let dead = false;
    setDestId((p) => p || nearest(em, data.hospitals.filter((h) => h.kind === 'hospital'), 1)[0]?.id || '');
    (async () => {
      setBusy('Finding ambulances…'); setMsg('');
      const avail = nearest(em, data.ambulances.filter((a) => a.status === 'available'), 5);
      const res = await Promise.all(avail.map(async (a) => {
        try {
          const [r] = await driveRoute(a, em, false);
          const an = analyseRoute(r.coords, r.duration, reports, data.ghats);
          return { amb: a, distance: r.distance, eta: an.adjDuration, blocked: an.blocked, estimated: false };
        } catch { const e = est(a, em, a.kind === 'bike' ? 30 : 25); return { amb: a, distance: e.distance, eta: e.duration, estimated: true }; }
      }));
      if (dead) return;
      res.sort((a, b) => a.eta - b.eta);
      setCands(res); setAmbId(res[0]?.amb.id || '');
      // last mile
      const mk = async (list) => Promise.all(list.map(async (f) => {
        try { const w = await walkRoute(f, em); return { f, distance: w.distance, duration: w.duration, coords: w.coords, estimated: false }; }
        catch { const e = est(f, em, 4.5); return { f, distance: e.distance, duration: e.duration, coords: [[f.lat, f.lon], [em.lat, em.lon]], estimated: true }; }
      }));
      const by = (k, n) => nearest(em, data.facilities.filter((f) => f.kind === k), n);
      const [access, bike, relay] = await Promise.all([mk(by('ambulance_access', 3)), mk(by('bike_ambulance', 2)), mk(by('stretcher_relay', 3))]);
      if (dead) return;
      setLast({ access, bike, relay }); setAccId(access[0]?.f.id || ''); setBusy('');
    })();
    return () => { dead = true; };
  }, [em?.lat, em?.lon]);

  // route calculation
  useEffect(() => {
    if (!em || !amb || !dest) return;
    let dead = false;
    (async () => {
      setBusy('Calculating road routes…');
      try {
        const build = (rs) => rs.map((r, i) => ({ ...r, ...analyseRoute(r.coords, r.duration, reports, data.ghats), id: i }));
        const [s, d] = await Promise.all([driveRoute(amb, em), driveRoute(em, dest)]);
        if (dead) return;
        const S = build(s), D = build(d);
        const best = (a) => Math.max(0, a.map((x, i) => [x, i]).sort((p, q) => (p[0].blocked - q[0].blocked) || (p[0].adjDuration - q[0].adjDuration))[0]?.[1] ?? 0);
        setAlts({ scene: S, dest: D }); setPick({ scene: best(S), dest: best(D) }); setFit((x) => x + 1); setMsg('');
      } catch (e) { if (!dead) { setAlts({ scene: [], dest: [] }); setMsg('Road routing unavailable: ' + e.message + '. Showing estimates only.'); } }
      setBusy('');
    })();
    return () => { dead = true; };
  }, [em?.lat, em?.lon, ambId, destId, reports.length]);

  const acc = [...last.access, ...last.bike, ...last.relay].find((x) => x.f.id === accId);
  useEffect(() => setWalk(acc?.coords || null), [accId, last]);

  const sceneR = alts.scene[pick.scene], destR = alts.dest[pick.dest];
  const routes = [
    ...alts.scene.map((r, i) => ({ ...r, selected: i === pick.scene, label: `To scene #${i + 1}`, demo: trafficDemo, onClick: () => setPick((p) => ({ ...p, scene: i })) })),
    ...alts.dest.map((r, i) => ({ ...r, selected: i === pick.dest, label: `To hospital #${i + 1}`, demo: trafficDemo, onClick: () => setPick((p) => ({ ...p, dest: i })) })),
  ];

  const useDeviceEmergency = () => {
    const applyLoc = (p) => {
      setEm(p);
      setIncId(null);
      setAmbId('');
      setAlts({ scene: [], dest: [] });
      setDestId('');
      setFit((x) => x + 1);
      setMsg('Emergency set to your device location.');
    };
    const saved = getSavedLocation();
    if (saved) applyLoc({ lat: saved.lat, lon: saved.lon });
    navigator.geolocation?.getCurrentPosition(
      (pos) => {
        const next = { lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy || 30 };
        saveLocation(next);
        applyLoc({ lat: next.lat, lon: next.lon });
      },
      (err) => {
        if (!saved) setMsg(err?.code === 1 ? 'Location permission denied.' : 'Unable to get device location.');
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
    );
  };

  const onMapClick = async (p) => {
    if (!canWrite) return;
    if (closeMode) {
      const { error } = await safe(api.post('/data/traffic_reports', { ...p, level: 'closed', source: 'manual', expires_at: new Date(Date.now() + 12 * 3600e3).toISOString() })); reload();
      setMsg(error ? error.message : 'Road closure marked (12h).'); return;
    }
    setEm(p); setIncId(null); setAmbId(''); setAlts({ scene: [], dest: [] }); setDestId('');
  };
  const selectIncident = (i) => { setEm({ lat: i.lat, lon: i.lon }); setIncId(i.id); setForm({ type: i.type, severity: i.severity, description: i.description || '' }); setDestId(i.hospital_id || ''); };

  const dispatch = async () => {
    if (!amb || !dest || !sceneR || !destR) return setMsg('Select ambulance, destination and calculate routes first.');
    setBusy('Dispatching…');
    let id = incId;
    if (!id) {
      const { data: row, error } = await safe(api.post('/data/emergency_incidents', { ...form, severity: +form.severity, lat: em.lat, lon: em.lon }));
      if (error) { setBusy(''); return setMsg(error.message); }
      id = row.id; setIncId(id);
    }
    const { error } = await safe(api.patch('/data/emergency_incidents/' + id, {
      status: 'dispatched', ambulance_id: amb.id, hospital_id: dest.id, access_point_id: acc?.f.id || null,
      route_distance_m: Math.round(sceneR.distance + destR.distance), eta_s: Math.round(sceneR.adjDuration), dispatched_at: new Date().toISOString(),
    }));
    if (!error) await safe(api.patch('/data/ambulances/' + amb.id, { status: 'dispatched' }));
    reload();
    plans.current[id] = { amb: amb.id, scene: sceneR.coords, dest: destR.coords };
    setBusy(''); setMsg(error ? error.message : `Dispatched ${amb.call_sign}. ETA ${fmtDur(sceneR.adjDuration)}${trafficDemo ? ' (DEMO traffic)' : ''}.`);
  };

  const setStatus = async (i, status) => {
    const ts = { on_scene: 'arrived_at', completed: 'completed_at' }[status];
    await safe(api.patch('/data/emergency_incidents/' + i.id, { status, ...(ts ? { [ts]: new Date().toISOString() } : {}) }));
    if (i.ambulance_id) await safe(api.patch('/data/ambulances/' + i.ambulance_id, { status: { on_scene: 'on_scene', transporting: 'transporting', completed: 'available', cancelled: 'available' }[status] || 'dispatched' }));
    reload();
  };

  const simulate = async (i) => {
    const plan = plans.current[i.id];
    if (!plan) return setMsg('Movement simulation needs routes from a dispatch made in this session.');
    anim.current = { stop: false };
    const leg = (coords) => new Promise((res) => {
      const cum = cumulative(coords), total = cum[cum.length - 1]; let d = 0, n = 0;
      const timer = setInterval(() => {
        if (anim.current.stop) { clearInterval(timer); return res(false); }
        d += 14 * speed * 0.5; const pos = pointAt(coords, cum, d);
        setLiveAmb((p) => ({ ...p, [plan.amb]: pos }));
        if (++n % 2 === 0) safe(api.patch('/data/ambulances/' + plan.amb, { lat: pos[0], lon: pos[1] }));
        if (d >= total) { clearInterval(timer); res(true); }
      }, 500);
    });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    if (!(await leg(plan.scene))) return;
    await setStatus(i, 'on_scene'); await wait(3000);
    await safe(api.patch('/data/emergency_incidents/' + i.id, { status: 'transporting' }));
    await safe(api.patch('/data/ambulances/' + plan.amb, { status: 'transporting' }));
    if (!(await leg(plan.dest))) return;
    await setStatus({ ...i, ambulance_id: plan.amb }, 'completed');
    setLiveAmb((p) => { const c = { ...p }; delete c[plan.amb]; return c; });
  };

  const active = data.emergency_incidents.filter((i) => ACTIVE.includes(i.status));
  const row = (x, kind) => (
    <tr key={x.f.id} className={x.f.id === accId ? 'sel' : ''} onClick={() => setAccId(x.f.id)}>
      <td>{kind}</td><td>{x.f.name}{!x.f.verified && ' ⚠'}</td><td>{fmtDist(x.distance)}</td><td>{fmtDur(x.duration)}{x.estimated && ' (est.)'}</td>
    </tr>);
  const altTable = (arr, key, title) => arr.length > 0 && (
    <div><b>{title}</b><table><thead><tr><th></th><th>Dist</th><th>ETA</th><th>Traffic</th></tr></thead><tbody>
      {arr.map((r, i) => (
        <tr key={i} className={i === pick[key] ? 'sel' : ''} onClick={() => setPick({ ...pick, [key]: i })}>
          <td>#{i + 1}</td><td>{fmtDist(r.distance)}</td><td>{fmtDur(r.adjDuration)}</td>
          <td><span className="chip" style={{ background: TRAFFIC[r.worst].color }}>{TRAFFIC[r.worst].label}</span>{r.blocked && <span className="tag warn">closure on route</span>}</td>
        </tr>))}
    </tbody></table></div>);

  return (
    <div className="page">
      <div className="grid2">
        <div className="mapbox tall">
          <MapView ghats={data.ghats} hospitals={data.hospitals} facilities={data.facilities} helpCentres={data.help_centres} cameras={data.cameras || []} parkingBlocks={data.parking_blocks || []} ambulances={data.ambulances} traffic={data.traffic_reports}
            thresholds={thresholds} onMapClick={onMapClick} emergency={em} routes={routes} walkLine={walk} accessSel={accId} liveAmb={liveAmb}
            fitKey={fit} fitPoints={[em && [em.lat, em.lon], amb && [amb.lat, amb.lon], dest && [dest.lat, dest.lon]]}
            initialLayers={{ traffic: true, heat: false, parking: true }} legend="traffic" />
        </div>
        <div className="side">
          <div className="card">
            <h3>Emergency</h3>
            {!canWrite && <p className="err">Read-only: your role cannot dispatch.</p>}
            <div className="row wrap" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: 13 }}>{em ? `Location: ${em.lat.toFixed(5)}, ${em.lon.toFixed(5)}` : 'Click map or use device GPS.'}</span>
              <button type="button" onClick={useDeviceEmergency}>📍 Use My Device Location</button>
            </div>
            {canWrite && <label className="inline"><input type="checkbox" checked={closeMode} onChange={(e) => setCloseMode(e.target.checked)} /> Mark road closure mode (click map)</label>}
            <div className="row">
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                {['medical', 'stampede_risk', 'drowning', 'accident', 'other'].map((x) => <option key={x}>{x}</option>)}</select>
              <select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })}>
                {[1, 2, 3, 4].map((x) => <option key={x} value={x}>Severity {x}</option>)}</select>
            </div>
            <input placeholder="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            {busy && <p className="muted">{busy}</p>}{msg && <p className="note">{msg}</p>}
          </div>
          {em && <>
            <div className="card">
              <h3>Nearest available ambulances</h3>
              {cands.length === 0 && <p className="muted">None available.</p>}
              <table><tbody>{cands.map((c) => (
                <tr key={c.amb.id} className={c.amb.id === ambId ? 'sel' : ''} onClick={() => setAmbId(c.amb.id)}>
                  <td>{c.amb.call_sign}{c.amb.is_demo && ' (DEMO)'}</td><td>{c.amb.kind}</td><td>{fmtDist(c.distance)}</td><td>{fmtDur(c.eta)}{c.estimated && ' (est.)'}</td></tr>))}</tbody></table>
              <h3>Destination</h3>
              <select value={destId} onChange={(e) => setDestId(e.target.value)}>
                <option value="">Select hospital / medical camp</option>
                {dests.map((h) => <option key={h.id} value={h.id}>{h.name} ({h.kind === 'hospital' ? 'hospital' : 'camp'}{h._d ? ', ' + fmtDist(h._d) : ''}){h.verified ? '' : ' ⚠'}</option>)}
              </select>
            </div>
            <div className="card">
              <h3>Routes <span className="tag demo">{trafficDemo ? 'Traffic: DEMO DATA' : 'Traffic: provider data'}</span></h3>
              {altTable(alts.scene, 'scene', 'Ambulance → scene')}
              {altTable(alts.dest, 'dest', 'Scene → destination')}
              {sceneR && destR && <p><b>Total:</b> {fmtDist(sceneR.distance + destR.distance)} · scene ETA {fmtDur(sceneR.adjDuration)} · to destination +{fmtDur(destR.adjDuration)}</p>}
              <small className="muted">Routes follow the OpenStreetMap road network (OSRM). Closures are flagged, not avoided automatically; choose an unblocked alternative.</small>
            </div>
            <div className="card">
              <h3>Last-mile access</h3>
              <table><thead><tr><th>Type</th><th>Point</th><th>Walk</th><th>Time</th></tr></thead><tbody>
                {last.access.map((x) => row(x, 'Ambulance access'))}{last.bike.map((x) => row(x, 'Bike ambulance'))}{last.relay.map((x) => row(x, 'Stretcher relay'))}
              </tbody></table>
              {acc && acc.distance > 150 && <p className="note">Walking distance {fmtDist(acc.distance)}: use stretcher relay / bike ambulance for the final stretch.</p>}
              {last.access.length + last.bike.length + last.relay.length === 0 && <p className="muted">No access points registered. Add them in Admin → Facilities.</p>}
            </div>
            {canWrite && <div className="row">
              <button className="primary" onClick={dispatch} disabled={!sceneR || !destR}>Dispatch ambulance</button>
              <button disabled title="Official 108 dispatch is not connected. Integration point only (FastAPI /api/dispatch/108).">Send to 108 (not connected)</button>
            </div>}
          </>}
          <div className="card">
            <h3>Active incidents</h3>
            {demoMode && <label className="inline">Demo speed ×<input type="number" min="1" max="60" value={speed} onChange={(e) => setSpeed(+e.target.value || 1)} style={{ width: 60 }} /></label>}
            {active.length === 0 && <p className="muted">None.</p>}
            {active.map((i) => (
              <div key={i.id} className="alert" style={{ borderLeftColor: ['#2e9e5b', '#e6b800', '#f07f1a', '#d62d2d'][i.severity - 1] }}>
                <b>{i.incident_ref}</b> {i.type} · {i.status}{i.is_demo && <span className="tag demo">DEMO</span>}<br />
                <small>{data.ambulances.find((a) => a.id === i.ambulance_id)?.call_sign || 'no ambulance'}{i.eta_s ? ` · ETA ${fmtDur(i.eta_s)}` : ''}</small>
                <div className="row wrap">
                  <button onClick={() => selectIncident(i)}>Open</button>
                  {canWrite && i.ambulance_id && ['on_scene', 'transporting', 'completed'].map((s) => <button key={s} onClick={() => setStatus(i, s)}>{s.replace('_', ' ')}</button>)}
                  {canWrite && <button onClick={() => setStatus(i, 'cancelled')}>cancel</button>}
                  {canWrite && i.is_demo && i.status === 'dispatched' && <button onClick={() => simulate(i)}>▶ Simulate movement</button>}
                  {canWrite && <button onClick={() => { anim.current.stop = true; setLiveAmb({}); }}>■ Stop sim</button>}
                </div>
              </div>))}
          </div>
        </div>
      </div>
    </div>
  );
}
