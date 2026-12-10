import { useEffect, useState } from 'react';
import { api, safe } from '../lib/api.js';
import { useData } from '../context/Data.jsx';
import { CSV_TEMPLATE, parseCsvGhats, parseGeoJsonGhats } from '../lib/geo.js';
import { fetchOsmFacilities } from '../lib/osm.js';
import MapView from '../components/MapView.jsx';
import ElderAdmin from '../components/ElderAdmin.jsx';

const blank = { name: '', name_te: '', lat: '', lon: '', area_sqm: '', capacity: '', source: 'manual', source_ref: '', verified: false };

function Ghats() {
  const { data, reload } = useData();
  const [f, setF] = useState(blank), [edit, setEdit] = useState(null), [msg, setMsg] = useState(''), [prev, setPrev] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async (e) => {
    e.preventDefault();
    if (f.verified && !f.source_ref) return setMsg('Verified requires a source reference (official document / survey ID).');
    const row = { name: f.name, name_te: f.name_te || null, lat: +f.lat, lon: +f.lon, area_sqm: +f.area_sqm, capacity: parseInt(f.capacity, 10), source: f.source, source_ref: f.source_ref || null, verified: f.verified };
    const { error } = await safe(edit ? api.patch('/data/ghats/' + edit, row) : api.post('/data/ghats', row));
    setMsg(error?.message || 'Saved.'); if (!error) { setF(blank); setEdit(null); reload('ghats'); }
  };
  const del = async (id) => { if (confirm('Delete ghat and its readings?')) { await safe(api.del('/data/ghats/' + id)); reload(); } };
  const file = async (e) => {
    const fl = e.target.files[0]; if (!fl) return;
    const text = await fl.text();
    try { setPrev(/\.csv$/i.test(fl.name) ? parseCsvGhats(text) : parseGeoJsonGhats(text)); setMsg(''); } catch (er) { setMsg('Parse error: ' + er.message); }
  };
  const imp = async () => {
    const ok = prev.filter((p) => !p.errors.length).map((p) => p.row);
    const { error } = await safe(api.post('/data/ghats', ok));
    setMsg(error?.message || `Imported ${ok.length} ghats (unverified unless a source reference was cited).`); if (!error) { setPrev(null); reload('ghats'); }
  };
  const tpl = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([CSV_TEMPLATE])); a.download = 'ghats-template.csv'; a.click(); };
  return (
    <div>
      <div className="card"><h3>{edit ? 'Edit ghat' : 'Add ghat'}</h3>
        <p className="note">Enter only surveyed coordinates and areas. Locations stay UNVERIFIED until a source reference is cited and Verified is ticked.</p>
        <form className="grid-f" onSubmit={save}>
          <label>Name<input value={f.name} onChange={set('name')} required /></label><label>Name (Telugu)<input value={f.name_te} onChange={set('name_te')} /></label>
          <label>Latitude<input type="number" step="any" value={f.lat} onChange={set('lat')} required /></label><label>Longitude<input type="number" step="any" value={f.lon} onChange={set('lon')} required /></label>
          <label>Area (m²)<input type="number" step="any" min="1" value={f.area_sqm} onChange={set('area_sqm')} required /></label><label>Capacity<input type="number" min="1" value={f.capacity} onChange={set('capacity')} required /></label>
          <label>Source<select value={f.source} onChange={set('source')}>{['official', 'osm', 'manual', 'demo'].map((s) => <option key={s}>{s}</option>)}</select></label>
          <label>Source reference<input value={f.source_ref} onChange={set('source_ref')} /></label>
          <label className="inline"><input type="checkbox" checked={f.verified} onChange={set('verified')} /> Verified against source</label>
          <div className="row"><button className="primary">Save</button>{edit && <button type="button" onClick={() => { setEdit(null); setF(blank); }}>Cancel</button>}</div>
        </form>
      </div>
      <div className="card"><h3>Import CSV / GeoJSON</h3>
        <div className="row wrap"><input type="file" accept=".csv,.geojson,.json" onChange={file} /><button onClick={tpl}>CSV template</button></div>
        <small className="muted">GeoJSON: Point or Polygon features; properties: name, capacity, (area_sqm for points; polygons compute area), source, source_ref, verified.</small>
        {prev && <><table><thead><tr><th>Name</th><th>Lat</th><th>Lon</th><th>Area</th><th>Capacity</th><th>Issues</th></tr></thead><tbody>
          {prev.map((p, i) => <tr key={i} className={p.errors.length ? 'bad' : ''}><td>{p.row.name}</td><td>{p.row.lat}</td><td>{p.row.lon}</td><td>{p.row.area_sqm}</td><td>{p.row.capacity}</td><td>{p.errors.join('; ')}</td></tr>)}</tbody></table>
          <button className="primary" onClick={imp} disabled={!prev.some((p) => !p.errors.length)}>Import {prev.filter((p) => !p.errors.length).length} valid rows</button></>}
      </div>
      {msg && <p className="note">{msg}</p>}
      <div className="card"><div className="tablewrap"><table><thead><tr><th>Name</th><th>Lat</th><th>Lon</th><th>Area</th><th>Cap.</th><th>Status</th><th /></tr></thead><tbody>
        {data.ghats.map((g) => <tr key={g.id}><td>{g.name}</td><td>{g.lat}</td><td>{g.lon}</td><td>{g.area_sqm}</td><td>{g.capacity}</td>
          <td>{g.verified ? 'verified' : 'unverified'} · {g.source}</td>
          <td><button onClick={() => { setEdit(g.id); setF({ ...blank, ...g, name_te: g.name_te || '', source_ref: g.source_ref || '' }); window.scrollTo(0, 0); }}>Edit</button><button onClick={() => del(g.id)}>✕</button></td></tr>)}</tbody></table></div></div>
    </div>
  );
}

