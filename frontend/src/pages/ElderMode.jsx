import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  ArrowLeft01Icon,
  Building03Icon,
  Call02Icon,
  Car01Icon,
  Hospital01Icon,
  Location01Icon,
  Mic01Icon,
  StopCircleIcon,
  VolumeHighIcon,
  WheelchairIcon,
} from '@hugeicons/core-free-icons';
import { api } from '../lib/api.js';
import { getSavedLocation, saveLocation } from '../lib/location.js';
import GooeyNav from '../components/GooeyNav.jsx';
import SlingButton from '../components/SlingButton.jsx';

const LANG_OPTIONS = [
  { code: 'auto', label: 'Auto' },
  { code: 'te-IN', label: 'తెలుగు' },
  { code: 'hi-IN', label: 'हिन्दी' },
  { code: 'en-IN', label: 'English' },
];

const QUICK_PROMPTS = [
  {
    label: 'Medical & Doctor',
    hint: 'Nearest medical camp or hospital',
    icon: Hospital01Icon,
    q: 'Where is the nearest medical camp or hospital?',
  },
  {
    label: 'Parking Slots',
    hint: 'Free vehicle spaces & lot directions',
    icon: Car01Icon,
    q: 'Where are the parking lots and how many parking slots are free?',
  },
  {
    label: 'Main Admin Block',
    hint: 'Control room & helpdesk location',
    icon: Building03Icon,
    q: 'Where is the Main Admin Block and control room?',
  },
  {
    label: 'Elder Rest & Wheelchair',
    hint: 'Senior seating, shade & wheelchairs',
    icon: WheelchairIcon,
    q: 'Where is the senior citizens rest area and wheelchair help?',
  },
  {
    label: 'All Nearby Services',
    hint: 'Distances from your device to hospital, parking & ghats',
    icon: Location01Icon,
    q: 'How far are every nearby hospital, medical camp, parking lot, ghat, and help centre from my location?',
  },
];

