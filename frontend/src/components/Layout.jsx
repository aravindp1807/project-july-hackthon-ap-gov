import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  AmbulanceIcon,
  Analytics01Icon,
  Home01Icon,
  Logout01Icon,
  MapsLocation01Icon,
  Message01Icon,
  Settings01Icon,
  TranslateIcon,
  UserSearch01Icon,
  VolumeHighIcon,
} from '@hugeicons/core-free-icons';
import { useAuth } from '../context/Auth.jsx';
import { useData } from '../context/Data.jsx';
import { useI18n } from '../context/I18n.jsx';
import GooeyNav from './GooeyNav.jsx';
import Dock from './Dock.jsx';

const glyph = (icon) => <HugeiconsIcon icon={icon} size="1em" strokeWidth={1.8} />;

const ROUTE_ICONS = {
  '/': Home01Icon,
  '/map': MapsLocation01Icon,
  '/elder': VolumeHighIcon,
  '/suggestions': Message01Icon,
  '/dispatch': AmbulanceIcon,
  '/missing': UserSearch01Icon,
  '/analytics': Analytics01Icon,
  '/admin': Settings01Icon,
};

export default function Layout() {
  const { signOut, user } = useAuth();
  const { data, demoMode } = useData();
  const { t, lang, toggle } = useI18n();
  const nav = useNavigate();
  const { pathname } = useLocation();

  const routes = user.role === 'user'
    ? [['/', 'suggestions'], ['/map', 'map'], ['/elder', 'elderMode']]
    : [['/', 'dashboard'], ['/elder', 'elderMode'], ['/suggestions', 'suggestions'], ['/dispatch', 'dispatch', 'admin', 'police', 'medical'], ['/missing', 'missing', 'admin', 'police', 'medical', 'volunteer'], ['/analytics', 'analytics', 'admin', 'police', 'medical'], ['/admin', 'admin', 'admin']]
      .filter(([, , ...roles]) => !roles.length || roles.includes(user.role));

  const activeAlerts = (data.notifications || []).filter((n) => ['crowd_alert', 'incident'].includes(n.type) && !n.acknowledged_at).length;
  const activeMissing = (data.missing_persons || []).filter((m) => !['reunited', 'closed'].includes(m.status)).length;

  const gooeyItems = routes.map(([to, k]) => ({
    label: t(k),
    href: to,
    to,
  }));
  const activeIndex = Math.max(0, routes.findIndex(([to]) => (to === '/' ? pathname === '/' : pathname.startsWith(to))));

  const dockItems = [
    ...routes.map(([to, k]) => {
      const iconDef = to === '/' && user.role === 'user' ? Message01Icon : (ROUTE_ICONS[to] || Home01Icon);
      const badge = to === '/' && user.role !== 'user' ? activeAlerts : to === '/missing' ? activeMissing : undefined;
      return {
        icon: glyph(iconDef),
        label: t(k),
        active: to === '/' ? pathname === '/' : pathname.startsWith(to),
        badge,
        onClick: () => nav(to),
      };
    }),
    { separator: true },
    {
      icon: glyph(TranslateIcon),
      label: t('language'),
      onClick: toggle,
      menu: [
        {
          label: 'Language',
          items: [
            { label: 'English', checked: lang === 'en', onClick: () => lang !== 'en' && toggle() },
            { label: 'తెలుగు (Telugu)', checked: lang === 'te', onClick: () => lang !== 'te' && toggle() },
          ],
        },
        { separator: true },
        { label: t('signOut'), onClick: signOut },
      ],
    },
    {
      icon: glyph(Logout01Icon),
      label: t('signOut'),
      onClick: signOut,
    },
  ];

  return (
    <div className="app">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="topbar">
        <div className="brand" onClick={() => nav('/')} style={{ cursor: 'pointer' }}>
          <img src="/ap-emblem.png" alt="Andhra Pradesh emblem" className="brand-emblem" />
          <div>
            <h1>{t('app')}</h1>
            <div className="brand-sub">ఆంధ్రప్రదేశ్ ప్రభుత్వం</div>
          </div>
        </div>

        <div className="topbar-nav">
          <GooeyNav
            items={gooeyItems}
            activeIndex={activeIndex}
            theme="light"
            size={routes.length > 4 ? 'sm' : 'md'}
            frame
            particleCount={15}
            spread={56}
            animationTime={600}
            timeVariance={300}
            gooeyness={0.5}
            wobble={0.5}
            hoverEffect
            onChange={(_, item) => nav(item.to)}
          />
        </div>

        <div className="topbar-right">
          <div className="who">
            <b>{demoMode ? 'DEMO' : 'REAL'}</b> · <small>{user.name} ({user.role})</small>
          </div>
          <button type="button" onClick={toggle}>{t('language')}</button>
          <button type="button" onClick={signOut}>{t('signOut')}</button>
        </div>
      </header>

      <main id="main-content">
        {demoMode && <div className="demo-banner">{t('demoBanner')}</div>}
        <Outlet />
      </main>

      <Dock
        items={dockItems}
        baseItemSize={46}
        magnification={64}
        panelHeight={62}
        accentColor="#0A6B3A"
        badgeColor="#d62d2d"
        position="bottom"
        distance={200}
        gap={10}
        roundness={0.5}
        bounce
        autoHide={false}
        tiles
        showLabels
        showIndicators
        showBadges
      />
    </div>
  );
}
