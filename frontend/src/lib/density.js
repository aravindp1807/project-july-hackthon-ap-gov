export const DEFAULT_TH = { moderate: 1.5, high: 3, critical: 5 }; // people per m2, configurable in Admin > Settings
export const LEVELS = {
  1: { name: 'Low', color: '#2e9e5b' },
  2: { name: 'Moderate', color: '#e6b800' },
  3: { name: 'High', color: '#f07f1a' },
  4: { name: 'Critical', color: '#d62d2d' },
};
export const calcDensity = (people, area) => (area > 0 ? people / area : 0); // Density = people / area (m2)
export const levelFor = (d, th = DEFAULT_TH) => (d >= th.critical ? 4 : d >= th.high ? 3 : d >= th.moderate ? 2 : 1);
export const fmt = (n, d = 0) => Number(n ?? 0).toLocaleString('en-IN', { maximumFractionDigits: d });
