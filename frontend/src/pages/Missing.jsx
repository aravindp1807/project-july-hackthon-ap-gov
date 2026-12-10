import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { api, safe } from '../lib/api.js';
import { useData } from '../context/Data.jsx';
import { useI18n } from '../context/I18n.jsx';
import { enqueue, getQueue, isNetworkError, newWristbandCode, saveCase, syncQueue } from '../lib/offline.js';

const STATUS = ['reported', 'searching', 'possible_match', 'verification_pending', 'reunited', 'closed'];
const stLabel = (t, s) => (s === 'reunited' ? t('reunited_s') : t(s));
const MANUAL = ['reported', 'searching', 'possible_match', 'closed'];

function resize(file, max = 800) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = img.width * s; c.height = img.height * s; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = rej; img.src = url;
  });
}

function CaseForm({ kind, onDone }) {
  const { t } = useI18n();
  const { data, reload } = useData();
  const isM = kind === 'missing';
  const [f, setF] = useState({ full_name: '', age: '', gender: '', place: '', clothing: '', contact_name: '', contact_phone: '', wristband_id: '', help_centre_id: '', photo_consent: false, consent_by: '' });
  const [photo, setPhoto] = useState(null), [lat, setLat] = useState(null), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const locate = () => navigator.geolocation?.getCurrentPosition((p) => setLat({ lat: p.coords.latitude, lon: p.coords.longitude }), () => setMsg('Location unavailable'));
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setMsg('');
    if (!f.help_centre_id) { setBusy(false); return setMsg('Select a help centre.'); }
    if (photo && !f.photo_consent) { setBusy(false); return setMsg('Photo requires consent.'); }
    const row = {
      full_name: f.full_name || null, age: f.age === '' ? null : +f.age, gender: f.gender || null, clothing: f.clothing || null,
      wristband_id: f.wristband_id || null, help_centre_id: f.help_centre_id, photo_consent: !!(photo && f.photo_consent), consent_by: photo ? f.consent_by : null,
      ...(isM
        ? { last_seen_text: f.place, last_seen_lat: lat?.lat ?? null, last_seen_lon: lat?.lon ?? null, guardian_name: f.contact_name, guardian_phone: f.contact_phone }
        : { found_text: f.place, found_lat: lat?.lat ?? null, found_lon: lat?.lon ?? null, finder_name: f.contact_name, finder_phone: f.contact_phone }),
    };
    if (isM && !row.full_name) { setBusy(false); return setMsg('Name is required.'); }
    const queue = () => { enqueue({ kind, row, photo }); setMsg('Saved offline. It will sync when connection returns.'); onDone(true); };
    try {
      if (!navigator.onLine) queue();
      else { await saveCase(kind, row, photo); reload(); onDone(); }
    } catch (err) { if (isNetworkError(err)) queue(); else setMsg(err.message); }
    setBusy(false);
  };
  return (
    <form className="card form" onSubmit={submit}>
      <h3>{t('register')} – {isM ? t('missingTab') : t('foundTab')}</h3>
      <div className="grid-f">
        <label>{t('name')}{isM && ' *'}<input value={f.full_name} onChange={set('full_name')} required={isM} /></label>
        <label>{t('age')}<input type="number" min="0" max="120" value={f.age} onChange={set('age')} /></label>
        <label>{t('gender')}<select value={f.gender} onChange={set('gender')}><option value="" /><option value="male">{t('male')}</option><option value="female">{t('female')}</option><option value="other">{t('other')}</option></select></label>
        <label>{isM ? t('lastSeen') : t('foundAt')}<input value={f.place} onChange={set('place')} /><button type="button" onClick={locate}>📍 GPS{lat ? ' ✓' : ''}</button></label>
        <label>{t('clothing')}<input value={f.clothing} onChange={set('clothing')} /></label>
        <label>{isM ? t('guardianName') : t('finderName')}<input value={f.contact_name} onChange={set('contact_name')} /></label>
        <label>{isM ? t('guardianPhone') : t('finderPhone')}<input type="tel" value={f.contact_phone} onChange={set('contact_phone')} /></label>
        <label>{t('wristband')}<input value={f.wristband_id} onChange={(e) => setF({ ...f, wristband_id: e.target.value.toUpperCase() })} pattern="GS-[A-Z0-9]{4,12}" placeholder="GS-XXXXXXXX" />
          <button type="button" onClick={() => setF({ ...f, wristband_id: newWristbandCode() })}>{t('generate')}</button></label>
        <label>{t('helpCentre')}<select value={f.help_centre_id} onChange={set('help_centre_id')} required>
          <option value="" />{data.help_centres.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select></label>
      </div>
      <fieldset><legend>{t('photo')}</legend>
        <input type="file" accept="image/*" capture="environment" onChange={async (e) => setPhoto(e.target.files[0] ? await resize(e.target.files[0]) : null)} />
        {photo && <img src={photo} className="thumb" alt="" />}
        <label className="inline"><input type="checkbox" checked={f.photo_consent} onChange={set('photo_consent')} /> {t('consent')}</label>
        {photo && <label>{t('consentBy')}<input value={f.consent_by} onChange={set('consent_by')} required /></label>}
      </fieldset>
      {msg && <p className="note">{msg}</p>}
      <div className="row"><button className="primary" disabled={busy}>{t('save')}</button><button type="button" onClick={() => onDone()}>{t('cancel')}</button></div>
    </form>
  );
}

