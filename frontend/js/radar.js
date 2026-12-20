/**
 * Aeroflow — Real-World Leaflet Map (Radar Tab)
 * ESRI Satellite / Hybrid / Dark / Street tiles with sector polygons and aircraft markers.
 * Realistic world map with Google Maps-quality satellite imagery.
 */

let _map = null;
let _sectorLayer = null;
let _aircraftLayer = null;
let _airportLayer = null;
let _sectorLayerVisible = true;
let _currentSectors = [];
let _activeTileLayers = [];
let _currentMapMode = 'satellite';

// SoCal / LAX bounding defaults
const MAP_CENTER = [33.94, -118.41];
const MAP_ZOOM   = 9;

// ── Tile sources ────────────────────────────────────────────────────────────
const TILE_SOURCES = {
  satellite: [
    {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      opts: { attribution: '© Esri, Maxar, Earthstar Geographics', maxZoom: 19, zIndex: 1 }
    }
  ],
  hybrid: [
    {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      opts: { attribution: '© Esri, Maxar © OpenStreetMap', maxZoom: 19, zIndex: 1 }
    },
    {
      // Transparent labels/roads layer on top of satellite
      url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}{r}.png',
      opts: { attribution: '', maxZoom: 19, subdomains: 'abcd', opacity: 0.85, zIndex: 2 }
    }
  ],
  dark: [
    {
      url: 'https://{s}.basemaps.cartocdn.com/dark_matter/{z}/{x}/{y}{r}.png',
      opts: { attribution: '© CartoDB © OpenStreetMap', maxZoom: 19, subdomains: 'abcd', zIndex: 1 }
    }
  ],
  street: [
    {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      opts: { attribution: '© Esri © OpenStreetMap contributors', maxZoom: 19, zIndex: 1 }
    }
  ],
  terrain: [
    {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      opts: { attribution: '© Esri © OpenStreetMap contributors', maxZoom: 19, zIndex: 1 }
    }
  ]
};

// ── Colour thresholds ────────────────────────────────────────────────────────
function getSectorColour(score) {
  if (score >= 70) return { fill: '#e84040', border: '#ff5555', opacity: 0.55 };
  if (score >= 38) return { fill: '#f5a623', border: '#ffbe4a', opacity: 0.38 };
  return               { fill: '#10c47f', border: '#1fffaa', opacity: 0.22 };
}

// ── Map mode switcher control ────────────────────────────────────────────────
function _buildLayerSwitcher() {
  const modes = [
    { id: 'satellite', label: '🛰 SAT' },
    { id: 'hybrid',    label: '🗺 HYBRID' },
    { id: 'dark',      label: '🌑 DARK' },
    { id: 'street',    label: '🏙 STREET' },
    { id: 'terrain',   label: '⛰ TERRAIN' },
  ];

  const container = document.createElement('div');
  container.id = 'map-layer-switcher';
  container.style.cssText = `
    position: absolute;
    top: 10px;
    right: 10px;
    z-index: 1000;
    display: flex;
    flex-direction: column;
    gap: 3px;
    pointer-events: all;
  `;

  modes.forEach(mode => {
    const btn = document.createElement('button');
    btn.id = `mls-${mode.id}`;
    btn.textContent = mode.label;
    btn.style.cssText = `
      font-family: 'JetBrains Mono', monospace;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.06em;
      padding: 5px 9px;
      border-radius: 4px;
      cursor: pointer;
      transition: all 0.15s ease;
      border: 1px solid rgba(45,179,216,0.35);
      background: rgba(10,15,24,0.82);
      color: #8ea8c0;
      backdrop-filter: blur(8px);
      white-space: nowrap;
      text-align: left;
    `;
    if (mode.id === _currentMapMode) {
      btn.style.background = 'rgba(45,179,216,0.22)';
      btn.style.color = '#2db3d8';
      btn.style.borderColor = '#2db3d8';
    }
    btn.onclick = () => setMapMode(mode.id);
    container.appendChild(btn);
  });

  document.getElementById('radarWrap').appendChild(container);
}