export default function ElderMode({ onExit }) {
  const nav = useNavigate();
  const [speakerOn, setSpeakerOn] = useState(false);
  const [recording, setRecording] = useState(false);
  const [loading, setLoading] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [lang, setLang] = useState('auto');
  const [textQ, setTextQ] = useState('');
  const [result, setResult] = useState(null);
  const [err, setErr] = useState('');
  const [status, setStatus] = useState(null);
  const [loc, setLoc] = useState(() => getSavedLocation());
  const [locating, setLocating] = useState(false);

  const recRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);
  const audioRef = useRef(null);

  const refreshLocation = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const next = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy || 30 };
        setLoc(next);
        saveLocation(next);
        setLocating(false);
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
    );
  };

  useEffect(() => {
    api.get('/elder/status').then(setStatus).catch(() => {});
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (p) => {
          const next = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy || 30 };
          setLoc(next);
          saveLocation(next);
        },
        () => {},
        { enableHighAccuracy: false, timeout: 4000 }
      );
    }
    return () => {
      stopPlayback();
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stopPlayback = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  };

  const speakResponse = (answerText, replyLang, audioBase64) => {
    stopPlayback();
    if (!answerText) return;
    if (audioBase64) {
      const a = new Audio(audioBase64);
      audioRef.current = a;
      setSpeaking(true);
      a.onended = () => setSpeaking(false);
      a.onerror = () => setSpeaking(false);
      a.play().catch(() => setSpeaking(false));
      return;
    }
    if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(answerText);
      u.lang = replyLang || 'te-IN';
      u.rate = 0.92;
      setSpeaking(true);
      u.onend = () => setSpeaking(false);
      u.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(u);
    }
  };

  const sendQuery = async ({ blob, text }) => {
    setErr('');
    setLoading(true);
    stopPlayback();
    try {
      const fd = new FormData();
      if (blob) fd.append('audio', blob, 'voice.webm');
      if (text) fd.append('text', text);
      fd.append('lang', lang);
      fd.append('speak', String(speakerOn));
      if (loc) {
        fd.append('lat', String(loc.lat));
        fd.append('lon', String(loc.lon));
      }
      const res = await api.postForm('/elder/ask', fd);
      setResult(res);
      if (speakerOn) speakResponse(res.answer_native, res.lang, res.audio_base64);
    } catch (e) {
      setErr(e.message || 'Could not process your request.');
    } finally {
      setLoading(false);
    }
  };

  const startRecording = async () => {
    setErr('');
    stopPlayback();
    if (!navigator.mediaDevices?.getUserMedia) {
      setErr('Microphone is not supported in this browser. Please type your question below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')
          ? 'audio/ogg;codecs=opus'
          : '';
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        if (blob.size > 0) sendQuery({ blob });
      };
      recRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      setErr('Microphone permission denied. Allow microphone access or type your question below.');
    }
  };

  const stopRecording = () => {
    if (recRef.current && recRef.current.state !== 'inactive') recRef.current.stop();
    setRecording(false);
  };

  const toggleSpeaker = () => {
    if (!speakerOn) {
      setSpeakerOn(true);
    } else {
      if (recording) stopRecording();
      stopPlayback();
      setSpeakerOn(false);
    }
  };

  const handleExit = () => {
    if (recording) stopRecording();
    stopPlayback();
    if (onExit) onExit();
    else nav('/');
  };

  const langIdx = Math.max(0, LANG_OPTIONS.findIndex((o) => o.code === lang));

  return (
    <div className="elder-shell">
      <div className="elder-gold-bar" aria-hidden="true" />
      <header className="elder-top">
        <div className="elder-brand">
          <img src="/ap-emblem.png" alt="Andhra Pradesh emblem" className="elder-emblem" />
          <div>
            <h1 className="elder-title">GODAVARI SURAKSHA · ELDER VOICE HELP</h1>
            <div className="elder-sub">Government of Andhra Pradesh · తెలుగు · हिन्दी · English (Map-Free)</div>
          </div>
        </div>
        <div className="elder-actions">
          <span className="elder-emergency">
            <HugeiconsIcon icon={Call02Icon} size={16} strokeWidth={2.2} />
            Emergency · 112
          </span>
          <button type="button" className="elder-exit" onClick={handleExit}>
            <HugeiconsIcon icon={ArrowLeft01Icon} size={16} strokeWidth={2.2} />
            Exit Elder Mode
          </button>
        </div>
      </header>

      <main className="elder-main">
        {/* Hero Voice Console */}
        <section className="elder-card elder-hero-card">
          <span className="ap-pill">సత్యमेव जयते · VOICE ASSISTANT</span>

          <button
            type="button"
            className={'elder-orb-btn ' + (speakerOn ? 'on' : 'off')}
            onClick={toggleSpeaker}
            aria-pressed={speakerOn}
          >
            <span className="elder-orb-ring">
              <HugeiconsIcon icon={VolumeHighIcon} size={34} strokeWidth={2} />
            </span>
            <span className="elder-orb-copy">
              <strong>{speakerOn ? 'Speaker Enabled · Voice Active' : 'Enable Speaker Mode'}</strong>
              <small>{speakerOn ? 'Tap to mute or turn off voice output' : 'Tap once to speak and hear answers aloud'}</small>
            </span>
          </button>

          <p className="elder-hint">
            {speakerOn
              ? 'Speaker is ON. Tap the microphone below and ask in Telugu, Hindi, or English.'
              : 'Choose your language below, enable Speaker Mode, or pick a quick help topic.'}
          </p>

          {speakerOn && (
            <div className="elder-voice-controls">
              <button
                type="button"
                className={'elder-mic-btn ' + (recording ? 'rec' : '')}
                onClick={recording ? stopRecording : startRecording}
                disabled={loading}
              >
                <HugeiconsIcon icon={recording ? StopCircleIcon : Mic01Icon} size={24} strokeWidth={2.2} />
                <span>{loading ? 'Thinking…' : recording ? 'Stop & Send Voice' : 'Tap to Speak'}</span>
              </button>
              {speaking && (
                <button type="button" className="elder-stop-speak" onClick={stopPlayback}>
                  <HugeiconsIcon icon={StopCircleIcon} size={20} strokeWidth={2.2} />
                  <span>Stop Audio</span>
                </button>
              )}
            </div>
          )}

          <div className="elder-lang-row">
            <span className="elder-lang-label">Language / భాష / भाषा</span>
            <GooeyNav
              items={LANG_OPTIONS.map((o) => ({ label: o.label, code: o.code }))}
              activeIndex={langIdx}
              theme="light"
              size="sm"
              frame
              particleCount={10}
              spread={42}
              animationTime={500}
              timeVariance={200}
              gooeyness={0.45}
              wobble={0.4}
              hoverEffect
              onChange={(_, item) => setLang(item.code)}
            />
            <button type="button" className={`elder-loc-pill ${loc ? 'is-on' : ''}`} onClick={refreshLocation}>
              <HugeiconsIcon icon={Location01Icon} size={15} strokeWidth={2.2} />
              <span>
                {locating
                  ? 'Getting GPS…'
                  : loc
                    ? `Device GPS: ${loc.lat.toFixed(4)}, ${loc.lon.toFixed(4)}`
                    : 'Share Device Location'}
              </span>
            </button>
          </div>
        </section>

        {/* Answer Display (Text + Spoken Output only, zero maps/visuals) */}
        {err && <div className="elder-card elder-err" role="alert">{err}</div>}

        {result && (
          <section className="elder-card elder-answer" aria-live="polite">
            <div className="elder-meta">
              <span className="tag ok">Language: {result.lang}</span>
              <span className="tag demo">Brain: {result.llm_backend}</span>
            </div>
            <div className="elder-q">
              <small>Heard</small>
              <div className="elder-heard-bubble">{result.question_native}</div>
            </div>
            <div className="elder-a">
              <small>Spoken Answer</small>
              <div className="elder-a-text">{result.answer_native}</div>
            </div>
            {(result.nearby_segments || []).length > 0 && (
              <div className="elder-nearby-grid">
                {result.nearby_segments.map((grp) => (
                  <div key={grp.segment} className="elder-nearby-card">
                    <b>{grp.segment}</b>
                    {grp.items.map((it) => (
                      <div key={it.id} className="elder-nearby-row">
                        <span>{it.name}</span>
                        <em>{it.dist_label} · ~{it.walk_min} min</em>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
            {result.translation_note && <p className="elder-note">{result.translation_note}</p>}
            {speakerOn && (
              <div className="elder-row">
                <button type="button" className="elder-replay" onClick={() => speakResponse(result.answer_native, result.lang, result.audio_base64)}>
                  <HugeiconsIcon icon={VolumeHighIcon} size={20} strokeWidth={2} />
                  <span>Listen Again</span>
                </button>
              </div>
            )}
          </section>
        )}

        {/* Ask Bar + Quick Help Tiles */}
        <section className="elder-card elder-ask-card">
          <div className="elder-ask-head">
            <h3>Ask by Typing or Pick a Topic</h3>
            <small>Pull or tap the green launcher to send</small>
          </div>
          <form
            className="elder-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (textQ.trim()) sendQuery({ text: textQ });
            }}
          >
            <input
              type="text"
              value={textQ}
              onChange={(e) => setTextQ(e.target.value)}
              placeholder="Type in Telugu, Hindi, or English…"
              disabled={loading}
            />
            <SlingButton
              onSend={() => { if (textQ.trim()) sendQuery({ text: textQ }); }}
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
              disabled={loading || !textQ.trim()}
            />
          </form>

          <div className="elder-topic-grid">
            {QUICK_PROMPTS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="elder-topic-tile"
                disabled={loading}
                onClick={() => { setTextQ(p.q); sendQuery({ text: p.q }); }}
              >
                <span className="elder-topic-icon">
                  <HugeiconsIcon icon={p.icon} size={22} strokeWidth={2} />
                </span>
                <span className="elder-topic-text">
                  <strong>{p.label}</strong>
                  <small>{p.hint}</small>
                </span>
              </button>
            ))}
          </div>

          {status && (
            <div className="elder-status-pills">
              <span className={'elder-status-pill ' + (status.sarvam_configured ? 'ok' : '')}>
                <i /> Sarvam Voice: {status.sarvam_configured ? 'Connected' : 'Standby'}
              </span>
              <span className={'elder-status-pill ' + (status.qwen_configured ? 'ok' : '')}>
                <i /> {status.qwen_model} ({status.qwen_configured ? 'Live' : 'RAG grounded'})
              </span>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
