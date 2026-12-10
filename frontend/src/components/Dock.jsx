import { useEffect, useRef, useState } from 'react';

/**
 * Magnifying dock with proximity scaling, optional bounce, badges, active indicators,
 * separators, and nested dropdown menus.
 */
export default function Dock({
  items = [],
  baseItemSize = 50,
  magnification = 70,
  panelHeight = 68,
  accentColor = '#0a84ff',
  badgeColor = '#ff453a',
  position = 'bottom',
  distance = 200,
  gap = 10,
  roundness = 0.5,
  bounce = true,
  autoHide = false,
  tiles = true,
  showLabels = true,
  showIndicators = true,
  showBadges = true,
}) {
  const dockRef = useRef(null);
  const itemRefs = useRef([]);
  const [mouseX, setMouseX] = useState(null);
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const [openMenuIdx, setOpenMenuIdx] = useState(null);
  const [bouncingIdx, setBouncingIdx] = useState(null);
  const [hidden, setHidden] = useState(autoHide);

  useEffect(() => {
    setHidden(autoHide);
  }, [autoHide]);

  useEffect(() => {
    const onDocDown = (e) => {
      if (dockRef.current && !dockRef.current.contains(e.target)) setOpenMenuIdx(null);
    };
    document.addEventListener('pointerdown', onDocDown);
    return () => document.removeEventListener('pointerdown', onDocDown);
  }, []);

  const calcSize = (idx) => {
    if (mouseX === null) return baseItemSize;
    const el = itemRefs.current[idx];
    if (!el) return baseItemSize;
    const rect = el.getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    const d = Math.abs(mouseX - center);
    if (d >= distance) return baseItemSize;
    const t = Math.cos(((d / distance) * Math.PI) / 2);
    return baseItemSize + (magnification - baseItemSize) * Math.max(0, t);
  };

  const handleItemClick = (item, idx) => {
    if (bounce) {
      setBouncingIdx(idx);
      setTimeout(() => setBouncingIdx((cur) => (cur === idx ? null : cur)), 460);
    }
    if (item.menu?.length) {
      setOpenMenuIdx((cur) => (cur === idx ? null : idx));
    } else {
      setOpenMenuIdx(null);
    }
    item.onClick?.();
  };

  const radiusPx = Math.round(baseItemSize * 0.5 * Math.min(1, Math.max(0, roundness)));
  const isTop = position === 'top';

  return (
    <div
      ref={dockRef}
      className={`ui-dock-wrap ${isTop ? 'is-top' : 'is-bottom'} ${hidden ? 'is-hidden' : ''}`}
      onMouseEnter={() => autoHide && setHidden(false)}
      onMouseLeave={() => {
        setMouseX(null);
        setHoveredIdx(null);
        if (autoHide && openMenuIdx === null) setHidden(true);
      }}
    >
      <div
        className="ui-dock-panel"
        style={{ height: panelHeight, gap, borderRadius: Math.max(14, radiusPx + 8) }}
        onMouseMove={(e) => setMouseX(e.clientX)}
      >
        {items.map((item, idx) => {
          if (item.separator) {
            return <div key={`sep-${idx}`} className="ui-dock-sep" style={{ height: Math.round(baseItemSize * 0.65) }} />;
          }
          const sz = calcSize(idx);
          const itemRadius = Math.round(sz * 0.5 * Math.min(1, Math.max(0, roundness)));
          const isOpen = openMenuIdx === idx;
          return (
            <div
              key={`${item.label}-${idx}`}
              ref={(el) => (itemRefs.current[idx] = el)}
              className="ui-dock-slot"
              style={{ width: sz, height: sz }}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx((cur) => (cur === idx ? null : cur))}
            >
              {showLabels && hoveredIdx === idx && !isOpen && (
                <div className={`ui-dock-tooltip ${isTop ? 'below' : 'above'}`}>{item.label}</div>
              )}

              {isOpen && item.menu?.length > 0 && (
                <div className={`ui-dock-menu ${isTop ? 'below' : 'above'}`} role="menu">
                  {item.menu.map((m, mi) =>
                    m.separator ? (
                      <div key={`msep-${mi}`} className="ui-dock-menu-sep" />
                    ) : m.items ? (
                      <div key={m.label} className="ui-dock-submenu-wrap">
                        <div className="ui-dock-menu-item has-sub">
                          <span>{m.label}</span>
                          <span>›</span>
                        </div>
                        <div className="ui-dock-submenu">
                          {m.items.map((sub) => (
                            <button
                              key={sub.label}
                              type="button"
                              className="ui-dock-menu-item"
                              onClick={() => {
                                sub.onClick?.();
                                setOpenMenuIdx(null);
                              }}
                            >
                              <span>{sub.checked ? '✓ ' : ''}{sub.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <button
                        key={m.label}
                        type="button"
                        className="ui-dock-menu-item"
                        onClick={() => {
                          m.onClick?.();
                          setOpenMenuIdx(null);
                        }}
                      >
                        {m.label}
                      </button>
                    )
                  )}
                </div>
              )}

              <button
                type="button"
                aria-label={item.label}
                className={`ui-dock-btn ${tiles ? 'is-tile' : ''} ${bouncingIdx === idx ? 'is-bouncing' : ''} ${item.active ? 'is-active' : ''}`}
                style={{
                  width: sz,
                  height: sz,
                  borderRadius: itemRadius,
                  fontSize: Math.round(sz * 0.45),
                  borderColor: item.active ? accentColor : undefined,
                  boxShadow: item.active ? `0 0 0 2px ${accentColor}44, 0 8px 18px rgba(0,0,0,.35)` : undefined,
                }}
                onClick={() => handleItemClick(item, idx)}
              >
                {item.icon}
                {showBadges && item.badge != null && Number(item.badge) > 0 && (
                  <span className="ui-dock-badge" style={{ background: badgeColor }}>
                    {item.badge}
                  </span>
                )}
              </button>

              {showIndicators && item.active && (
                <span className="ui-dock-indicator" style={{ background: accentColor }} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
