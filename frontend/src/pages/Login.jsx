import { useState } from 'react';
import { useAuth } from '../context/Auth.jsx';
import { useI18n } from '../context/I18n.jsx';
export default function Login({ config }) {
  const { signIn } = useAuth();
  const { t, toggle } = useI18n();
  const [u, setU] = useState(''), [pw, setPw] = useState(''), [msg, setMsg] = useState('');
  const submit = async (e) => { e.preventDefault(); setMsg((await signIn(u, pw)) || ''); };
  const samples = config.sample_logins || [];
  return (
    <div className="center">
      <form className="card login" onSubmit={submit}>
        <h2>{t('app')}</h2>
        <small>Public safety · Godavari Pushkaralu</small>
        <input placeholder="Username" value={u} onChange={(e) => setU(e.target.value)} autoFocus required autoCapitalize="none" />
        <input type="password" placeholder={t('password')} value={pw} onChange={(e) => setPw(e.target.value)} required />
        <button className="primary">{t('login')}</button>
        {msg && <p className="err">{msg}</p>}
        {samples.length > 0 && <div className="note"><small>Sample logins (click to fill):</small><div className="row wrap">
          {samples.map((s) => <button type="button" key={s.username} onClick={() => { setU(s.username); setPw(s.password); }}>{s.role}</button>)}</div></div>}
        <a href="#" onClick={(e) => { e.preventDefault(); toggle(); }}>{t('language')}</a>
      </form>
    </div>
  );
}
