import { useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/Auth.jsx';
import { DataProvider } from './context/Data.jsx';
import { I18nProvider } from './context/I18n.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Dispatch from './pages/Dispatch.jsx';
import Missing from './pages/Missing.jsx';
import Analytics from './pages/Analytics.jsx';
import Admin from './pages/Admin.jsx';
import './lib/heat.js';

function Guard({ config }) {
  const { authed, user } = useAuth();
  if (!authed) return <Login config={config} />;
  const only = (el, ...roles) => (roles.includes(user.role) ? el : <Navigate to="/" />);
  return (
    <DataProvider config={config}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="dispatch" element={only(<Dispatch />, 'admin', 'police', 'medical')} />
          <Route path="missing" element={<Missing />} />
          <Route path="analytics" element={only(<Analytics />, 'admin', 'police', 'medical')} />
          <Route path="admin" element={only(<Admin />, 'admin')} />
          <Route path="*" element={<Navigate to="/" />} />
        </Route>
      </Routes>
    </DataProvider>
  );
}

export default function App() {
  const [config, setConfig] = useState(null), [err, setErr] = useState(false);
  useEffect(() => { fetch('/api/config').then((r) => r.json()).then(setConfig).catch(() => setErr(true)); }, []);
  if (err) return <div className="center"><h2>GODAVARI SURAKSHA</h2><p>Cannot reach the backend. Start it with <code>docker compose up</code> (or <code>python main.py</code> in the <code>backend</code> folder, with the database running).</p></div>;
  if (!config) return <div className="center">Loading…</div>;
  return <I18nProvider><AuthProvider config={config}><Guard config={config} /></AuthProvider></I18nProvider>;
}