function _setActiveSwitcherBtn(modeId) {
  ['satellite','hybrid','dark','street','terrain'].forEach(id => {
    const btn = document.getElementById(`mls-${id}`);
    if (!btn) return;
    if (id === modeId) {
      btn.style.background = 'rgba(45,179,216,0.22)';
      btn.style.color = '#2db3d8';
      btn.style.borderColor = '#2db3d8';
    } else {
      btn.style.background = 'rgba(10,15,24,0.82)';
      btn.style.color = '#8ea8c0';
      btn.style.borderColor = 'rgba(45,179,216,0.35)';
    }
  });
}

function setMapMode(modeId) {
  if (!_map) return;
  // Remove all existing tile layers
  _activeTileLayers.forEach(l => _map.removeLayer(l));
  _activeTileLayers = [];

  const sources = TILE_SOURCES[modeId] || TILE_SOURCES.satellite;
  sources.forEach(src => {
    const layer = L.tileLayer(src.url, src.opts);
    layer.addTo(_map);
    _activeTileLayers.push(layer);
  });

  _currentMapMode = modeId;
  _setActiveSwitcherBtn(modeId);

  // Update satellite brightness for dark sectors visibility
  const mapEl = document.getElementById('aeroflow-map');
  if (!mapEl) return;
  const tilePanes = mapEl.querySelectorAll('.leaflet-tile-pane');
  tilePanes.forEach(p => {
    if (modeId === 'dark') {
      p.style.filter = 'brightness(0.85) contrast(1.05)';
    } else if (modeId === 'satellite' || modeId === 'hybrid') {
      p.style.filter = 'brightness(0.92) saturate(1.1)';
    } else {
      p.style.filter = '';
    }
  });
}

// ── Airport markers ──────────────────────────────────────────────────────────
function _drawAirports() {
  const airports = [
    { name: 'KLAX — Los Angeles Intl',        lat: 33.9425, lon: -118.4081 },
    { name: 'KSAN — San Diego Intl',          lat: 32.7336, lon: -117.1897 },
    { name: 'KBUR — Hollywood Burbank',       lat: 34.2007, lon: -118.3585 },
    { name: 'KONT — Ontario Intl',            lat: 34.0559, lon: -117.6012 },
    { name: 'KSNA — John Wayne / Orange Co.', lat: 33.6757, lon: -117.8682 },
    { name: 'KVNY — Van Nuys',                lat: 34.2098, lon: -118.4898 },
  ];

  const markers = airports.map(ap =>
    L.circleMarker([ap.lat, ap.lon], {
      radius: 6,
      fillColor: '#2db3d8',
      color: '#ffffff',
      weight: 1.5,
      fillOpacity: 0.95,
      opacity: 1,
      zIndexOffset: 500,
    })
    .bindTooltip(
      `<b style="font-family:JetBrains Mono,monospace;font-size:11px;color:#2db3d8">${ap.name}</b>`,
      { sticky: true, className: 'aero-tooltip' }
    )
  );

  _airportLayer = L.layerGroup(markers).addTo(_map);
}

// ── Main init ────────────────────────────────────────────────────────────────
function initMap(theme) {
  if (_map) return; // already initialised

  // Default to satellite for realistic view
  _currentMapMode = 'satellite';

  _map = L.map('aeroflow-map', {
    center: MAP_CENTER,
    zoom:   MAP_ZOOM,
    zoomControl: true,
    renderer: L.canvas({ tolerance: 5 }),
    attributionControl: true,
    zoomAnimationThreshold: 4,
  });

  // Load default tile mode (satellite)
  const sources = TILE_SOURCES[_currentMapMode];
  sources.forEach(src => {
    const layer = L.tileLayer(src.url, src.opts);
    layer.addTo(_map);
    _activeTileLayers.push(layer);
  });

  // Draw airports
  _drawAirports();

  // Build layer switcher UI
  _buildLayerSwitcher();

  // Scale control
  L.control.scale({ metric: false, imperial: true, position: 'bottomright' }).addTo(_map);

  // Listen to mouse move for coord display
  _map.on('mousemove', e => {
    const el = document.getElementById('radar-coord');
    if (el) el.textContent = `LAT ${e.latlng.lat.toFixed(4)}  LON ${e.latlng.lng.toFixed(4)}`;
  });
}

