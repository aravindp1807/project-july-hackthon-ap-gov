import { useRef, useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import { SentIcon } from '@hugeicons/core-free-icons';

/**
 * Elastic slingshot send button: tap to send (when tapSends=true) or pull past armAt & release to launch.
 */
export default function SlingButton({
  onSend,
  padColor = '#f5f5f5',
  iconColor = '#18181b',
  accentColor = '#0f4c81',
  wellColor = '#1e293b',
  bandColor = '#64748b',
  size = 56,
  strokeWidth = 3,
  armAt = 48,
  maxPull = 160,
  launchSpeed = 2600,
  recoil = 0.2,
  flight = 120,
  particles = 14,
  spread = 60,
  axis = 'any',
  tapSends = true,
  disabled = false,
  title = 'Tap or pull & release to send',
}) {
  const dragRef = useRef({ active: false, sx: 0, sy: 0, moved: false });
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [launching, setLaunching] = useState(false);
  const [bursts, setBursts] = useState([]);

  const dist = Math.hypot(offset.x, offset.y);
  const armed = dist >= armAt;

  const triggerLaunch = (dx, dy) => {
    setLaunching(true);
    const angleBase = Math.hypot(dx, dy) > 4 ? Math.atan2(-dy, -dx) : -Math.PI / 4;
    const radSpread = (spread * Math.PI) / 180;
    const batch = Array.from({ length: particles }, (_, i) => {
      const a = angleBase + (Math.random() - 0.5) * radSpread;
      const d = 22 + Math.random() * 44;
      return {
        id: `${Date.now()}-${i}`,
        tx: Math.cos(a) * d,
        ty: Math.sin(a) * d,
        sz: 3 + Math.random() * 4,
      };
    });
    setBursts(batch);

    const flyDist = Math.min(90, Math.max(24, Math.round((launchSpeed / 2600) * 44)));
    setOffset({ x: Math.cos(angleBase) * flyDist, y: Math.sin(angleBase) * flyDist });

    setTimeout(() => {
      setOffset({
        x: -Math.cos(angleBase) * flyDist * recoil,
        y: -Math.sin(angleBase) * flyDist * recoil,
      });
    }, Math.max(60, flight));

    setTimeout(() => {
      setOffset({ x: 0, y: 0 });
      setLaunching(false);
      setBursts([]);
    }, Math.max(180, flight + 180));

    onSend?.();
  };

  const onPointerDown = (e) => {
    if (disabled || launching) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { active: true, sx: e.clientX, sy: e.clientY, moved: false };
  };

  const onPointerMove = (e) => {
    if (!dragRef.current.active || disabled) return;
    let dx = axis === 'y' ? 0 : e.clientX - dragRef.current.sx;
    let dy = axis === 'x' ? 0 : e.clientY - dragRef.current.sy;
    const mag = Math.hypot(dx, dy);
    if (mag > 4) dragRef.current.moved = true;
    if (mag > maxPull) {
      const s = maxPull / mag;
      dx *= s;
      dy *= s;
    }
    setOffset({ x: dx, y: dy });
  };

  const onPointerUp = () => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    if (disabled) {
      setOffset({ x: 0, y: 0 });
      return;
    }
    const pulled = Math.hypot(offset.x, offset.y);
    if (pulled >= armAt || (!dragRef.current.moved && tapSends)) {
      triggerLaunch(offset.x, offset.y);
    } else {
      setOffset({ x: 0, y: 0 });
    }
  };

  const half = size / 2;
  const anchorL = { x: half - size * 0.36, y: half };
  const anchorR = { x: half + size * 0.36, y: half };
  const puckCenter = { x: half + offset.x, y: half + offset.y };

  return (
    <div
      className={`ui-sling ${disabled ? 'is-disabled' : ''} ${armed ? 'is-armed' : ''}`}
      style={{ width: size, height: size }}
      title={title}
    >
      <div
        className="ui-sling-well"
        style={{
          background: wellColor,
          boxShadow: armed ? `0 0 0 3px ${accentColor}` : undefined,
        }}
      />

      <svg className="ui-sling-svg" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        {dist > 2 && (
          <>
            <line
              x1={anchorL.x}
              y1={anchorL.y}
              x2={puckCenter.x}
              y2={puckCenter.y}
              stroke={armed ? accentColor : bandColor}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
            />
            <line
              x1={anchorR.x}
              y1={anchorR.y}
              x2={puckCenter.x}
              y2={puckCenter.y}
              stroke={armed ? accentColor : bandColor}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
            />
          </>
        )}
      </svg>

      {bursts.map((b) => (
        <span
          key={b.id}
          className="ui-sling-particle"
          style={{
            background: accentColor,
            width: b.sz,
            height: b.sz,
            '--tx': `${b.tx}px`,
            '--ty': `${b.ty}px`,
          }}
        />
      ))}

      <button
        type="button"
        disabled={disabled}
        aria-label={title}
        className="ui-sling-puck"
        style={{
          width: size - 8,
          height: size - 8,
          background: padColor,
          color: iconColor,
          transform: `translate(${offset.x}px, ${offset.y}px)`,
          transition: dragRef.current.active ? 'none' : 'transform 220ms cubic-bezier(.22,1.4,.36,1)',
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <HugeiconsIcon icon={SentIcon} size={Math.round(size * 0.4)} strokeWidth={2} />
      </button>
    </div>
  );
}
