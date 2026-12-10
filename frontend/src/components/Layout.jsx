import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/Auth.jsx';
import { useData } from '../context/Data.jsx';
import { useI18n } from '../context/I18n.jsx';

export default function Layout() {
  const { signOut, user } = useAuth();
  const { demoMode } = useData();
  const { t, toggle } = useI18n();
  const nav = [['/', 'dashboard'], ['/dispatch', 'dispatch', 'admin', 'police', 'medical'], ['/missing', 'missing'], ['/analytics', 'analytics', 'admin', 'police', 'medical'], ['/admin', 'admin', 'admin']]
    .filter(([, , ...roles]) => !roles.length || roles.includes(user.role));
  return (
    <div className="app">
      <aside>
        <h1>{t('app')}</h1>
        <nav>{nav.map(([to, k]) => <NavLink key={to} to={to} end={to === '/'}>{t(k)}</NavLink>)}</nav>
        <div className="side-foot">
          <div className="who"><b>{demoMode ? 'DEMO DATA' : 'REAL DATA'}</b><br /><small>set in .env</small><br /><small>{user.name} · {user.role}</small></div>
          <button onClick={toggle}>{t('language')}</button>
          <button onClick={signOut}>{t('signOut')}</button>
        </div>
      </aside>
      <main>
        {demoMode && <div className="demo-banner">{t('demoBanner')}</div>}
        <Outlet />
      </main>
    </div>
  );
}