function renderSectors(sectors) {
  _currentSectors = sectors;
  if (!_map) return;

  if (_sectorLayer) { _map.removeLayer(_sectorLayer); _sectorLayer = null; }

  const LAT_STEP = 0.15;
  const LON_STEP = 0.20;

  const layers = [];

  sectors.forEach(s => {
    const lat = s.lat_center;
    const lon = s.lon_center;
    const { fill, border, opacity } = getSectorColour(s.congestion_score);

    // Draw a rectangle matching the grid cell
    const bounds = [
      [lat - LAT_STEP / 2, lon - LON_STEP / 2],
      [lat + LAT_STEP / 2, lon + LON_STEP / 2],
    ];

    const rect = L.rectangle(bounds, {
      color: border,
      weight: 1,
      fillColor: fill,
      fillOpacity: opacity,
      interactive: true,
    });

    const popupContent = buildSectorPopup(s);

    rect.bindTooltip(
      `<span style="font-family:JetBrains Mono,monospace;font-size:11px;font-weight:500;color:${fill}">${s.sector_id}</span>` +
      `<br><span style="font-size:10px;font-family:JetBrains Mono,monospace">Score: ${s.congestion_score} · ${s.congestion_level}</span>`,
      { sticky: true, className: 'aero-tooltip' }
    );

    rect.on('click', () => {
      showSectorDetail(s);
      rect.bindPopup(popupContent, { maxWidth: 280, className: 'aero-popup' }).openPopup();
    });

    layers.push(rect);
  });

  _sectorLayer = L.layerGroup(layers).addTo(_map);
}

function renderAircraftLayer(sectors) {
  if (!_map) return;
  if (_aircraftLayer) { _map.removeLayer(_aircraftLayer); _aircraftLayer = null; }

  // Show sample flight markers (1 per sector with flights)
  const markers = [];
  const seen = new Set();

  sectors.filter(s => s.congestion_level === 'SEVERE' || s.congestion_level === 'MODERATE').forEach(s => {
    if (!s.flight_sample) return;
    s.flight_sample.slice(0, 2).forEach(fl => {
      if (!fl || seen.has(fl)) return;
      seen.add(fl);
      const jitter = [(Math.random() - 0.5) * 0.06, (Math.random() - 0.5) * 0.08];
      const m = L.circleMarker([s.lat_center + jitter[0], s.lon_center + jitter[1]], {
        radius: 3,
        fillColor: '#f5a623',
        color: '#c07800',
        weight: 1,
        fillOpacity: 0.85,
      }).bindTooltip(
        `<span style="font-family:JetBrains Mono,monospace;font-size:11px">${fl}</span>`,
        { sticky: true }
      );
      markers.push(m);
    });
  });

  _aircraftLayer = L.layerGroup(markers).addTo(_map);
}

function buildSectorPopup(s) {
  const { fill } = getSectorColour(s.congestion_score);
  return `
    <div style="font-family:'JetBrains Mono',monospace;font-size:11px;line-height:1.7;">
      <div style="font-weight:700;font-size:12px;color:${fill};margin-bottom:6px">${s.sector_id} · ${s.alt_stratum}</div>
      <div><span style="color:#8ea8c0">Score</span> <span style="float:right;color:${fill}">${s.congestion_score}</span></div>
      <div><span style="color:#8ea8c0">Level</span> <span style="float:right">${s.congestion_level}</span></div>
      <div><span style="color:#8ea8c0">Aircraft</span> <span style="float:right">${s.aircraft_count}</span></div>
      <div><span style="color:#8ea8c0">Avg Speed</span> <span style="float:right">${s.avg_mph?.toFixed(0)} mph</span></div>
      <div><span style="color:#8ea8c0">Holding Prob</span> <span style="float:right">${s.holding_prob}%</span></div>
    </div>`;
}