function Facilities() {
  const { data, reload } = useData();
  const [f, setF] = useState({ kind: 'hospital', name: '', lat: '', lon: '', phone: '', source: 'manual', source_ref: '', verified: false, note: '' }), [msg, setMsg] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async (e) => {
    e.preventDefault();
    const hosp = ['hospital', 'medical_camp'].includes(f.kind);
    const base = { name: f.name, lat: +f.lat, lon: +f.lon, source: f.source, source_ref: f.source_ref || null, verified: f.verified && !!f.source_ref, kind: f.kind };
    const { error } = await safe(api.post('/data/' + (hosp ? 'hospitals' : 'facilities'), hosp ? { ...base, phone: f.phone || null } : { ...base, note: f.note || null }));
    setMsg(error?.message || 'Saved.'); if (!error) { reload('hospitals'); reload('facilities'); }
  };
  const osm = async () => {
    setMsg('Querying OpenStreetMap…');
    try {
      const items = await fetchOsmFacilities();
      const have = new Set([...data.hospitals, ...data.facilities].map((x) => x.source_ref));
      const fresh = items.filter((i) => !have.has(i.row.source_ref)).slice(0, 300);
      for (const t of ['hospitals', 'facilities']) { const rows = fresh.filter((i) => i.table === t).map((i) => i.row); if (rows.length) { await api.post('/data/' + t, rows); } }
      setMsg(`Imported ${fresh.length} OSM features as UNVERIFIED candidates.`); reload('hospitals'); reload('facilities');
    } catch (e) { setMsg('OSM import failed: ' + e.message); }
  };
  const del = async (t, id) => { await safe(api.del(`/data/${t}/${id}`)); reload(); };
  return (
    <div>
      <div className="card"><h3>Add facility</h3>
        <form className="grid-f" onSubmit={save}>
          <label>Type<select value={f.kind} onChange={set('kind')}>{['hospital', 'medical_camp', 'ambulance_station', 'parking', 'ambulance_access', 'bike_ambulance', 'stretcher_relay', 'emergency_access'].map((k) => <option key={k}>{k}</option>)}</select></label>
          <label>Name<input value={f.name} onChange={set('name')} required /></label>
          <label>Latitude<input type="number" step="any" value={f.lat} onChange={set('lat')} required /></label><label>Longitude<input type="number" step="any" value={f.lon} onChange={set('lon')} required /></label>
          <label>Phone<input value={f.phone} onChange={set('phone')} /></label><label>Source ref<input value={f.source_ref} onChange={set('source_ref')} /></label>
          <label className="inline"><input type="checkbox" checked={f.verified} onChange={set('verified')} /> Verified (needs source ref)</label>
          <div className="row"><button className="primary">Save</button><button type="button" onClick={osm}>Import hospitals / ambulance stations / parking from OpenStreetMap</button></div>
        </form>{msg && <p className="note">{msg}</p>}</div>
      <div className="card"><div className="tablewrap"><table><thead><tr><th>Name</th><th>Type</th><th>Lat</th><th>Lon</th><th>Status</th><th /></tr></thead><tbody>
        {data.hospitals.map((h) => <tr key={h.id}><td>{h.name}</td><td>{h.kind}</td><td>{h.lat.toFixed(5)}</td><td>{h.lon.toFixed(5)}</td><td>{h.verified ? 'verified' : 'unverified'} · {h.source}</td><td><button onClick={() => del('hospitals', h.id)}>✕</button></td></tr>)}
        {data.facilities.map((h) => <tr key={h.id}><td>{h.name}</td><td>{h.kind}</td><td>{h.lat.toFixed(5)}</td><td>{h.lon.toFixed(5)}</td><td>{h.verified ? 'verified' : 'unverified'} · {h.source}</td><td><button onClick={() => del('facilities', h.id)}>✕</button></td></tr>)}</tbody></table></div></div>
    </div>
  );
}

