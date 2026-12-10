import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/Auth.jsx';
import { useI18n } from '../context/I18n.jsx';

export default function Login({ config }) {
  const { signIn, signUp } = useAuth();
  const { t, toggle } = useI18n();
  const nav = useNavigate();
  const userInputRef = useRef(null);
  const [reg, setReg] = useState(false);
  const [u, setU] = useState('');
  const [pw, setPw] = useState('');
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setMsg((await (reg ? signUp(u, pw, name) : signIn(u, pw))) || '');
  };

  const jumpToSignIn = (e) => {
    e?.preventDefault();
    document.getElementById('signin-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => userInputRef.current?.focus(), 250);
  };

  const samples = config.sample_logins || [];

  return (
    <div className="ap-home">
      <a className="skip-link" href="#signin-panel">Skip to sign in</a>
      <div className="ap-wrap">
        <header className="ap-header">
          <div className="ap-brand">
            <img src="/ap-emblem.png" alt="Andhra Pradesh emblem" className="ap-header-emblem" />
            <div className="ap-brand-text">
              <span className="ap-brand-title">{t('app')}</span>
              <span className="ap-brand-te">ఆంధ్రప్రదేశ్ ప్రభుత్వం</span>
            </div>
          </div>
          <nav className="ap-nav" aria-label="Home navigation">
            <a href="#services">Services</a>
            <a href="#signin-panel">Departments</a>
            <a href="/elder" onClick={(e) => { e.preventDefault(); nav('/elder'); }}>Elder Voice</a>
            <a href="#signin-panel" onClick={jumpToSignIn}>Sign in</a>
            <button type="button" className="ap-lang-btn" onClick={toggle}>{t('language')}</button>
          </nav>
        </header>

        <main id="main-content">
          <section className="ap-hero">
            <div className="ap-hero-copy">
              <span className="ap-pill">సత్యमेव जयते · GODAVARI PUSHKARALU</span>
              <h1 className="ap-h1">
                Pilgrim safety, <span>calmly coordinated.</span>
              </h1>
              <p className="ap-lead">
                Live ghat crowd density, ambulance dispatch, missing-person reunification and spoken Telugu voice help across Rajahmundry ghats.
              </p>
              <div className="ap-cta-row">
                <a href="#signin-panel" onClick={jumpToSignIn} className="ap-btn-primary">
                  Sign in to portal
                </a>
                <button type="button" className="ap-btn-outline" onClick={() => nav('/elder')}>
                  Open Elder Voice Help
                </button>
              </div>
            </div>

            <div className="ap-hero-visual">
              <img
                src="/ap-emblem.png"
                alt="Andhra Pradesh state emblem"
                className="ap-hero-emblem"
              />
            </div>
          </section>

          <section id="services" className="ap-cards">
            <article className="ap-card">
              <span className="ap-card-bar" aria-hidden="true" />
              <h3>Live Ghat Crowd Map</h3>
              <p>Monitor crowd density per square metre, parking slot counts, and access routes across monitored ghats.</p>
            </article>
            <article className="ap-card">
              <span className="ap-card-bar" aria-hidden="true" />
              <h3>Medical &amp; Ambulance Dispatch</h3>
              <p>Route road ambulances, bike responders, and stretcher relays directly to the nearest hospital.</p>
            </article>
            <article className="ap-card">
              <span className="ap-card-bar" aria-hidden="true" />
              <h3>Elder Voice &amp; Reunification</h3>
              <p>Provide spoken answers in Telugu, Hindi, or English alongside verified missing-person matching.</p>
            </article>
          </section>

          <section id="signin-panel" className="ap-signin-section">
            <form className="card login ap-signin-card" onSubmit={submit}>
              <div className="login-head">
                <img src="/ap-emblem.png" alt="Government of Andhra Pradesh" className="login-emblem" />
                <div>
                  <h2>{reg ? t('signUp') : t('login')}</h2>
                  <small>Departmental &amp; Citizen Portal · Godavari Pushkaralu</small>
                </div>
              </div>

              {reg && (
                <label>
                  {t('fullName')}
                  <input placeholder={t('fullName')} value={name} onChange={(e) => setName(e.target.value)} />
                </label>
              )}
              <label>
                Username
                <input
                  ref={userInputRef}
                  placeholder="Enter username"
                  value={u}
                  onChange={(e) => setU(e.target.value)}
                  required
                  autoCapitalize="none"
                />
              </label>
              <label>
                {t('password')}
                <input
                  type="password"
                  placeholder={t('password')}
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                  minLength={reg ? 6 : undefined}
                  required
                />
              </label>

              <button className="primary ap-submit-btn">{reg ? t('signUp') : t('login')}</button>
              {msg && <p className="err">{msg}</p>}

              {!reg && samples.length > 0 && (
                <div className="note">
                  <small>Quick role sign-in (click to fill):</small>
                  <div className="row wrap" style={{ marginTop: 6 }}>
                    {samples.map((s) => (
                      <button
                        type="button"
                        key={s.username}
                        onClick={() => { setU(s.username); setPw(s.password); }}
                      >
                        {s.role}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
                <a href="#" onClick={(e) => { e.preventDefault(); setReg(!reg); setMsg(''); }}>
                  {reg ? 'Back to Sign in' : 'New user? Create basic account'}
                </a>
                <a href="#" onClick={(e) => { e.preventDefault(); toggle(); }}>{t('language')}</a>
              </div>
            </form>
          </section>
        </main>
      </div>
    </div>
  );
}