function showSectorDetail(s) {
  const el = document.getElementById('sector-detail-body');
  if (!el) return;
  const tag = document.getElementById('selected-sector-tag');
  if (tag) { tag.textContent = s.sector_id; tag.className = 'panel-badge ' + (s.congestion_level === 'SEVERE' ? 'red' : s.congestion_level === 'MODERATE' ? 'amber' : 'green'); }

  const rows = [
    ['Sector ID',   s.sector_id],
    ['Altitude Band', s.alt_stratum],
    ['Aircraft Count', s.aircraft_count],
    ['Congestion Score', s.congestion_score + ' / 100'],
    ['Risk Level', s.congestion_level],
    ['Avg Speed', s.avg_mph?.toFixed(1) + ' mph'],
    ['Speed Variance', '±' + s.speed_std?.toFixed(1) + ' mph'],
    ['Avg Altitude', s.avg_alt?.toFixed(0) + ' ft'],
    ['Holding Delay', s.holding_prob + '%'],
    ['Center Lat', s.lat_center],
    ['Center Lon', s.lon_center],
  ];

  el.innerHTML = rows.map(([k, v]) => `
    <div class="sector-detail-row">
      <span class="sector-detail-key">${k}</span>
      <span class="sector-detail-val">${v}</span>
    </div>`).join('') + (s.flight_sample?.length ? `
    <div class="sector-detail-row" style="flex-direction:column; gap:4px;">
      <span class="sector-detail-key">Sample Flights</span>
      <span style="font-family:var(--font-mono);font-size:0.65rem;color:var(--cyan)">${s.flight_sample.join('  ')}</span>
    </div>` : '');
}

// ── Public API called from app.js ──────────────────────────────────────────
function initRadar(sectors, theme) {
  initMap(theme || document.documentElement.getAttribute('data-theme') || 'dark');
  renderSectors(sectors);
  renderAircraftLayer(sectors);
}

function applyRadarFilter() {
  if (!_currentSectors.length) return;
  const stratum = document.getElementById('radar-stratum')?.value || '';
  const filtered = stratum ? _currentSectors.filter(s => s.alt_stratum === stratum) : _currentSectors;
  const el = document.getElementById('radar-count');
  if (el) el.textContent = filtered.length + ' Sectors';
  renderSectors(filtered);
}

function mapZoomIn()  { if (_map) _map.zoomIn(); }
function mapZoomOut() { if (_map) _map.zoomOut(); }
function mapReset()   { if (_map) _map.setView(MAP_CENTER, MAP_ZOOM); }

function toggleSectorLayer() {
  if (!_map || !_sectorLayer) return;
  if (_sectorLayerVisible) {
    _map.removeLayer(_sectorLayer);
    _sectorLayerVisible = false;
    const btn = document.getElementById('toggle-sectors-btn');
    if (btn) btn.textContent = 'SHOW SECTORS';
  } else {
    _sectorLayer.addTo(_map);
    _sectorLayerVisible = true;
    const btn = document.getElementById('toggle-sectors-btn');
    if (btn) btn.textContent = 'TOGGLE SECTORS';
  }
}

function setMapTheme(theme) {
  // Theme toggle now maps to map modes:
  // light → street view, dark → keep satellite (preferred ATC view)
  // Directly switching with setMapMode keeps all tile logic consistent.
  // No action needed — satellite mode works in both themes.
  // Optionally: setMapMode(theme === 'light' ? 'street' : 'dark');
}

function invalidateMap() {
  if (_map) setTimeout(() => _map.invalidateSize(), 80);
}
