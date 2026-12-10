import { useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../context/Auth.jsx';
import { useData } from '../context/Data.jsx';
import { useI18n } from '../context/I18n.jsx';
import { LEVELS, fmt } from '../lib/density.js';
import MapView from '../components/MapView.jsx';
import GhatPanel from '../components/GhatPanel.jsx';
import CctvPanel from '../components/CctvPanel.jsx';
import ParkingPanel from '../components/ParkingPanel.jsx';
import CctvModal from '../components/CctvModal.jsx';

export default function Dashboard() {
  const { user } = useAuth();
  const { data, thresholds, demoMode, reload } = useData();
  const { t } = useI18n();
  const canAck = ['admin', 'police', 'medical'].includes(user?.role);
  const canEditParking = user?.role === 'admin';
  const canViewCameras = user?.role !== 'user';
  const [sel, setSel] = useState(null);
  const [cam, setCam] = useState(null);
  const g = data.ghats, ghat = g.find((x) => x.id === sel);
  const stats = useMemo(() => {
    const mp = data.missing_persons;
    const reunited = mp.filter((m) => m.status === 'reunited').length;
    return {
      ghats: g.length, verified: g.filter((x) => x.verified).length,
      people: g.reduce((s, x) => s + x.current_people, 0), critical: g.filter((x) => x.current_level === 4).length,
      alerts: data.notifications.filter((n) => ['crowd_alert', 'incident'].includes(n.type) && !n.acknowledged_at).length,
      amb: data.ambulances.filter((a) => a.status === 'available').length,
      active: mp.filter((m) => !['reunited', 'closed'].includes(m.status)).length, reunited, total: mp.length,
    };
  }, [data]);
  const alerts = data.notifications.filter((n) => ['crowd_alert', 'incident'].includes(n.type) && !n.acknowledged_at).slice(0, 8);
  const ack = async (id) => { await api.patch('/data/notifications/' + id, { acknowledged_at: new Date().toISOString() }); reload(); };
  const cards = [
    [t('totalGhats'), stats.ghats, `${stats.verified} verified`], [t('pilgrims'), fmt(stats.people), demoMode ? 'DEMO estimate' : 'estimated'],
    [t('criticalZones'), stats.critical, '', stats.critical ? 'bad' : ''], [t('activeAlerts'), stats.alerts, '', stats.alerts ? 'warn' : ''],
    [t('ambAvail'), `${stats.amb}/${data.ambulances.length}`], [t('activeMissing'), stats.active],
    [t('reunification'), `${stats.reunited}/${stats.total}`, stats.total ? `${Math.round((stats.reunited / stats.total) * 100)}% ${t('reunited')}` : ''],
  ];
  return (
    <div className="page">
      <div className="cards">{cards.map(([l, v, s, c]) => <div key={l} className={'stat ' + (c || '')}><span>{l}</span><b>{v}</b><small>{s}</small></div>)}</div>
      <div className="grid2">
        <div className="mapbox"><MapView ghats={g} hospitals={data.hospitals} facilities={data.facilities} helpCentres={data.help_centres} cameras={canViewCameras ? (data.cameras || []) : []} parkingBlocks={data.parking_blocks || []} ambulances={data.ambulances}
          traffic={data.traffic_reports} thresholds={thresholds} selectedId={sel} onSelectGhat={setSel} onSelectCamera={canViewCameras ? setCam : undefined} showCameras={canViewCameras} /></div>
        <div className="side">
          <GhatPanel ghat={ghat} thresholds={thresholds} />
          {canViewCameras && <CctvPanel cameras={data.cameras || []} onSelectCamera={setCam} />}
          <ParkingPanel blocks={data.parking_blocks || []} onReload={reload} canEdit={canEditParking} />
          <div className="card">
            <h3>{t('activeAlerts')}</h3>
            {alerts.length === 0 && <p className="muted">No active alerts.</p>}
            {alerts.map((n) => (
              <div key={n.id} className="alert" style={{ borderLeftColor: LEVELS[n.level]?.color }}>
                <b>{n.title}</b>{n.is_demo && <span className="tag demo">DEMO</span>}<br /><small>{n.body} · {new Date(n.created_at).toLocaleTimeString()}</small>
                {canAck && <button onClick={() => ack(n.id)}>Acknowledge</button>}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="card">
        <h3>Ghat-wise crowd statistics</h3>
        <div className="tablewrap"><table>
          <thead><tr><th>Ghat</th><th>Crowd</th><th>Area m²</th><th>/m²</th><th>Capacity</th><th>Entry</th><th>Exit</th><th>Level</th></tr></thead>
          <tbody>{[...g].sort((a, b) => b.current_density - a.current_density).map((x) => (
            <tr key={x.id} onClick={() => setSel(x.id)} className={x.id === sel ? 'sel' : ''}>
              <td>{x.name}{!x.verified && ' ⚠'}</td><td>{fmt(x.current_people)}</td><td>{fmt(x.area_sqm)}</td><td>{fmt(x.current_density, 2)}</td>
              <td>{fmt(x.capacity)}</td><td>{fmt(x.entry_flow)}</td><td>{fmt(x.exit_flow)}</td>
              <td><span className="chip" style={{ background: LEVELS[x.current_level].color }}>{t(LEVELS[x.current_level].name)}</span></td>
            </tr>))}</tbody>
        </table></div>
      </div>
      {canViewCameras && <CctvModal camera={cam} onClose={() => setCam(null)} />}
    </div>
  );
}
