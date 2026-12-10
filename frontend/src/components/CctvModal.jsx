export default function CctvModal({ camera, onClose }) {
  if (!camera) return null;
  const type = camera.feed_type || 'hls';
  const isImage = type === 'mjpeg' || type === 'snapshot';

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', zIndex: 9999,
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
    }} onClick={onClose}>
      <div className="card" style={{ width: 'min(760px, 95vw)', padding: 16, background: '#111827', color: '#f9fafb' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div>
            <strong style={{ fontSize: 16 }}>📹 {camera.name}</strong>
            <div style={{ fontSize: 12, color: '#9ca3af' }}>
              {type.toUpperCase()} · {camera.status || 'online'} · {Number(camera.lat).toFixed(5)}, {Number(camera.lon).toFixed(5)}
            </div>
          </div>
          <button className="btn" onClick={onClose}>✕ Close</button>
        </div>

        <div style={{ background: '#000', borderRadius: 6, overflow: 'hidden', minHeight: 320, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {!camera.stream_url ? (
            <div style={{ color: '#9ca3af', padding: 24 }}>No stream URL configured for this camera.</div>
          ) : isImage ? (
            <img src={camera.stream_url} alt={camera.name} style={{ width: '100%', maxHeight: '65vh', objectFit: 'contain' }} />
          ) : (
            <video src={camera.stream_url} controls autoPlay muted playsInline style={{ width: '100%', maxHeight: '65vh', background: '#000' }} />
          )}
        </div>
      </div>
    </div>
  );
}
