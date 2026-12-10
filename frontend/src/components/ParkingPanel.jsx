import { api } from '../lib/api.js';

export default function ParkingPanel({ blocks = [], onReload, canEdit = false }) {
  const total = blocks.reduce((s, b) => s + (b.total_slots || 0), 0);
  const occupied = blocks.reduce((s, b) => s + (b.occupied_slots || 0), 0);
  const available = Math.max(0, total - occupied);

  const adjust = async (b, delta) => {
    const next = Math.max(0, Math.min(b.total_slots || 0, (b.occupied_slots || 0) + delta));
    await api.patch('/data/parking_blocks/' + b.id, { occupied_slots: next });
    onReload?.();
  };

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3>🅿️ Parking Slots</h3>
        <span style={{ fontSize: 12, fontWeight: 700, color: available > 0 ? '#2e9e5b' : '#d62d2d' }}>
          {available} / {total} free
        </span>
      </div>
      {blocks.length === 0 && <p className="muted">No parking blocks configured.</p>}
      <div className="list">
        {blocks.map((b) => {
          const tot = b.total_slots || 0;
          const occ = b.occupied_slots || 0;
          const free = Math.max(0, tot - occ);
          const pct = tot ? Math.round((occ / tot) * 100) : 0;
          const col = free === 0 ? '#d62d2d' : pct >= 80 ? '#f07f1a' : '#2e9e5b';
          return (
            <div key={b.id} className="item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <strong>{b.parking_area ? `${b.parking_area} · ` : ''}{b.name}</strong>
                  <div className="muted" style={{ fontSize: 12 }}>
                    <span style={{ color: col, fontWeight: 700 }}>
                      {free === 0 ? 'FULL' : `${free} slots available`}
                    </span>
                    {' · '}{occ}/{tot} occupied ({pct}%)
                  </div>
                </div>
                {canEdit && (
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button onClick={() => adjust(b, -1)} title="Vehicle left">-1</button>
                    <button className="primary" onClick={() => adjust(b, 1)} title="Vehicle parked">+1</button>
                  </div>
                )}
              </div>
              <div style={{ height: 6, background: '#e5e7eb', borderRadius: 4, overflow: 'hidden' }}>
                <div style={{ width: `${pct}%`, height: '100%', background: col }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
