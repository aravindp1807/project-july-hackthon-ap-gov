import { useEffect, useState } from 'react';
import { api, safe } from '../lib/api.js';

export default function ElderAdmin() {
  const [md, setMd] = useState('');
  const [places, setPlaces] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [samplePlacesCsv, setSamplePlacesCsv] = useState('');
  const [cfg, setCfg] = useState({
    sarvam_api_key: '', qwen_api_url: '', qwen_model: 'Qwen/Qwen3-4B-Instruct-2507',
    qwen_api_key: '', llm_mode: 'auto', translate_style: 'modern-colloquial',
    min_score: 0.14, top_k: 6, tts_enabled: true, tts_speaker: 'ritu',
  });
  const [tip, setTip] = useState({ place_id: '', text: '', status: 'approved' });
  const [testQ, setTestQ] = useState('');
  const [testLang, setTestLang] = useState('te-IN');
  const [testOut, setTestOut] = useState(null);
  const [msg, setMsg] = useState('');

  const load = async () => {
    const { data, error } = await safe(api.get('/elder/admin'));
    if (error) return setMsg(error.message);
    setMd(data.md || '');
    setPlaces(data.places || []);
    setSuggestions(data.suggestions || []);
    setSamplePlacesCsv(data.sample_places_csv || '');
    if (data.config) setCfg((p) => ({ ...p, ...data.config }));
  };

  useEffect(() => { load(); }, []);

  const saveMd = async () => {
    const { error } = await safe(api.put('/elder/admin/md', { md }));
    setMsg(error?.message || 'Markdown knowledge document saved and re-indexed for Qwen.');
  };

  const uploadMd = async (e, mode = 'replace') => {
    const fl = e.target.files?.[0];
    if (!fl) return;
    const fd = new FormData();
    fd.append('file', fl);
    fd.append('mode', mode);
    const { data, error } = await safe(api.postForm('/elder/admin/upload-md', fd));
    if (error) return setMsg(error.message);
    setMd(data.md || '');
    setMsg(`Uploaded ${fl.name} (${mode}) and updated Qwen knowledge document.`);
    e.target.value = '';
  };

  const downloadMd = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    a.download = 'elder_knowledge.md';
    a.click();
  };

  const syncMap = async () => {
    const { data, error } = await safe(api.post('/elder/admin/sync-map', {}));
    if (error) return setMsg(error.message);
    setMd(data.md || '');
    setMsg('Synced live map ghats, parking slots, medical camps, hospitals & help centres into MD.');
  };

  const uploadCsv = async (e, kind) => {
    const fl = e.target.files?.[0];
    if (!fl) return;
    const fd = new FormData();
    fd.append('file', fl);
    fd.append('kind', kind);
    const { data, error } = await safe(api.postForm('/elder/admin/upload-csv', fd));
    if (error) return setMsg(error.message);
    setMsg(`Uploaded ${data.count} ${kind} row(s) from ${fl.name} and synced into MD.`);
    await load();
    e.target.value = '';
  };

  const downloadSampleCsv = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([samplePlacesCsv], { type: 'text/csv' }));
    a.download = 'pushkaram_places_example.csv';
    a.click();
  };

  const addTip = async (e) => {
    e.preventDefault();
    if (!tip.text.trim()) return;
    const { error } = await safe(api.post('/elder/admin/suggestion', tip));
    if (error) return setMsg(error.message);
    setTip({ place_id: '', text: '', status: 'approved' });
    setMsg('Tip added and synced into MD.');
    load();
  };

  const setTipStatus = async (idx, status) => {
    const { error } = await safe(api.patch('/elder/admin/suggestion/' + idx, { status }));
    if (error) return setMsg(error.message);
    setMsg(`Suggestion #${idx + 1} marked ${status} and MD synced.`);
    load();
  };

  const delTip = async (idx) => {
    const { error } = await safe(api.del('/elder/admin/suggestion/' + idx));
    if (error) return setMsg(error.message);
    load();
  };

  const saveCfg = async (e) => {
    e.preventDefault();
    const { data, error } = await safe(api.put('/elder/admin/config', cfg));
    if (error) return setMsg(error.message);
    if (data?.config) setCfg((p) => ({ ...p, ...data.config }));
    setMsg('Sarvam & Qwen model settings saved.');
  };

  const runTest = async (e) => {
    e.preventDefault();
    if (!testQ.trim()) return;
    const fd = new FormData();
    fd.append('text', testQ);
    fd.append('lang', testLang);
    fd.append('speak', 'false');
    const { data, error } = await safe(api.postForm('/elder/ask', fd));
    if (error) return setMsg(error.message);
    setTestOut(data);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {msg && <p className="note">{msg}</p>}

      {/* 1. Master MD Knowledge File */}
      <div className="card">
        <div className="row wrap" style={{ justifyContent: 'space-between' }}>
          <div>
            <h3>Knowledge Document (.md) — Communicates with Qwen</h3>
            <small className="muted">Edit directly below, upload an .md/.txt file, or sync live map & CSV locations into the document.</small>
          </div>
          <div className="row wrap">
            <button type="button" onClick={syncMap}>🔄 Sync Map & Parking Slots into MD</button>
            <button type="button" onClick={downloadMd}>⬇ Download .md</button>
            <button type="button" className="primary" onClick={saveMd}>Save .md Document</button>
          </div>
        </div>
        <div className="row wrap" style={{ margin: '8px 0' }}>
          <label className="inline">Upload .md (Replace): <input type="file" accept=".md,.txt" onChange={(e) => uploadMd(e, 'replace')} /></label>
          <label className="inline">Append .md: <input type="file" accept=".md,.txt" onChange={(e) => uploadMd(e, 'append')} /></label>
        </div>
        <textarea
          value={md}
          onChange={(e) => setMd(e.target.value)}
          rows={16}
          style={{ width: '100%', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12, padding: 10, borderRadius: 6, border: '1px solid #c5ced6' }}
        />
      </div>

      {/* 2. CSV Upload (Places + Parking + Medical + Admin Block) & Suggestions */}
      <div className="grid2 even">
        <div className="card">
          <h3>Places & Locations CSV ({places.length} rows)</h3>
          <p className="muted">Upload a CSV with parking lots, parking slots, medical camps, hospitals, admin block, help centres, and ghats.</p>
          <div className="row wrap" style={{ marginBottom: 8 }}>
            <input type="file" accept=".csv" onChange={(e) => uploadCsv(e, 'places')} />
            <button type="button" onClick={downloadSampleCsv}>⬇ Example Places CSV</button>
          </div>
          <div className="tablewrap" style={{ maxHeight: 240 }}>
            <table>
              <thead><tr><th>ID</th><th>Category</th><th>Name</th><th>Address / Notes</th></tr></thead>
              <tbody>
                {places.map((p, idx) => (
                  <tr key={p.id + idx}>
                    <td><b>{p.id}</b></td><td>{p.category}</td><td>{p.name}</td>
                    <td><small>{p.address}{p.notes ? ` · ${p.notes}` : ''}</small></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h3>Community Tips / Suggestions ({suggestions.length})</h3>
          <div className="row wrap" style={{ marginBottom: 8 }}>
            <label className="inline">Upload Suggestions CSV: <input type="file" accept=".csv" onChange={(e) => uploadCsv(e, 'suggestions')} /></label>
          </div>
          <form className="row wrap" onSubmit={addTip} style={{ marginBottom: 8 }}>
            <input placeholder="Place ID (optional, e.g. P001)" value={tip.place_id} onChange={(e) => setTip({ ...tip, place_id: e.target.value })} style={{ width: 160 }} />
            <input placeholder="Tip or update for elders…" value={tip.text} onChange={(e) => setTip({ ...tip, text: e.target.value })} style={{ flex: 1 }} required />
            <button className="primary">Add & Sync</button>
          </form>
          <div className="tablewrap" style={{ maxHeight: 200 }}>
            <table>
              <thead><tr><th>Place</th><th>Tip</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {suggestions.map((s, idx) => (
                  <tr key={idx}>
                    <td>{s.place_id || 'General'}</td>
                    <td>{s.text}</td>
                    <td><span className={'tag ' + (s.status === 'approved' ? 'ok' : s.status === 'rejected' ? 'warn' : 'demo')}>{s.status}</span></td>
                    <td className="row wrap">
                      {s.status !== 'approved' && <button type="button" onClick={() => setTipStatus(idx, 'approved')}>Approve</button>}
                      {s.status !== 'rejected' && <button type="button" onClick={() => setTipStatus(idx, 'rejected')}>Reject</button>}
                      <button type="button" onClick={() => delTip(idx)}>✕</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* 3. Sarvam + Qwen 4B / 7B Configuration & Brain Test */}
      <div className="grid2 even">
        <form className="card form" onSubmit={saveCfg}>
          <h3>Sarvam & Qwen Model Setup (from .ipynb)</h3>
          <label>Sarvam API Key (STT saaras:v4 · Translate · TTS bulbul:v2)
            <input type="password" value={cfg.sarvam_api_key} onChange={(e) => setCfg({ ...cfg, sarvam_api_key: e.target.value })} placeholder="Paste SARVAM_API_KEY" />
          </label>
          <label>Qwen API URL (Ollama / vLLM / Colab ngrok endpoint)
            <input value={cfg.qwen_api_url} onChange={(e) => setCfg({ ...cfg, qwen_api_url: e.target.value })} placeholder="http://host.docker.internal:11434/v1/chat/completions" />
          </label>
          <div className="row wrap">
            <label style={{ flex: 1 }}>Qwen Model (4B or 7B)
              <input list="qwen-presets" value={cfg.qwen_model} onChange={(e) => setCfg({ ...cfg, qwen_model: e.target.value })} />
              <datalist id="qwen-presets">
                <option value="Qwen/Qwen3-4B-Instruct-2507" />
                <option value="Qwen/Qwen2.5-7B-Instruct" />
                <option value="qwen3:4b" />
                <option value="qwen2.5:7b" />
              </datalist>
            </label>
            <label>LLM Mode
              <select value={cfg.llm_mode} onChange={(e) => setCfg({ ...cfg, llm_mode: e.target.value })}>
                <option value="auto">Auto (Qwen API → RAG fallback)</option>
                <option value="local_hf">Local HuggingFace GPU</option>
                <option value="rag_only">RAG Grounded Only</option>
              </select>
            </label>
          </div>
          <div className="row wrap">
            <label>Qwen API Key (if required)
              <input type="password" value={cfg.qwen_api_key} onChange={(e) => setCfg({ ...cfg, qwen_api_key: e.target.value })} />
            </label>
            <label>TTS Speaker
              <select value={cfg.tts_speaker} onChange={(e) => setCfg({ ...cfg, tts_speaker: e.target.value })}>
                {['ritu', 'shubh', 'priya', 'neha', 'rahul', 'pooja', 'rohan', 'kavya', 'amit', 'dev'].map((s) => <option key={s}>{s}</option>)}
              </select>
            </label>
            <label className="inline"><input type="checkbox" checked={cfg.tts_enabled} onChange={(e) => setCfg({ ...cfg, tts_enabled: e.target.checked })} /> Enable Sarvam TTS</label>
          </div>
          <button className="primary">Save Brain Config</button>
        </form>

        <div className="card">
          <h3>Test Brain (MD + Qwen + Sarvam)</h3>
          <form className="row wrap" onSubmit={runTest}>
            <input value={testQ} onChange={(e) => setTestQ(e.target.value)} placeholder="Ask about parking slots, medical camp, admin block…" style={{ flex: 1 }} />
            <select value={testLang} onChange={(e) => setTestLang(e.target.value)}>
              <option value="te-IN">Telugu (te-IN)</option>
              <option value="hi-IN">Hindi (hi-IN)</option>
              <option value="en-IN">English (en-IN)</option>
            </select>
            <button className="primary">Test</button>
          </form>
          {testOut && (
            <div className="note" style={{ marginTop: 10 }}>
              <div><b>Backend:</b> {testOut.llm_backend} · <b>Lang:</b> {testOut.lang}</div>
              <div><b>English:</b> {testOut.answer_en}</div>
              <div><b>Output ({testOut.lang}):</b> {testOut.answer_native}</div>
              {testOut.translation_note && <small className="muted">{testOut.translation_note}</small>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
