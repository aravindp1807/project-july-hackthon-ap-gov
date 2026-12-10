export default function CctvPanel({ cameras = [], onSelectCamera }) {
  return (
    <div className="card">
      <h3>📹 CCTV Cameras ({cameras.length})</h3>
      {cameras.length === 0 && <p className="muted">No CCTV cameras configured. Add them in Admin → cameras.</p>}
      <div className="list">
        {cameras.map((c) => {
          const online = (c.status || 'online') === 'online';
          return (
            <div key={c.id} className="item" style={{ alignItems: 'center' }}>
              <div>
                <strong>{c.name}</strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  <span style={{ color: online ? '#2e9e5b' : '#d62d2d', fontWeight: 600 }}>
                    ● {online ? 'Online' : 'Offline'}
                  </span>
                  {' · '}{(c.feed_type || 'hls').toUpperCase()}
                </div>
              </div>
              <button className="primary" onClick={() => onSelectCamera?.(c)}>
                {online ? 'Watch Live' : 'View'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