function Detail({ kind, id, onClose }) {
  const { t } = useI18n();
  const { data, reload } = useData();
  const isM = kind === 'missing';
  const rec = (isM ? data.missing_persons : data.found_persons).find((x) => x.id === id);
  const [photoUrl, setPhotoUrl] = useState(null), [qr, setQr] = useState(''), [matches, setMatches] = useState(null), [msg, setMsg] = useState('');
  const [notes, setNotes] = useState(''), [checked, setChecked] = useState(false);
  useEffect(() => {
    setPhotoUrl(null);
    if (rec?.has_photo) api.photo(id).then(setPhotoUrl).catch(() => {});
    if (rec?.wristband_id) QRCode.toDataURL(rec.wristband_id, { width: 160, margin: 1 }).then(setQr); else setQr('');
  }, [rec?.has_photo, rec?.wristband_id]);
  if (!rec) return null;
  const table = isM ? 'missing_persons' : 'found_persons';
  const reload2 = () => reload();
  const setStatus = async (s) => { const { error } = await safe(api.patch(`/data/${table}/${id}`, { status: s })); setMsg(error?.message || ''); reload2(); };
  const find = async () => { const { data: d, error } = await safe(api.get(`/matches/${kind}/${id}`)); setMsg(error?.message || ''); setMatches(d || []); };
  const propose = async (m) => {
    const [mid, fid] = isM ? [id, m.other_id] : [m.other_id, id];
    const { error } = await safe(api.post('/reunify/propose', { missing_id: mid, found_id: fid, basis: `score ${m.score}: ${m.reasons.join(', ')}` }));
    setMsg(error?.message || 'Sent for human verification.'); reload2();
  };
  const records = data.reunification_records.filter((r) => (isM ? r.missing_id : r.found_id) === id);
  const confirm = async (r) => { const { error } = await safe(api.post(`/reunify/${r.id}/confirm`, { guardian_checked: checked, notes })); setMsg(error?.message || 'Reunification confirmed.'); reload2(); };
  const reject = async (r) => { const { error } = await safe(api.post(`/reunify/${r.id}/reject`, { notes })); setMsg(error?.message || 'Match rejected.'); reload2(); };
  const hc = data.help_centres.find((h) => h.id === rec.help_centre_id);
  return (
    <div className="card detail">
      <div className="row"><h3>{rec.case_ref} {rec.is_demo && <span className="tag demo">DEMO</span>}</h3><button onClick={onClose}>✕</button></div>
      <span className="chip st">{stLabel(t, rec.status)}</span> <small className="muted">{t('restricted')}</small>
      <div className="kv">
        <span>{t('name')}</span><b>{rec.full_name || '—'}</b><span>{t('age')}</span><b>{rec.age ?? '—'}</b><span>{t('gender')}</span><b>{rec.gender || '—'}</b>
        <span>{isM ? t('lastSeen') : t('foundAt')}</span><b>{(isM ? rec.last_seen_text : rec.found_text) || '—'}</b><span>{t('clothing')}</span><b>{rec.clothing || '—'}</b>
        <span>{isM ? t('guardianName') : t('finderName')}</span><b>{(isM ? rec.guardian_name : rec.finder_name) || '—'}</b>
        <span>{isM ? t('guardianPhone') : t('finderPhone')}</span><b>{(isM ? rec.guardian_phone : rec.finder_phone) || '—'}</b>
        <span>{t('helpCentre')}</span><b>{hc?.name || '—'}</b><span>{t('wristband')}</span><b>{rec.wristband_id || '—'}</b>
      </div>
      <div className="row">{photoUrl && <img className="thumb big" src={photoUrl} alt="case" />}{qr && <img src={qr} alt="QR" />}</div>
      <div className="row wrap">{MANUAL.map((s) => <button key={s} disabled={rec.status === s || ['reunited'].includes(rec.status)} onClick={() => setStatus(s)}>{stLabel(t, s)}</button>)}</div>
      {!['reunited', 'closed'].includes(rec.status) && <button onClick={find}>{t('findMatches')}</button>}
      {matches && <div><h4>{t('matches')}</h4>{matches.length === 0 && <p className="muted">—</p>}
        {matches.map((m) => (<div key={m.other_id} className="alert"><b>{m.other_ref}</b> · score {m.score} · {m.reasons.join(', ') || '—'} · age {m.other_age ?? '?'} · {m.other_centre || ''} · {m.other_status}
          <button onClick={() => propose(m)}>{t('propose')}</button></div>))}</div>}
      {records.length > 0 && <div><h4>{t('verification_pending')}</h4><p className="note">{t('verifyNote')}</p>
        {records.map((r) => (<div key={r.id} className="alert"><b>{r.status}</b> · {r.match_basis}
          {r.status === 'pending' && (<>
            <label className="inline"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> {t('guardianChecked')}</label>
            <input placeholder="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            <div className="row"><button className="primary" disabled={!checked} onClick={() => confirm(r)}>{t('confirmReunion')}</button><button onClick={() => reject(r)}>{t('rejectMatch')}</button></div></>)}
        </div>))}</div>}
      {msg && <p className="note">{msg}</p>}
    </div>
  );
}

function Wristbands({ onOpen }) {
  const { t } = useI18n();
  const { data } = useData();
  const [list, setList] = useState([]), [n, setN] = useState(6), [centre, setCentre] = useState(''), [code, setCode] = useState(''), [msg, setMsg] = useState('');
  const load = () => safe(api.get('/data/wristbands')).then(({ data: d }) => setList(d || []));
  useEffect(() => { load(); }, []);
  const issue = async () => {
    const rows = Array.from({ length: n }, () => ({ code: newWristbandCode(), help_centre_id: centre || null }));
    const { error } = await safe(api.post('/data/wristbands', rows)); setMsg(error?.message || `${n} wristbands issued.`); load();
  };
  const print = async (items) => {
    const imgs = await Promise.all(items.map(async (w) => ({ c: w.code, u: await QRCode.toDataURL(w.code, { width: 180, margin: 1 }) })));
    const w = window.open('', '_blank');
    w.document.write(`<html><body style="font-family:sans-serif;display:flex;flex-wrap:wrap;gap:12px">${imgs.map((i) => `<div style="border:1px dashed #666;padding:6px;text-align:center"><img src="${i.u}"><br><b>${i.c}</b><br><small>GODAVARI SURAKSHA</small></div>`).join('')}</body></html>`);
    w.document.close(); w.print();
  };
  const lookup = (c) => {
    const code = c.trim().toUpperCase();
    const m = data.missing_persons.find((x) => x.wristband_id === code), f = data.found_persons.find((x) => x.wristband_id === code);
    if (m) onOpen('missing', m.id); else if (f) onOpen('found', f.id); else setMsg('No case linked to ' + code);
  };
  const nfc = async () => {
    try {
      const r = new window.NDEFReader(); await r.scan();
      r.onreading = (e) => { const rec = e.message.records[0]; lookup(new TextDecoder().decode(rec.data)); };
      setMsg('Hold tag near device…');
    } catch (e) { setMsg('NFC unavailable: ' + e.message); }
  };
  return (
    <div className="card">
      <div className="row wrap">
        <input placeholder="GS-XXXXXXXX" value={code} onChange={(e) => setCode(e.target.value)} /><button onClick={() => lookup(code)}>{t('lookup')}</button>
        {'NDEFReader' in window && <button onClick={nfc}>{t('nfc')}</button>}
      </div>
      <div className="row wrap">
        <input type="number" min="1" max="30" value={n} onChange={(e) => setN(+e.target.value)} style={{ width: 70 }} />
        <select value={centre} onChange={(e) => setCentre(e.target.value)}><option value="">{t('helpCentre')}</option>{data.help_centres.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select>
        <button className="primary" onClick={issue}>Issue wristbands</button><button onClick={() => print(list.filter((w) => w.status === 'issued').slice(0, 30))}>Print unused QR sheet</button>
      </div>
      {msg && <p className="note">{msg}</p>}
      <small className="muted">QR payload contains only the random wristband ID — no personal data.</small>
      <table><thead><tr><th>Code</th><th>Status</th><th>Linked</th><th>Issued</th></tr></thead><tbody>
        {list.map((w) => <tr key={w.id}><td>{w.code}{w.is_demo && ' (DEMO)'}</td><td>{w.status}</td><td>{w.linked_kind || ''}</td><td>{new Date(w.issued_at).toLocaleString()}</td></tr>)}</tbody></table>
    </div>
  );
}

export default function Missing() {
  const { t } = useI18n();
  const { data } = useData();
  const [tab, setTab] = useState('missing'), [q, setQ] = useState(''), [st, setSt] = useState(''), [form, setForm] = useState(null), [detail, setDetail] = useState(null);
  const [queue, setQ2] = useState(getQueue().length), [msg, setMsg] = useState('');
  const list = useMemo(() => (tab === 'missing' ? data.missing_persons : data.found_persons)
    .filter((x) => (!st || x.status === st) && (!q || [x.full_name, x.case_ref, x.wristband_id].some((v) => v?.toLowerCase().includes(q.toLowerCase())))), [tab, data, q, st]);
  const doSync = async () => { const r = await syncQueue(); setQ2(getQueue().length); setMsg(`Synced ${r.synced}, failed ${r.failed}`); };
  useEffect(() => { const h = () => queue && doSync(); window.addEventListener('online', h); return () => window.removeEventListener('online', h); }, [queue]);
  return (
    <div className="page">
      <div className="row wrap">
        {['missing', 'found', 'wristbands'].map((k) => <button key={k} className={tab === k ? 'primary' : ''} onClick={() => { setTab(k); setDetail(null); setForm(null); }}>{t(k === 'wristbands' ? 'wristbands' : k + 'Tab')}</button>)}
        {tab !== 'wristbands' && <button className="primary" onClick={() => { setForm(tab); setDetail(null); }}>+ {t('register')}</button>}
        {queue > 0 && <button onClick={doSync}>{t('offlineQueue')}: {queue} · {t('sync')}</button>}
        {!navigator.onLine && <span className="tag warn">OFFLINE</span>}
      </div>
      {msg && <p className="note">{msg}</p>}
      {form && <CaseForm kind={form} onDone={(offline) => { setForm(null); setQ2(getQueue().length); }} />}
      {tab === 'wristbands' ? <Wristbands onOpen={(k, id) => { setTab(k); setDetail({ kind: k, id }); }} /> : (
        <div className="grid2 even">
          <div className="card">
            <div className="row"><input placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
              <select value={st} onChange={(e) => setSt(e.target.value)}><option value="">{t('status')}</option>{STATUS.map((s) => <option key={s} value={s}>{stLabel(t, s)}</option>)}</select></div>
            <table><thead><tr><th>Case</th><th>{t('name')}</th><th>{t('age')}</th><th>{t('status')}</th></tr></thead><tbody>
              {list.map((x) => <tr key={x.id} onClick={() => { setDetail({ kind: tab, id: x.id }); setForm(null); }} className={detail?.id === x.id ? 'sel' : ''}>
                <td>{x.case_ref}{x.is_demo && ' ·DEMO'}</td><td>{x.full_name || '—'}</td><td>{x.age ?? ''}</td><td>{stLabel(t, x.status)}</td></tr>)}</tbody></table>
          </div>
          {detail && <Detail kind={detail.kind} id={detail.id} onClose={() => setDetail(null)} />}
        </div>)}
      {tab === 'wristbands' && detail && <Detail kind={detail.kind} id={detail.id} onClose={() => setDetail(null)} />}
    </div>
  );
}
