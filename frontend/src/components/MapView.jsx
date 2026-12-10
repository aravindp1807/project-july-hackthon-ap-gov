import { useEffect, useMemo, useRef, useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import { AmbulanceIcon, Car01Icon, Location01Icon, Message01Icon } from '@hugeicons/core-free-icons';
import L from '../lib/leaflet.js';
import '../lib/heat.js';
import { LEVELS, DEFAULT_TH, fmt } from '../lib/density.js';
import { haversine, nearest } from '../lib/geo.js';
import { askAiWithLocation, getSavedLocation, saveLocation } from '../lib/location.js';
import { driveRoute, walkRoute } from '../lib/routing.js';
import { TRAFFIC, activeReports, analyseRoute, fmtDist, fmtDur } from '../lib/traffic.js';
import { loadOsmBase } from '../lib/osm.js';

const CENTER = [17.0005, 81.79];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mk = (g, color, size = 26) => L.divIcon({ className: '', html: `<div class="mk" style="background:${color};width:${size}px;height:${size}px">${g}</div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2], popupAnchor: [0, -size / 2] });
const pinIcon = (svgPath, color, size = 32) => {
  const h = Math.round(size * 1.25);
  return L.divIcon({
    className: '',
    html: `<svg width="${size}" height="${h}" viewBox="0 0 32 40" style="filter:drop-shadow(0 2px 3px rgba(0,0,0,0.35))"><path d="M16 0C7.16 0 0 7.16 0 16c0 12 16 24 16 24s16-12 16-24C32 7.16 24.84 0 16 0z" fill="${color}" stroke="#fff" stroke-width="2"/><circle cx="16" cy="15" r="9.5" fill="#fff"/>${svgPath}</svg>`,
    iconSize: [size, h],
    iconAnchor: [size / 2, h],
    popupAnchor: [0, -h + 4],
  });
};
const SVG = {
  hospital: '<path d="M14 10h4v3h3v4h-3v3h-4v-3h-3v-4h3z" fill="#d93025"/>',
  medical_camp: '<path d="M14.5 10.5h3v3h3v3h-3v3h-3v-3h-3v-3h3z" fill="#e37400"/>',
  ambulance_station: '<path d="M11 12h7v5h-7zm7 2h2.5l1.5 2v1h-4z" fill="#1a73e8"/><circle cx="13" cy="18.5" r="1.3" fill="#1a73e8"/><circle cx="19.5" cy="18.5" r="1.3" fill="#1a73e8"/>',
  parking: '<text x="16" y="19.5" text-anchor="middle" font-size="13" font-weight="800" font-family="Arial,sans-serif" fill="#1967d2">P</text>',
  help_centre: '<text x="16" y="19.5" text-anchor="middle" font-size="13" font-weight="800" font-family="Arial,sans-serif" fill="#8430ce">i</text>',
  camera: '<rect x="10" y="12" width="8.5" height="6" rx="1.2" fill="#0b57d0"/><polygon points="19,13.5 22.5,11.5 22.5,18.5 19,16.5" fill="#0b57d0"/>',
  camera_off: '<rect x="10" y="12" width="8.5" height="6" rx="1.2" fill="#5f6368"/><polygon points="19,13.5 22.5,11.5 22.5,18.5 19,16.5" fill="#5f6368"/>',
  access: '<text x="16" y="19" text-anchor="middle" font-size="11" font-weight="800" font-family="Arial,sans-serif" fill="#007b83">A</text>',
};
const KIND = {
  hospital: [SVG.hospital, '#d93025', 'Hospital', 'hospitals'],
  medical_camp: [SVG.medical_camp, '#e37400', 'Medical camp', 'camps'],
  ambulance_station: [SVG.ambulance_station, '#1a73e8', 'Ambulance station', 'stations'],
  parking: [SVG.parking, '#1967d2', 'Parking', 'parking'],
  help_centre: [SVG.help_centre, '#8430ce', 'Help centre / Booth', 'help'],
  ambulance_access: [SVG.access, '#007b83', 'Ambulance access point', 'access'],
  bike_ambulance: ['<text x="16" y="19" text-anchor="middle" font-size="11" font-weight="800" fill="#188038">B</text>', '#188038', 'Bike ambulance point', 'access'],
  stretcher_relay: ['<text x="16" y="19" text-anchor="middle" font-size="11" font-weight="800" fill="#ad1457">S</text>', '#ad1457', 'Stretcher relay point', 'access'],
  emergency_access: ['<text x="16" y="19" text-anchor="middle" font-size="11" font-weight="800" fill="#37474f">E</text>', '#37474f', 'Emergency access point', 'access'],
};
const AMB = { available: '#2e9e5b', dispatched: '#f07f1a', on_scene: '#d62d2d', transporting: '#d62d2d', offline: '#888' };
const LAYERS = [['ghats', 'Ghats'], ['heat', 'Crowd heatmap'], ['hospitals', 'Hospitals'], ['camps', 'Medical camps'], ['stations', 'Ambulance stations'],
  ['parking', 'Parking'], ['help', 'Help centres'], ['access', 'Access / relay points'], ['cameras', 'CCTV cameras'], ['ambulances', 'Ambulances'], ['traffic', 'Traffic'],
  ['river', 'Godavari (OSM)'], ['bridges', 'Bridges (OSM)']];

export default function MapView({
  ghats = [], hospitals = [], facilities = [], helpCentres = [], cameras = [], parkingBlocks = [], ambulances = [], traffic = [], thresholds = DEFAULT_TH,
  selectedId, onSelectGhat, onSelectCamera, onMapClick, emergency, routes = [], walkLine, accessSel, liveAmb = {}, fitKey, fitPoints,
  initialLayers = {}, legend = 'crowd', showCameras = true,
}) {
  const wrap = useRef(), el = useRef(), map = useRef(), groups = useRef({}), heat = useRef(), ambMarkers = useRef({}), watchId = useRef(null);
  const cb = useRef({});
  cb.current = { onSelectGhat, onSelectCamera, onMapClick };
  const [layers, setLayers] = useState({ ghats: true, heat: true, hospitals: true, camps: true, stations: true, parking: true, help: true, access: true, cameras: true, ambulances: true, traffic: false, river: true, bridges: true, ...initialLayers });
  const [panel, setPanel] = useState(false);
  const [q, setQ] = useState(''), [results, setResults] = useState([]), [osmErr, setOsmErr] = useState('');
  const [deviceLoc, setDeviceLoc] = useState(() => getSavedLocation()), [locating, setLocating] = useState(false), [locErr, setLocErr] = useState('');
  const [aiOpen, setAiOpen] = useState(false), [aiLoading, setAiLoading] = useState(false), [aiQ, setAiQ] = useState('');
  const [aiRes, setAiRes] = useState(null), [aiErr, setAiErr] = useState('');
  const [dirOpen, setDirOpen] = useState(false), [dirMode, setDirMode] = useState('drive');
  const [dirDestKey, setDirDestKey] = useState(''), [dirRoutes, setDirRoutes] = useState([]), [dirPick, setDirPick] = useState(0);
  const [dirBusy, setDirBusy] = useState(false), [dirErr, setDirErr] = useState(''), [dirOrigin, setDirOrigin] = useState(null);
  const [dirAmbId, setDirAmbId] = useState(''), [dirAmbAccess, setDirAmbAccess] = useState(null);

  // init
  useEffect(() => {
    const m = L.map(el.current, { center: CENTER, zoom: 14, zoomControl: true });
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Tiles &copy; Esri' }).addTo(m);
    L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, opacity: 0.85 }).addTo(m);
    ['ghats', 'fac', 'cameras', 'parking_blocks', 'ambulances', 'traffic', 'river', 'bridges', 'overlay', 'device'].forEach((k) => (groups.current[k] = L.layerGroup().addTo(m)));
    heat.current = L.heatLayer([], { radius: 55, blur: 40, maxZoom: 16, max: 1 });
    m.on('click', (e) => cb.current.onMapClick?.({ lat: e.latlng.lat, lon: e.latlng.lng }));
    map.current = m;
    const onFs = () => setTimeout(() => m.invalidateSize(), 150);
    document.addEventListener('fullscreenchange', onFs);
    setTimeout(() => m.invalidateSize(), 100);
    loadOsmBase().then(({ river, bridges }) => {
      river.forEach((r) => L.polyline(r.coords, { color: '#1e88e5', weight: 5, opacity: 0.75 }).bindTooltip(r.name || 'Godavari (OSM)').addTo(groups.current.river));
      bridges.forEach((b) => L.polyline(b.coords, { color: b.rail ? '#6d4c41' : '#5d4037', weight: 6, opacity: 0.55, dashArray: '2 6' }).bindTooltip(`${b.name} (bridge, OSM)`).addTo(groups.current.bridges));
    }).catch((e) => setOsmErr('OSM river/bridge overlay unavailable: ' + e.message));
    navigator.permissions?.query?.({ name: 'geolocation' }).then((res) => {
      if (res.state === 'granted') locateDevice({ fly: false });
    }).catch(() => {});
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      if (watchId.current != null) navigator.geolocation?.clearWatch(watchId.current);
      m.remove();
    };
  }, []);

  // layer visibility
  useEffect(() => {
    const m = map.current;
    const vis = { ghats: layers.ghats, cameras: layers.cameras, parking_blocks: layers.parking, ambulances: layers.ambulances, traffic: layers.traffic, river: layers.river, bridges: layers.bridges };
    Object.entries(vis).forEach(([k, v]) => (v ? groups.current[k].addTo(m) : m.removeLayer(groups.current[k])));
    layers.heat ? heat.current.addTo(m) : m.removeLayer(heat.current);
  }, [layers]);

  // ghats + heatmap
  useEffect(() => {
    const g = groups.current.ghats; g.clearLayers();
    const crit = thresholds.critical || 5, pts = [];
    for (const gh of ghats) {
      const col = LEVELS[gh.current_level]?.color || LEVELS[1].color, sel = gh.id === selectedId;
      const popup = `<b>${esc(gh.name)}</b><br>${gh.verified ? '✔ Verified location' : '⚠ UNVERIFIED location – not official'}${gh.is_demo ? ' · DEMO' : ''}<br>` +
        `${fmt(gh.current_people)} people · ${fmt(gh.current_density, 2)}/m² · ${LEVELS[gh.current_level]?.name}<br>${gh.lat.toFixed(5)}, ${gh.lon.toFixed(5)}`;
      if (gh.geometry) {
        try { L.geoJSON(gh.geometry, { style: { color: sel ? '#000' : col, weight: sel ? 3 : 2, fillColor: col, fillOpacity: 0.22, dashArray: gh.verified ? null : '4 4' } }).on('click', () => cb.current.onSelectGhat?.(gh.id)).addTo(g); } catch {}
      } else {
        const radius = Math.min(180, Math.max(40, Math.sqrt((gh.area_sqm || 2500) / Math.PI)));
        L.circle([gh.lat, gh.lon], { radius, color: sel ? '#000' : col, weight: sel ? 3 : 2, fillColor: col, fillOpacity: 0.18, dashArray: '5 4' })
          .on('click', () => cb.current.onSelectGhat?.(gh.id)).addTo(g);
      }
      L.circleMarker([gh.lat, gh.lon], { radius: sel ? 10 : 7, color: '#fff', weight: 2, fillColor: col, fillOpacity: 1 })
        .bindTooltip(`${gh.name}: ${fmt(gh.current_density, 2)}/m²`).bindPopup(popup).on('click', () => cb.current.onSelectGhat?.(gh.id)).addTo(g);
      pts.push([gh.lat, gh.lon, Math.min(1, Math.max(0.12, gh.current_density / crit))]);
    }
    const m1 = thresholds.moderate / crit, h1 = thresholds.high / crit;
    heat.current.setOptions({ gradient: { 0: '#2e9e5b', [m1.toFixed(2)]: '#e6b800', [h1.toFixed(2)]: '#f07f1a', 1: '#d62d2d' } });
    heat.current.setLatLngs(pts);
  }, [ghats, selectedId, thresholds]);

  // facilities
  const feats = useMemo(() => [
    ...hospitals.map((h) => ({ ...h, k: h.kind })), ...facilities.map((f) => ({ ...f, k: f.kind })),
    ...helpCentres.map((h) => ({ ...h, k: 'help_centre', verified: h.verified })),
  ], [hospitals, facilities, helpCentres]);
  useEffect(() => {
    const g = groups.current.fac; g.clearLayers();
    for (const f of feats) {
      const kd = KIND[f.k]; if (!kd || !layers[kd[3]]) continue;
      const sel = accessSel && accessSel === f.id;
      const mkPin = L.marker([f.lat, f.lon], { icon: pinIcon(kd[0], sel ? '#000' : kd[1], sel ? 36 : 28) })
        .bindPopup(
          `<b>${esc(f.name)}</b><br>${kd[2]}<br>${f.verified ? '✔ Verified' : '⚠ Unverified'}${f.is_demo ? ' · DEMO' : ''}<br>Source: ${esc(f.source)}${f.source_ref ? ' (' + esc(f.source_ref) + ')' : ''}<br>${f.lat.toFixed(5)}, ${f.lon.toFixed(5)}${f.phone ? '<br>☎ ' + esc(f.phone) : ''}${f.beds_available != null ? '<br>Beds: ' + f.beds_available : ''}${f.note ? '<br>' + esc(f.note) : ''}` +
          `<div style="margin-top:6px"><button type="button" data-route-fac="${esc(f.id)}" style="background:#0A6B3A;color:#fff;border:none;border-radius:999px;padding:4px 10px;font-size:12px;cursor:pointer">🚗 Best Route Here</button></div>`
        );
      mkPin.on('popupopen', (e) => {
        const btn = e.popup.getElement()?.querySelector('[data-route-fac]');
        if (btn) {
          btn.onclick = () => {
            setAiOpen(false);
            setDirOpen(true);
            setDirDestKey(`fac:${f.id}`);
            mkPin.closePopup();
          };
        }
      });
      mkPin.addTo(g);
    }
  }, [feats, layers, accessSel]);

  // cameras
  useEffect(() => {
    const g = groups.current.cameras; g.clearLayers();
    for (const c of cameras) {
      if (c.lat == null || c.lon == null) continue;
      L.marker([c.lat, c.lon], { icon: pinIcon(c.status === 'offline' ? SVG.camera_off : SVG.camera, c.status === 'offline' ? '#5f6368' : '#0b57d0', 28) })
        .on('click', () => cb.current.onSelectCamera?.(c))
        .bindTooltip(`${c.name} (${c.feed_type || 'hls'})`)
        .addTo(g);
    }
  }, [cameras]);

  const dirDestinations = useMemo(() => {
    const out = [];
    for (const b of parkingBlocks) {
      if (b.lat == null || b.lon == null) continue;
      const tot = Math.max(1, b.total_slots || 20), occ = Math.min(tot, Math.max(0, b.occupied_slots || 0));
      const free = tot - occ;
      out.push({
        key: `park:${b.id}`,
        group: 'Parking Slots',
        label: `${b.parking_area ? b.parking_area + ' · ' : ''}${b.name} (${free}/${tot} free)`,
        lat: b.lat,
        lon: b.lon,
      });
    }
    for (const f of feats) {
      if (f.lat == null || f.lon == null) continue;
      const kd = KIND[f.k];
      out.push({
        key: `fac:${f.id}`,
        group: f.k === 'parking' ? 'Parking Slots' : f.k === 'help_centre' ? 'Help Centres' : 'Hospitals & Medical',
        label: `${f.name}${kd ? ` (${kd[2]})` : ''}`,
        lat: f.lat,
        lon: f.lon,
      });
    }
    for (const g of ghats) {
      if (g.lat == null || g.lon == null) continue;
      out.push({
        key: `ghat:${g.id}`,
        group: 'Bathing Ghats',
        label: `${g.name} (${LEVELS[g.current_level]?.name || 'Low'} crowd)`,
        lat: g.lat,
        lon: g.lon,
      });
    }
    return out;
  }, [parkingBlocks, feats, ghats]);

  // parking block segmentation + individual slots
  useEffect(() => {
    const g = groups.current.parking_blocks; g.clearLayers();
    for (const b of parkingBlocks) {
      if (b.lat == null || b.lon == null) continue;
      const tot = Math.max(1, b.total_slots || 20), occ = Math.min(tot, Math.max(0, b.occupied_slots || 0));
      const free = tot - occ;
      const cols = Math.min(10, Math.max(4, Math.ceil(Math.sqrt(tot))));
      const rows = Math.ceil(tot / cols);
      const slotW = 0.000045, slotH = 0.000032, pad = 0.000018;
      const w = cols * slotW + pad * 2, h = rows * slotH + pad * 2;
      const lat0 = b.lat - h / 2, lon0 = b.lon - w / 2;
      const col = free === 0 ? '#d62d2d' : free <= Math.ceil(tot * 0.2) ? '#f07f1a' : '#2e9e5b';
      const title = `${b.parking_area ? b.parking_area + ' · ' : ''}${b.name}`;

      // Block segmentation outline
      const rect = L.rectangle([[lat0, lon0], [lat0 + h, lon0 + w]], {
        color: col, weight: 2.5, dashArray: '6 4', fillColor: col, fillOpacity: 0.14,
      }).bindTooltip(`🅿️ ${title}: ${free}/${tot} free · Click to route`);
      rect.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        setAiOpen(false);
        setDirOpen(true);
        setDirDestKey(`park:${b.id}`);
      });
      rect.addTo(g);

      // Individual slots inside block
      for (let i = 0; i < tot; i++) {
        const r = Math.floor(i / cols), c = i % cols;
        const sLat = lat0 + pad + r * slotH + 0.000004;
        const sLon = lon0 + pad + c * slotW + 0.000004;
        const isOcc = i < occ;
        L.rectangle([[sLat, sLon], [sLat + slotH - 0.000008, sLon + slotW - 0.000008]], {
          color: '#fff', weight: 0.8, fillColor: isOcc ? '#d62d2d' : '#2e9e5b', fillOpacity: 0.85, interactive: false,
        }).addTo(g);
      }
    }
  }, [parkingBlocks]);

  // ambulances (markers moved in place for smooth animation)
  useEffect(() => {
    const mm = ambMarkers.current, g = groups.current.ambulances, ids = new Set(ambulances.map((a) => a.id));
    for (const id of Object.keys(mm)) if (!ids.has(id)) { g.removeLayer(mm[id]); delete mm[id]; }
    for (const a of ambulances) {
      const pos = liveAmb[a.id] || [a.lat, a.lon], ic = mk(a.kind === 'bike' ? '🏍' : '🚑', AMB[a.status] || '#888', 28);
      if (!mm[a.id]) mm[a.id] = L.marker(pos, { icon: ic, zIndexOffset: 800 }).addTo(g);
      else { mm[a.id].setLatLng(pos); mm[a.id].setIcon(ic); }
      mm[a.id].bindPopup(`<b>${esc(a.call_sign)}</b> (${a.kind})<br>Status: ${a.status}${a.is_demo ? '<br>DEMO ambulance' : ''}`);
    }
  }, [ambulances, liveAmb]);

  // traffic
  useEffect(() => {
    const g = groups.current.traffic; g.clearLayers();
    for (const r of activeReports(traffic)) {
      const tr = TRAFFIC[r.level];
      L.circle([r.lat, r.lon], { radius: 220, color: tr.color, weight: 1, fillColor: tr.color, fillOpacity: 0.4 })
        .bindTooltip(`${tr.label}${r.is_demo ? ' – DEMO DATA' : ' – ' + r.source}`).addTo(g);
    }
  }, [traffic]);

  // overlay: emergency, routes, walking line
  const activeDirDest = useMemo(() => dirDestinations.find((d) => d.key === dirDestKey) || null, [dirDestinations, dirDestKey]);
  const mappedDirRoutes = useMemo(
    () =>
      dirRoutes.map((r, i) => ({
        ...r,
        selected: i === dirPick,
        label: i === 0 ? `Best route (${fmtDur(r.adjDuration)})` : `Alt #${i + 1} (${fmtDur(r.adjDuration)})`,
        onClick: () => setDirPick(i),
      })),
    [dirRoutes, dirPick]
  );

  useEffect(() => {
    const g = groups.current.overlay; g.clearLayers();
    const list = routes.length ? routes : mappedDirRoutes;
    list.forEach((r) => {
      if (!r.selected) {
        L.polyline(r.coords, { color: '#70757a', weight: 7, opacity: 0.7 }).on('click', () => r.onClick?.()).addTo(g);
        L.polyline(r.coords, { color: '#dadce0', weight: 4, opacity: 0.95 }).on('click', () => r.onClick?.()).bindTooltip(r.label || 'Alternative route').addTo(g);
        return;
      }
      L.polyline(r.coords, { color: '#0d47a1', weight: 10, opacity: 0.9 }).addTo(g);
      r.segments.forEach((s) => {
        const segCol = s.level && s.level !== 'clear' ? TRAFFIC[s.level].color : '#4285f4';
        L.polyline(s.coords, { color: segCol, weight: 6, opacity: 1 }).bindTooltip(`${r.label || 'Route'} · ${TRAFFIC[s.level]?.label || 'Clear'}${r.demo ? ' (DEMO traffic)' : ''}`).addTo(g);
      });
    });
    if (!routes.length && activeDirDest && mappedDirRoutes.length) {
      L.marker([activeDirDest.lat, activeDirDest.lon], { icon: mk('★', '#0A6B3A', 30), zIndexOffset: 1100 })
        .bindTooltip(activeDirDest.label)
        .addTo(g);
    }
    if (walkLine) L.polyline(walkLine, { color: '#6a1b9a', weight: 4, dashArray: '2 8' }).bindTooltip('Walking / stretcher route').addTo(g);
    if (emergency) L.marker([emergency.lat, emergency.lon], { icon: mk('!', '#d50000', 34), zIndexOffset: 1000 }).bindPopup('Emergency location').addTo(g);
  }, [routes, mappedDirRoutes, activeDirDest, walkLine, emergency]);

  const locateDevice = ({ fly = true, onLocated } = {}) => {
    if (!navigator.geolocation) {
      setLocErr('Geolocation is not supported by your browser.');
      return;
    }
    setLocating(true);
    setLocErr('');
    const onSuccess = (pos, shouldFly, cbOnce) => {
      const next = {
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        accuracy: pos.coords.accuracy || 30,
      };
      setDeviceLoc(next);
      saveLocation(next);
      setLocating(false);
      setLocErr('');
      if (shouldFly && map.current) map.current.flyTo([next.lat, next.lon], 16);
      cbOnce?.(next);
    };
    const onError = (err) => {
      setLocating(false);
      setLocErr(err?.code === 1 ? 'Location permission denied. Allow access to locate your device.' : 'Unable to determine device location.');
    };
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onSuccess(pos, fly, onLocated);
        if (watchId.current == null && navigator.geolocation.watchPosition) {
          watchId.current = navigator.geolocation.watchPosition(
            (p) => onSuccess(p, false),
            () => {},
            { enableHighAccuracy: true, maximumAge: 15000 }
          );
        }
      },
      onError,
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  };

  const queryNearbyAi = async (customText, locOverride) => {
    const loc = locOverride || deviceLoc;
    if (!loc) {
      locateDevice({
        fly: true,
        onLocated: (fresh) => queryNearbyAi(customText, fresh),
      });
      return;
    }
    const prompt = (customText || '').trim() || 'How far are every nearby hospital, medical camp, parking lot, ghat, and help centre from my location?';
    setAiLoading(true);
    setAiErr('');
    try {
      const res = await askAiWithLocation({ text: prompt, lat: loc.lat, lon: loc.lon, lang: 'auto', speak: false });
      setAiRes(res);
    } catch (e) {
      setAiErr(e.message || 'Could not reach AI');
    } finally {
      setAiLoading(false);
    }
  };

  const toggleAiPanel = () => {
    const next = !aiOpen;
    if (next) setDirOpen(false);
    setAiOpen(next);
    if (next && !aiRes) queryNearbyAi();
  };

  const computeDirections = async (destKey, mode, originOverride, ambOverride) => {
    const orig = originOverride || deviceLoc || { lat: CENTER[0], lon: CENTER[1], fallback: true };
    setDirOrigin(orig);
    const reports = activeReports(traffic);

    if (mode === 'ambulance') {
      const pool = ambulances.filter((a) => a.status === 'available').length
        ? ambulances.filter((a) => a.status === 'available')
        : ambulances;
      const chosen = (ambOverride && pool.find((a) => a.id === ambOverride))
        || nearest(orig, pool, 1)[0];
      if (!chosen) {
        setDirRoutes([]);
        setDirErr('No ambulances registered on the map.');
        return;
      }
      setDirAmbId(chosen.id);
      setDirBusy(true);
      setDirErr(orig.fallback ? 'Using Rajahmundry center (allow GPS so ambulance routes to your exact location).' : '');
      const relayPts = facilities.filter((f) => ['ambulance_access', 'bike_ambulance', 'stretcher_relay'].includes(f.kind));
      setDirAmbAccess(relayPts.length ? nearest(orig, relayPts, 1)[0] : null);
      try {
        const rawRoutes = await driveRoute(chosen, orig, true);
        const scored = rawRoutes
          .map((r, idx) => ({ ...r, ...analyseRoute(r.coords, r.duration, reports, ghats), id: idx, estimated: false, amb: chosen }))
          .sort((a, b) => (Number(a.blocked) - Number(b.blocked)) || (a.adjDuration - b.adjDuration));
        setDirRoutes(scored);
        setDirPick(0);
        if (scored[0]?.coords?.length && map.current) {
          map.current.fitBounds(L.latLngBounds(scored[0].coords), { padding: [55, 55], maxZoom: 16 });
        }
      } catch {
        const dist = haversine(chosen, orig) * 1.35;
        const spd = chosen.kind === 'bike' ? 30 : 25;
        const coords = [[chosen.lat, chosen.lon], [orig.lat, orig.lon]];
        const an = analyseRoute(coords, dist / (spd / 3.6), reports, ghats);
        setDirRoutes([{ coords, distance: dist, duration: dist / (spd / 3.6), ...an, id: 0, estimated: true, amb: chosen }]);
        setDirPick(0);
        setDirErr((p) => (p ? `${p} ` : '') + 'Road server busy; showing estimated direct path.');
        if (map.current) map.current.fitBounds(L.latLngBounds(coords), { padding: [55, 55], maxZoom: 16 });
      } finally {
        setDirBusy(false);
      }
      return;
    }

    setDirAmbAccess(null);
    const dest = dirDestinations.find((d) => d.key === destKey);
    if (!dest) return;
    setDirBusy(true);
    setDirErr(orig.fallback ? 'Using Rajahmundry center as start (allow GPS for your exact location).' : '');
    try {
      const rawRoutes = mode === 'walk' ? [await walkRoute(orig, dest)] : await driveRoute(orig, dest, true);
      const scored = rawRoutes
        .map((r, idx) => ({ ...r, ...analyseRoute(r.coords, r.duration, reports, ghats), id: idx, estimated: false }))
        .sort((a, b) => (Number(a.blocked) - Number(b.blocked)) || (a.adjDuration - b.adjDuration));
      setDirRoutes(scored);
      setDirPick(0);
      if (scored[0]?.coords?.length && map.current) {
        map.current.fitBounds(L.latLngBounds(scored[0].coords), { padding: [55, 55], maxZoom: 16 });
      }
    } catch {
      const dist = haversine(orig, dest) * 1.35;
      const spd = mode === 'walk' ? 4.5 : 24;
      const coords = [[orig.lat, orig.lon], [dest.lat, dest.lon]];
      const an = analyseRoute(coords, dist / (spd / 3.6), reports, ghats);
      setDirRoutes([{ coords, distance: dist, duration: dist / (spd / 3.6), ...an, id: 0, estimated: true }]);
      setDirPick(0);
      setDirErr((p) => (p ? `${p} ` : '') + 'Road server busy; showing estimated direct path.');
      if (map.current) map.current.fitBounds(L.latLngBounds(coords), { padding: [55, 55], maxZoom: 16 });
    } finally {
      setDirBusy(false);
    }
  };

  useEffect(() => {
    if (!dirOpen) return;
    if (dirMode !== 'ambulance' && !dirDestKey) return;
    if (deviceLoc) {
      computeDirections(dirDestKey, dirMode, deviceLoc, dirAmbId);
    } else {
      locateDevice({
        fly: false,
        onLocated: (fresh) => computeDirections(dirDestKey, dirMode, fresh, dirAmbId),
      });
      computeDirections(dirDestKey, dirMode, { lat: CENTER[0], lon: CENTER[1], fallback: true }, dirAmbId);
    }
  }, [dirOpen, dirDestKey, dirMode, dirAmbId]);

  const toggleDirPanel = (forceMode) => {
    if (forceMode) {
      setAiOpen(false);
      setDirMode(forceMode);
      setDirOpen(true);
      if (forceMode !== 'ambulance' && !dirDestKey && dirDestinations.length) setDirDestKey(dirDestinations[0].key);
      return;
    }
    const next = !dirOpen;
    if (next) {
      setAiOpen(false);
      if (dirMode !== 'ambulance' && !dirDestKey && dirDestinations.length) setDirDestKey(dirDestinations[0].key);
    }
    setDirOpen(next);
  };

  // device location marker + accuracy ring
  useEffect(() => {
    const g = groups.current.device;
    if (!g) return;
    g.clearLayers();
    if (!deviceLoc) return;
    const fmtDist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`);
    const nearGhat = ghats.length ? nearest(deviceLoc, ghats, 1)[0] : null;
    const nearHosp = hospitals.length ? nearest(deviceLoc, hospitals, 1)[0] : null;
    L.circle([deviceLoc.lat, deviceLoc.lon], {
      radius: Math.min(500, Math.max(15, deviceLoc.accuracy || 30)),
      color: '#0A6B3A',
      weight: 1.5,
      fillColor: '#0A6B3A',
      fillOpacity: 0.12,
    }).addTo(g);
    const icon = L.divIcon({
      className: '',
      html: '<div class="device-loc-pin"><span /></div>',
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    });
    const popup = `<b>Your device location</b><br>${deviceLoc.lat.toFixed(5)}, ${deviceLoc.lon.toFixed(5)} (±${Math.round(deviceLoc.accuracy)} m)` +
      (nearGhat ? `<br>Nearest ghat: <b>${esc(nearGhat.name)}</b> (${fmtDist(nearGhat._d)})` : '') +
      (nearHosp ? `<br>Nearest hospital: <b>${esc(nearHosp.name)}</b> (${fmtDist(nearHosp._d)})` : '');
    L.marker([deviceLoc.lat, deviceLoc.lon], { icon, zIndexOffset: 1200 })
      .bindTooltip('Your device location')
      .bindPopup(popup)
      .addTo(g);
  }, [deviceLoc, ghats, hospitals]);

  useEffect(() => {
    const pts = fitPoints?.filter(Boolean);
    if (pts?.length) map.current.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 17 });
  }, [fitKey]);

  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : wrap.current.requestFullscreen?.());
  const search = async (e) => {
    e.preventDefault();
    const s = q.trim().toLowerCase(); if (!s) return;
    const local = [...ghats.map((x) => ({ ...x, t: 'Ghat' })), ...feats.map((x) => ({ ...x, t: KIND[x.k]?.[2] || x.k }))].filter((x) => x.name.toLowerCase().includes(s)).slice(0, 6)
      .map((x) => ({ label: `${x.name} (${x.t})`, lat: x.lat, lon: x.lon }));
    setResults(local);
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&viewbox=81.60,17.20,81.95,16.85&bounded=1&q=${encodeURIComponent(q)}`);
      const j = await r.json();
      setResults([...local, ...j.map((x) => ({ label: x.display_name, lat: +x.lat, lon: +x.lon }))]);
    } catch {}
  };
  const go = (r) => { map.current.flyTo([r.lat, r.lon], 17); setResults([]); };

  return (
    <div className="mapwrap" ref={wrap}>
      <div ref={el} className="map" />
      <div className="map-overlay-top">
        <form className="mapsearch" onSubmit={search}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ghat, hospital, place…" />
          <button type="submit">🔍</button>
          {results.length > 0 && <ul>{results.map((r, i) => <li key={i} onClick={() => go(r)}>{r.label}</li>)}</ul>}
        </form>
        <div className="mapbtns">
          <div className="row wrap" style={{ gap: 6, justifyContent: 'flex-end' }}>
            <button
              type="button"
              className={`map-locate-btn ${deviceLoc ? 'is-active' : ''}`}
              onClick={() => locateDevice({ fly: true, onLocated: (fresh) => aiOpen && queryNearbyAi(aiQ, fresh) })}
              title="Locate my device on the map"
              aria-label="Locate my device on the map"
            >
              <HugeiconsIcon icon={Location01Icon} size={15} strokeWidth={2.2} />
              <span>{locating ? 'Locating…' : 'My Location'}</span>
            </button>
            <button
              type="button"
              className={`map-locate-btn ${dirOpen && dirMode !== 'ambulance' ? 'is-active' : ''}`}
              onClick={() => toggleDirPanel(dirOpen && dirMode === 'ambulance' ? 'drive' : undefined)}
              title="Best vehicle or walking route from your location to parking or ghats"
              aria-label="Best Route Directions"
            >
              <HugeiconsIcon icon={Car01Icon} size={15} strokeWidth={2.2} />
              <span>Directions</span>
            </button>
            <button
              type="button"
              className={`map-locate-btn map-amb-btn ${dirOpen && dirMode === 'ambulance' ? 'is-active' : ''}`}
              onClick={() => toggleDirPanel('ambulance')}
              title="Best route for nearest ambulance to reach your device location"
              aria-label="Ambulance to My Location"
            >
              <HugeiconsIcon icon={AmbulanceIcon} size={15} strokeWidth={2.2} />
              <span>Ambulance</span>
            </button>
            <button
              type="button"
              className={`map-locate-btn ${aiOpen ? 'is-active' : ''}`}
              onClick={toggleAiPanel}
              title="Ask AI how far nearby hospitals and services are"
              aria-label="AI Nearby Distances"
            >
              <HugeiconsIcon icon={Message01Icon} size={15} strokeWidth={2.2} />
              <span>AI Nearby</span>
            </button>
            <button type="button" onClick={fullscreen} title="Fullscreen">⛶</button>
            <button type="button" onClick={() => setPanel(!panel)} title="Layers">☰</button>
          </div>
          {panel && <div className="layerpanel">{LAYERS.filter(([k]) => showCameras || k !== 'cameras').map(([k, n]) => <label key={k}><input type="checkbox" checked={!!layers[k]} onChange={(e) => setLayers({ ...layers, [k]: e.target.checked })} /> {n}</label>)}</div>}
          {dirOpen && (
            <div className="map-ai-drawer">
              <div className="map-ai-head">
                <div>
                  <strong>{dirMode === 'ambulance' ? 'Ambulance → Your Location' : 'Best Route (Crowd & Traffic)'}</strong>
                  <small>
                    {dirOrigin && !dirOrigin.fallback
                      ? `${dirMode === 'ambulance' ? 'To' : 'From'} Your Device (${dirOrigin.lat.toFixed(4)}, ${dirOrigin.lon.toFixed(4)})`
                      : `${dirMode === 'ambulance' ? 'To' : 'From'} Rajahmundry Center · Click My Location for GPS`}
                  </small>
                </div>
                <button type="button" onClick={() => setDirOpen(false)} aria-label="Close directions">✕</button>
              </div>

              <div className="row wrap" style={{ gap: 6 }}>
                <button
                  type="button"
                  className={`map-mode-pill ${dirMode === 'drive' ? 'is-active' : ''}`}
                  onClick={() => setDirMode('drive')}
                >
                  🚗 Vehicle
                </button>
                <button
                  type="button"
                  className={`map-mode-pill ${dirMode === 'walk' ? 'is-active' : ''}`}
                  onClick={() => setDirMode('walk')}
                >
                  🚶 Walk
                </button>
                <button
                  type="button"
                  className={`map-mode-pill ${dirMode === 'ambulance' ? 'is-active' : ''}`}
                  onClick={() => setDirMode('ambulance')}
                >
                  🚑 Ambulance
                </button>
                <button
                  type="button"
                  className="map-mode-pill"
                  onClick={() => locateDevice({ fly: false, onLocated: (fresh) => computeDirections(dirDestKey, dirMode, fresh, dirAmbId) })}
                >
                  📍 GPS
                </button>
              </div>

              {dirMode === 'ambulance' ? (
                <select
                  value={dirAmbId}
                  onChange={(e) => setDirAmbId(e.target.value)}
                  style={{ width: '100%', fontSize: 12.5, padding: '6px 10px' }}
                >
                  {ambulances.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.call_sign} ({a.kind} · {a.status})
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={dirDestKey}
                  onChange={(e) => setDirDestKey(e.target.value)}
                  style={{ width: '100%', fontSize: 12.5, padding: '6px 10px' }}
                >
                  <option value="">Choose parking, ghat, or hospital…</option>
                  {['Parking Slots', 'Bathing Ghats', 'Hospitals & Medical', 'Help Centres'].map((grp) => {
                    const list = dirDestinations.filter((d) => d.group === grp);
                    if (!list.length) return null;
                    return (
                      <optgroup key={grp} label={grp}>
                        {list.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
                      </optgroup>
                    );
                  })}
                </select>
              )}

              {dirErr && <div className="muted" style={{ fontSize: 11.5 }}>{dirErr}</div>}
              {dirBusy && <div className="muted" style={{ fontSize: 12 }}>Finding best route avoiding crowd &amp; traffic…</div>}

              {dirRoutes.length > 0 && (
                <div className="map-ai-body">
                  {dirRoutes.map((r, i) => {
                    const crowdLvl = LEVELS[r.worstCrowd || 1];
                    const trInfo = TRAFFIC[r.worstTraffic || 'clear'];
                    return (
                      <button
                        key={r.id}
                        type="button"
                        className={`map-route-card ${i === dirPick ? 'is-selected' : ''}`}
                        onClick={() => setDirPick(i)}
                      >
                        <div className="row" style={{ justifyContent: 'space-between', width: '100%' }}>
                          <strong>{fmtDur(r.adjDuration)} <small className="muted">({fmtDist(r.distance)})</small></strong>
                          <span className={`tag ${i === 0 && !r.blocked ? 'ok' : r.blocked ? 'warn' : 'demo'}`}>
                            {r.blocked ? 'Blocked' : i === 0 ? 'Best Route' : `Alt #${i + 1}`}
                          </span>
                        </div>
                        {r.amb && (
                          <small style={{ color: '#0A6B3A', fontWeight: 600, marginTop: 2 }}>
                            🚑 {r.amb.call_sign} ({r.amb.kind}) → Your location
                          </small>
                        )}
                        <div className="row wrap" style={{ gap: 6, marginTop: 4, fontSize: 11 }}>
                          <span className="chip" style={{ background: trInfo.color }}>Traffic: {trInfo.label}</span>
                          <span className="chip" style={{ background: crowdLvl.color }}>Crowd: {crowdLvl.name}</span>
                          {r.estimated && <span className="tag demo">Estimated</span>}
                        </div>
                        {r.crowdZones?.length > 0 && (
                          <small className="muted" style={{ display: 'block', marginTop: 4 }}>
                            Near: {r.crowdZones.map((g) => g.name).join(', ')}
                          </small>
                        )}
                      </button>
                    );
                  })}
                  {dirMode === 'ambulance' && dirAmbAccess && (
                    <div className="note" style={{ margin: 0, fontSize: 11.5 }}>
                      Last-mile access: <b>{dirAmbAccess.name}</b> ({fmtDist(dirAmbAccess._d)} from you)
                    </div>
                  )}
                  {dirMode === 'ambulance' && (
                    <div className="row wrap" style={{ gap: 6 }}>
                      <a href="tel:108" className="map-call-btn">📞 Call 108 Ambulance</a>
                      <a href="tel:112" className="map-call-btn">📞 Call 112</a>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => { setDirRoutes([]); setDirDestKey(''); }}
                    style={{ fontSize: 12, padding: '5px 10px', alignSelf: 'flex-start' }}
                  >
                    Clear route
                  </button>
                </div>
              )}
            </div>
          )}
          {aiOpen && (
            <div className="map-ai-drawer">
              <div className="map-ai-head">
                <div>
                  <strong>AI Nearby Services</strong>
                  <small>
                    {deviceLoc
                      ? `GPS ${deviceLoc.lat.toFixed(4)}, ${deviceLoc.lon.toFixed(4)}`
                      : 'Waiting for device location…'}
                  </small>
                </div>
                <button type="button" onClick={() => setAiOpen(false)} aria-label="Close AI panel">✕</button>
              </div>

              <form
                className="map-ai-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  queryNearbyAi(aiQ);
                }}
              >
                <input
                  value={aiQ}
                  onChange={(e) => setAiQ(e.target.value)}
                  placeholder="Ask AI from your location (e.g. nearest hospital)…"
                />
                <button type="submit" className="primary" disabled={aiLoading}>
                  {aiLoading ? '…' : 'Ask'}
                </button>
              </form>

              {aiErr && <p className="err" style={{ margin: '6px 0', fontSize: 12 }}>{aiErr}</p>}
              {aiLoading && <p className="muted" style={{ margin: '6px 0', fontSize: 12 }}>Calculating distances for nearby services…</p>}

              {aiRes && (
                <div className="map-ai-body">
                  <div className="map-ai-reply">{aiRes.answer_native}</div>
                  {(aiRes.nearby_segments || []).length > 0 && (
                    <div className="map-ai-segs">
                      {aiRes.nearby_segments.map((grp) => (
                        <div key={grp.segment} className="map-ai-seg">
                          <b>{grp.segment}</b>
                          {grp.items.map((it) => (
                            <button
                              key={it.id}
                              type="button"
                              className="map-ai-item"
                              onClick={() => map.current?.flyTo([it.lat, it.lon], 17)}
                            >
                              <span>{it.name}</span>
                              <em>{it.dist_label} · ~{it.walk_min} min</em>
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="legend">
        {legend !== 'traffic' && <div><b>Crowd density</b>{[1, 2, 3, 4].map((l) => <span key={l}><i style={{ background: LEVELS[l].color }} />{LEVELS[l].name}</span>)}</div>}
        {legend !== 'crowd' && <div><b>Traffic</b> <em>DEMO DATA</em>{Object.entries(TRAFFIC).map(([k, v]) => <span key={k}><i style={{ background: v.color }} />{v.label}</span>)}</div>}
        {locErr && <div className="err">{locErr}</div>}
        {osmErr && <div className="err">{osmErr}</div>}
        <small>Map © OpenStreetMap contributors</small>
      </div>
    </div>
  );
}