function Settings() {
  const { thresholds, demoMode, data, reload } = useData();
  const [th, setTh] = useState(thresholds), [msg, setMsg] = useState(''), [hc, setHc] = useState({ name: '', name_te: '', lat: '', lon: '', phone: '' });
  const saveTh = async () => { const { error } = await safe(api.put('/thresholds', { moderate: +th.moderate, high: +th.high, critical: +th.critical })); setMsg(error?.message || 'Saved.'); reload(); };
  const addHc = async (e) => { e.preventDefault(); const { error } = await safe(api.post('/data/help_centres', { name: hc.name, name_te: hc.name_te || null, lat: +hc.lat, lon: +hc.lon, phone: hc.phone || null, source: 'manual' })); setMsg(error?.message || 'Help centre added.'); reload('help_centres'); };
  return (
    <div>
      <div className="card"><h3>Density thresholds (people / m²)</h3>
        <div className="row wrap">{['moderate', 'high', 'critical'].map((k) => <label key={k}>{k} ≥ <input type="number" step="0.1" value={th[k]} onChange={(e) => setTh({ ...th, [k]: e.target.value })} style={{ width: 80 }} /></label>)}<button className="primary" onClick={saveTh}>Save</button></div>
        <small className="muted">Low &lt; moderate ≤ Moderate &lt; high ≤ High &lt; critical ≤ Critical. Applied to new readings.</small></div>
      <div className="card"><h3>Data mode: {demoMode ? 'DEMO' : 'REAL'}</h3>
        <p className="muted">Change it in the root <code>.env</code> file (<code>DATA_MODE=demo</code> or <code>DATA_MODE=real</code>) and restart (<code>docker compose up -d</code>). The two modes keep separate databases, so nothing is lost when you switch.</p></div>
      <div className="card"><h3>Help centres</h3>
        <form className="grid-f" onSubmit={addHc}>
          <label>Name<input value={hc.name} onChange={(e) => setHc({ ...hc, name: e.target.value })} required /></label><label>Telugu name<input value={hc.name_te} onChange={(e) => setHc({ ...hc, name_te: e.target.value })} /></label>
          <label>Lat<input type="number" step="any" value={hc.lat} onChange={(e) => setHc({ ...hc, lat: e.target.value })} required /></label><label>Lon<input type="number" step="any" value={hc.lon} onChange={(e) => setHc({ ...hc, lon: e.target.value })} required /></label>
          <label>Phone<input value={hc.phone} onChange={(e) => setHc({ ...hc, phone: e.target.value })} /></label><button className="primary">Add</button></form>
        <ul>{data.help_centres.map((h) => <li key={h.id}>{h.name} {h.is_demo && '(DEMO)'}</li>)}</ul></div>
      {msg && <p className="note">{msg}</p>}
    </div>
  );
}

