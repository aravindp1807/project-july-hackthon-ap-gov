import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

/**
 * Gooey animated navigation pill bar with SVG metaball filter and particle bursts.
 */
export default function GooeyNav({
  items = [],
  initialActiveIndex = 0,
  activeIndex: controlledIndex,
  theme = 'dark',
  size = 'md',
  frame = true,
  particleCount = 15,
  spread = 56,
  animationTime = 600,
  timeVariance = 300,
  gooeyness = 0.5,
  wobble = 0.5,
  hoverEffect = true,
  onChange,
}) {
  const filterId = useId().replace(/:/g, '');
  const navRef = useRef(null);
  const btnRefs = useRef([]);
  const [internalIdx, setInternalIdx] = useState(initialActiveIndex);
  const activeIdx = controlledIndex !== undefined ? controlledIndex : internalIdx;
  const [pill, setPill] = useState({ left: 0, top: 0, width: 0, height: 0, ready: false });
  const [particles, setParticles] = useState([]);

  const updatePill = () => {
    const navEl = navRef.current;
    const btnEl = btnRefs.current[activeIdx];
    if (!navEl || !btnEl) return;
    setPill({
      left: btnEl.offsetLeft,
      top: btnEl.offsetTop,
      width: btnEl.offsetWidth,
      height: btnEl.offsetHeight,
      ready: true,
    });
  };

  useLayoutEffect(() => {
    updatePill();
  }, [activeIdx, items.length, size]);

  useEffect(() => {
    window.addEventListener('resize', updatePill);
    return () => window.removeEventListener('resize', updatePill);
  }, [activeIdx, items.length]);

  const spawnParticles = (idx) => {
    const btnEl = btnRefs.current[idx];
    if (!btnEl || particleCount <= 0) return;
    const cx = btnEl.offsetLeft + btnEl.offsetWidth / 2;
    const cy = btnEl.offsetTop + btnEl.offsetHeight / 2;
    const batch = Array.from({ length: particleCount }, (_, i) => {
      const angle = (Math.PI * 2 * i) / particleCount + (Math.random() - 0.5) * wobble;
      const dist = (0.45 + Math.random() * 0.75) * spread;
      const dur = animationTime + (Math.random() - 0.5) * timeVariance;
      return {
        id: `${Date.now()}-${i}-${Math.random()}`,
        cx,
        cy,
        dx: Math.cos(angle) * dist,
        dy: Math.sin(angle) * dist * 0.55,
        dur: Math.max(240, dur),
        r: 4 + Math.random() * 6,
      };
    });
    setParticles(batch);
    setTimeout(() => setParticles([]), animationTime + timeVariance + 80);
  };

  const select = (e, idx, item) => {
    if (item.href === '#' || item.onClick || onChange) e.preventDefault();
    if (controlledIndex === undefined) setInternalIdx(idx);
    spawnParticles(idx);
    item.onClick?.();
    onChange?.(idx, item);
  };

  const blur = Math.max(2, Math.round(gooeyness * 6));

  return (
    <div className={`ui-gooey-wrap theme-${theme} size-${size} ${frame ? 'has-frame' : ''} ${hoverEffect ? 'has-hover' : ''}`}>
      <svg className="ui-gooey-svg" aria-hidden="true">
        <defs>
          <filter id={`goo-${filterId}`}>
            <feGaussianBlur in="SourceGraphic" stdDeviation={blur} result="blur" />
            <feColorMatrix
              in="blur"
              mode="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -12"
              result="goo"
            />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
        </defs>
      </svg>

      <nav ref={navRef} className="ui-gooey-nav" aria-label="Primary navigation">
        <div className="ui-gooey-items">
          <div
            className="ui-gooey-layer"
            style={{ filter: gooeyness > 0 ? `url(#goo-${filterId})` : undefined }}
            aria-hidden="true"
          >
            {pill.ready && (
              <span
                className="ui-gooey-pill"
                style={{
                  width: pill.width,
                  height: pill.height,
                  transform: `translate(${pill.left}px, ${pill.top}px)`,
                  transitionDuration: `${Math.round(animationTime * 0.65)}ms`,
                }}
              />
            )}
            {particles.map((p) => (
              <span
                key={p.id}
                className="ui-gooey-particle"
                style={{
                  left: p.cx,
                  top: p.cy,
                  width: p.r,
                  height: p.r,
                  '--dx': `${p.dx}px`,
                  '--dy': `${p.dy}px`,
                  animationDuration: `${p.dur}ms`,
                }}
              />
            ))}
          </div>
          {items.map((item, idx) => {
            const isActive = idx === activeIdx;
            return (
              <a
                key={`${item.label}-${idx}`}
                ref={(el) => (btnRefs.current[idx] = el)}
                href={item.href || '#'}
                className={`ui-gooey-item ${isActive ? 'is-active' : ''}`}
                onClick={(e) => select(e, idx, item)}
              >
                {item.label}
              </a>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
