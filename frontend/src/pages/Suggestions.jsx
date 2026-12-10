import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, safe } from '../lib/api.js';
import { useAuth } from '../context/Auth.jsx';
import SlingButton from '../components/SlingButton.jsx';

export default function Suggestions() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [places, setPlaces] = useState([]);
  const [list, setList] = useState([]);
  const [placeId, setPlaceId] = useState('');
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = async () => {
    const { data, error } = await safe(api.get('/suggestions'));
    if (error) return setErr(error.message);
    setPlaces(data.places || []);
    setList(data.suggestions || []);
  };

  useEffect(() => { load(); }, []);

  const submit = async (e) => {
    e?.preventDefault?.();
    if (!text.trim()) return setErr('Please enter your suggestion before sending.');
    setMsg(''); setErr('');
    const { data, error } = await safe(api.post('/suggestions', { place_id: placeId, text }));
    if (error) return setErr(error.message);
    setText('');
    setPlaceId('');
    setMsg(
      data.status === 'approved'
        ? 'Suggestion saved and synced directly into the Elder Brain knowledge base.'
        : 'Thank you! Suggestion submitted as PENDING. Once Admin approves it in Elder Brain, Qwen will use it in Elder Mode.'
    );
    load();
  };

  return (
    <div className="page">
      <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, background: '#E3F1E8', borderColor: '#C5E0CE', color: '#1C2B24' }}>
        <div>
          <span style={{ display: 'inline-block', width: 36, height: 4, borderRadius: 2, background: '#F2B632', marginBottom: 8 }} />
          <h3 style={{ margin: 0, fontSize: 18, color: '#0A6B3A' }}>🔊 Elder Voice Assistant (Map-Free)</h3>
          <small style={{ color: '#4F6258' }}>
            Test the Sarvam + Qwen voice & speaker interface in Telugu, Hindi, or English with zero maps.
          </small>
        </div>
        <button className="elder-launch-btn" style={{ borderRadius: 999 }} onClick={() => nav('/elder')}>
          🔊 Open Elder Mode
        </button>
      </div>

      <div className="grid2 even">
        <form className="card form" onSubmit={submit}>
          <h3>💡 Suggestion Box (Community Tips for Elder Brain)</h3>
          <p className="muted">
            Share helpful ground updates (e.g., wheelchair help, drinking water, queue timings, parking availability).
            {user?.role !== 'admin' && ' Submissions start as pending until reviewed by Admin.'}
          </p>
          <label>
            Related Place (optional)
            <select value={placeId} onChange={(e) => setPlaceId(e.target.value)}>
              <option value="">General tip (not specific to one place)</option>
              {places.map((p) => (
                <option key={p.id} value={p.id}>
                  [{p.id}] {p.name} ({p.category})
                </option>
              ))}
            </select>
          </label>
          <label>
            Your Suggestion / Tip
            <textarea
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Example: Free drinking water and shade chairs are available right next to Gate 2."
              required
              style={{ padding: 8, borderRadius: 6, border: '1px solid #c5ced6' }}
            />
          </label>
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
            <small className="muted">Tap or pull &amp; release the launcher to submit</small>
            <SlingButton
              onSend={() => submit()}
              padColor="#0A6B3A"
              iconColor="#FFFFFF"
              accentColor="#F2B632"
              wellColor="#E3F1E8"
              bandColor="#0A6B3A"
              size={54}
              strokeWidth={3}
              armAt={48}
              maxPull={140}
              launchSpeed={2600}
              recoil={0.2}
              flight={120}
              particles={14}
              spread={60}
              axis="any"
              tapSends
              disabled={!text.trim()}
            />
          </div>
          {msg && <p className="note">{msg}</p>}
          {err && <p className="err">{err}</p>}
        </form>

        <div className="card">
          <h3>Submitted Suggestions ({list.length})</h3>
          <div className="tablewrap">
            <table>
              <thead><tr><th>Place</th><th>Suggestion</th><th>Date</th><th>Status</th></tr></thead>
              <tbody>
                {list.length === 0 && (
                  <tr><td colSpan={4} className="muted">No suggestions yet.</td></tr>
                )}
                {list.map((s) => (
                  <tr key={s.idx}>
                    <td><b>{s.place_id || 'General'}</b></td>
                    <td>{s.text}</td>
                    <td><small>{s.submitted_at || '—'}</small></td>
                    <td>
                      <span className={'tag ' + (s.status === 'approved' ? 'ok' : s.status === 'rejected' ? 'warn' : 'demo')}>
                        {s.status || 'pending'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