function Ambulances() {
  const { data, reload } = useData();
  const [f, setF] = useState({ call_sign: '', kind: 'BLS', lat: '', lon: '' }), [msg, setMsg] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const add = async (e) => {
    e.preventDefault();
    const { error } = await safe(api.post('/data/ambulances', { call_sign: f.call_sign, kind: f.kind, lat: +f.lat, lon: +f.lon }));
    setMsg(error?.message || 'Added.'); if (!error) { setF({ ...f, call_sign: '' }); reload(); }
  };
  const del = async (id) => { await safe(api.del('/data/ambulances/' + id)); reload(); };
  return (
    <div>
      <div className="card"><h3>Add ambulance</h3>
        <p className="note">Lat/lon is where the vehicle starts. A GPS tracker can keep it current with PATCH /api/data/ambulances/&lt;id&gt; and a JSON body like {'{"lat": 17.0, "lon": 81.78}'}.</p>
        <form className="grid-f" onSubmit={add}>
          <label>Call sign<input value={f.call_sign} onChange={set('call_sign')} required /></label>
          <label>Type<select value={f.kind} onChange={set('kind')}>{['ALS', 'BLS', 'bike'].map((k) => <option key={k}>{k}</option>)}</select></label>
          <label>Latitude<input type="number" step="any" value={f.lat} onChange={set('lat')} required /></label>
          <label>Longitude<input type="number" step="any" value={f.lon} onChange={set('lon')} required /></label>
          <div className="row"><button className="primary">Add</button></div>
        </form>{msg && <p className="note">{msg}</p>}</div>
      <div className="card"><table><thead><tr><th>Call sign</th><th>Type</th><th>Status</th><th>Lat</th><th>Lon</th><th /></tr></thead><tbody>
        {data.ambulances.map((a) => <tr key={a.id}><td>{a.call_sign}</td><td>{a.kind}</td><td>{a.status}</td><td>{a.lat.toFixed(5)}</td><td>{a.lon.toFixed(5)}</td><td><button onClick={() => del(a.id)}>✕</button></td></tr>)}</tbody></table></div>
    </div>
  );
}

function Users() {
  const [list, setList] = useState([]), [f, setF] = useState({ username: '', name: '', role: 'volunteer', password: '' }), [msg, setMsg] = useState('');
  const load = () => api.get('/users').then(setList).catch((e) => setMsg(e.message));
  useEffect(() => { load(); }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const add = async (e) => { e.preventDefault(); const { error } = await safe(api.post('/users', f)); setMsg(error?.message || 'User added.'); if (!error) { setF({ ...f, username: '', name: '', password: '' }); load(); } };
  const role = async (u, r) => { const { error } = await safe(api.patch('/users/' + u, { role: r })); setMsg(error?.message || 'Role changed.'); load(); };
  const pw = async (u) => { const p = prompt('New password for ' + u + ' (min 6 characters)'); if (p) { const { error } = await safe(api.patch('/users/' + u, { password: p })); setMsg(error?.message || 'Password changed.'); } };
  const del = async (u) => { if (confirm('Delete user ' + u + '?')) { const { error } = await safe(api.del('/users/' + u)); setMsg(error?.message || ''); load(); } };
  return (
    <div>
      <div className="card"><h3>Add user</h3>
        <p className="note">admin = everything · police = dispatch, missing/found, reunification, traffic · medical = dispatch, ambulances, hospitals · volunteer = register missing/found persons, view map.</p>
        <form className="grid-f" onSubmit={add}>
          <label>Username<input value={f.username} onChange={set('username')} required /></label><label>Full name<input value={f.name} onChange={set('name')} /></label>
          <label>Role<select value={f.role} onChange={set('role')}>{['admin', 'police', 'medical', 'volunteer', 'user'].map((r) => <option key={r}>{r}</option>)}</select></label>
          <label>Password<input type="password" value={f.password} onChange={set('password')} minLength={6} required /></label>
          <div className="row"><button className="primary">Add</button></div>
        </form>{msg && <p className="note">{msg}</p>}</div>
      <div className="card"><p className="note">Change the sample passwords before a real deployment.</p><table><thead><tr><th>User</th><th>Name</th><th>Role</th><th /></tr></thead><tbody>
        {list.map((u) => <tr key={u.username}><td>{u.username}</td><td>{u.name}</td>
          <td><select value={u.role} onChange={(e) => role(u.username, e.target.value)}>{['admin', 'police', 'medical', 'volunteer', 'user'].map((r) => <option key={r}>{r}</option>)}</select></td>
          <td><button onClick={() => pw(u.username)}>Password</button> <button onClick={() => del(u.username)}>✕</button></td></tr>)}</tbody></table></div>
    </div>
  );
}

function Cameras() {
  const { data, reload } = useData();
  const blank = { name: '', lat: 17.0, lon: 81.77, stream_url: '', feed_type: 'hls', status: 'online' };
  const [f, setF] = useState(blank), [msg, setMsg] = useState('');
  const save = async (e) => {
    e.preventDefault();
    try { await api.post('/data/cameras', { ...f, lat: +f.lat, lon: +f.lon }); setF(blank); setMsg('Camera added.'); reload(); }
    catch (err) { setMsg(err.message); }
  };
  const del = async (id) => { await api.del('/data/cameras/' + id); reload(); };
  return (
    <div className="split">
      <div className="card">
        <h3>CCTV Cameras ({(data.cameras || []).length})</h3>
        <div className="list">
          {(data.cameras || []).map((c) => (
            <div key={c.id} className="item">
              <div><b>📹 {c.name}</b> <small>{c.feed_type || 'hls'} · {c.status || 'online'}</small><div className="muted">{c.stream_url || 'No URL'}</div></div>
              <button className="danger" onClick={() => del(c.id)}>Delete</button>
            </div>
          ))}
        </div>
      </div>
      <form className="card form" onSubmit={save}>
        <h3>Add CCTV Camera</h3>
        <label>Name <input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Pushkar Ghat North Cam" /></label>
        <div className="row">
          <label>Lat <input type="number" step="any" required value={f.lat} onChange={(e) => setF({ ...f, lat: e.target.value })} /></label>
          <label>Lon <input type="number" step="any" required value={f.lon} onChange={(e) => setF({ ...f, lon: e.target.value })} /></label>
        </div>
        <label>Stream URL <input required value={f.stream_url} onChange={(e) => setF({ ...f, stream_url: e.target.value })} placeholder="https://.../stream.m3u8 or mjpeg URL" /></label>
        <div className="row">
          <label>Feed Type <select value={f.feed_type} onChange={(e) => setF({ ...f, feed_type: e.target.value })}>
            <option value="hls">HLS (.m3u8)</option><option value="mp4">MP4 / WebM</option><option value="mjpeg">MJPEG</option><option value="snapshot">Snapshot</option>
          </select></label>
          <label>Status <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="online">Online</option><option value="offline">Offline</option>
          </select></label>
        </div>
        <button className="primary">Save Camera</button>
        {msg && <p className="muted">{msg}</p>}
      </form>
    </div>
  );
}

function Parking() {
  const { data, reload } = useData();
  const blank = { parking_area: 'Riverbank Parking', block_prefix: 'Block', lat: 17.005, lon: 81.771, num_blocks: 2, total_slots: 30, occupied_slots: 0 };
  const [f, setF] = useState(blank), [msg, setMsg] = useState('');

  const buildBlocks = () => {
    const n = Math.max(1, Math.min(10, +f.num_blocks || 1));
    const tot = Math.max(1, +f.total_slots || 20);
    const cols = Math.min(10, Math.max(4, Math.ceil(Math.sqrt(tot))));
    const stepLon = cols * 0.000045 + 0.00006;
    return Array.from({ length: n }, (_, i) => ({
      id: `preview-${i}`,
      name: `${f.block_prefix || 'Block'} ${String.fromCharCode(65 + i)}`,
      parking_area: f.parking_area || 'Parking Area',
      lat: +f.lat,
      lon: +f.lon + i * stepLon,
      total_slots: tot,
      occupied_slots: Math.min(tot, +f.occupied_slots || 0),
    }));
  };

  const previewBlocks = buildBlocks();

  const save = async (e) => {
    e.preventDefault();
    try {
      for (const b of previewBlocks) {
        const { id, ...payload } = b;
        await api.post('/data/parking_blocks', payload);
      }
      setMsg(`Saved ${previewBlocks.length} block(s) for ${f.parking_area}. Click another empty area to add more.`);
      reload();
    } catch (err) { setMsg(err.message); }
  };
  const del = async (id) => { await api.del('/data/parking_blocks/' + id); reload(); };
  return (
    <div className="split">
      <div className="card">
        <h3>Click empty space on map to place Parking Blocks</h3>
        <div style={{ height: 400, borderRadius: 8, overflow: 'hidden', marginBottom: 10 }}>
          <MapView
            ghats={data.ghats}
            parkingBlocks={[...(data.parking_blocks || []), ...previewBlocks]}
            onMapClick={({ lat, lon }) => setF((p) => ({ ...p, lat: +lat.toFixed(6), lon: +lon.toFixed(6) }))}
            initialLayers={{ heat: false, hospitals: false, camps: false, stations: false, help: false, access: false, cameras: false, ambulances: false }}
          />
        </div>
        <div className="list">
          {(data.parking_blocks || []).map((b) => (
            <div key={b.id} className="item">
              <div><b>🅿️ {b.parking_area ? `${b.parking_area} · ` : ''}{b.name}</b> <small>{b.total_slots - (b.occupied_slots || 0)}/{b.total_slots} free</small></div>
              <button className="danger" onClick={() => del(b.id)}>Delete</button>
            </div>
          ))}
        </div>
      </div>
      <form className="card form" onSubmit={save}>
        <h3>Add Parking Area & Blocks</h3>
        <p className="muted">Click any empty area on the satellite map, choose number of blocks & slots per block, then save. Repeat for multiple areas.</p>
        <label>Parking Area Name <input required value={f.parking_area} onChange={(e) => setF({ ...f, parking_area: e.target.value })} /></label>
        <label>Block Prefix <input required value={f.block_prefix} onChange={(e) => setF({ ...f, block_prefix: e.target.value })} placeholder="Block" /></label>
        <div className="row">
          <label>Lat <input type="number" step="any" required value={f.lat} onChange={(e) => setF({ ...f, lat: e.target.value })} /></label>
          <label>Lon <input type="number" step="any" required value={f.lon} onChange={(e) => setF({ ...f, lon: e.target.value })} /></label>
        </div>
        <div className="row">
          <label>No. of Blocks <input type="number" min="1" max="10" required value={f.num_blocks} onChange={(e) => setF({ ...f, num_blocks: e.target.value })} /></label>
          <label>Slots / Block <input type="number" min="1" max="200" required value={f.total_slots} onChange={(e) => setF({ ...f, total_slots: e.target.value })} /></label>
        </div>
        <label>Initial Occupied / Block <input type="number" min="0" required value={f.occupied_slots} onChange={(e) => setF({ ...f, occupied_slots: e.target.value })} /></label>
        <button className="primary">Save Parking Area ({previewBlocks.length} blocks)</button>
        {msg && <p className="muted">{msg}</p>}
      </form>
    </div>
  );
}

export default function Admin() {
  const [tab, setTab] = useState('ghats');
  const tabs = { ghats: Ghats, facilities: Facilities, cameras: Cameras, parking: Parking, elder_brain: ElderAdmin, ambulances: Ambulances, users: Users, settings: Settings };
  const labels = { elder_brain: 'Elder Brain (MD & CSV)' };
  const T = tabs[tab];
  return <div className="page"><div className="row wrap">{Object.keys(tabs).map((k) => <button key={k} className={tab === k ? 'primary' : ''} onClick={() => setTab(k)}>{labels[k] || k}</button>)}</div><T /></div>;
}
