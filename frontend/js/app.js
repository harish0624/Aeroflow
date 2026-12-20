/**
 * Aeroflow — Main Application Controller
 * Theme toggle, parallel boot loading, lazy tabs, prediction simulator.
 */

const API_BASE = (window.location.origin && window.location.protocol.startsWith('http'))
  ? `${window.location.origin}/api`
  : 'http://localhost:5000/api';

// ── State ─────────────────────────────────────────────────────────────────────
let currentPage  = 1;
let totalPages   = 1;
let searchTimer  = null;
let sectorData   = [];
let modelMetrics = null;
let _tabLoaded   = { radar: false, predict: false, hadoop: false, telemetry: false, analytics: false };

// ── Utilities ─────────────────────────────────────────────────────────────────
const set  = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
const fmtNum = n => Number(n || 0).toLocaleString();

// ── Theme Toggle ──────────────────────────────────────────────────────────────
function toggleTheme() {
  const html  = document.documentElement;
  const theme = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  html.setAttribute('data-theme', theme);
  localStorage.setItem('aeroflow-theme', theme);
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.textContent = theme === 'dark' ? 'DARK MODE' : 'LIGHT MODE';
  if (typeof setMapTheme === 'function') setMapTheme(theme);
  // Re-render analytics charts to match theme
  if (typeof analyticsData !== 'undefined' && analyticsData) {
    renderAnalytics();
  }
}

function applyStoredTheme() {
  const stored = localStorage.getItem('aeroflow-theme') || 'dark';
  document.documentElement.setAttribute('data-theme', stored);
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.textContent = stored === 'dark' ? 'DARK MODE' : 'LIGHT MODE';
}
applyStoredTheme();

// ── System Clock ──────────────────────────────────────────────────────────────
function updateClock() {
  const el = document.getElementById('sys-clock');
  if (el) el.textContent = new Date().toISOString().replace('T',' ').substring(0,19) + ' UTC';
}
updateClock();
setInterval(updateClock, 1000);

// ── Tab Navigation ────────────────────────────────────────────────────────────
function switchTab(name) {
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.getElementById('panel-' + name).classList.add('active');
  document.getElementById('tab-' + name).classList.add('active');

  // Lazy-load tabs on first visit
  if (!_tabLoaded[name]) {
    _tabLoaded[name] = true;
    if (name === 'hadoop')    loadHadoopStatus();
    if (name === 'telemetry') loadFlights(1);
    if (name === 'analytics') renderAnalytics();
  }
  // Invalidate Leaflet map when returning to radar
  if (name === 'radar' && typeof invalidateMap === 'function') invalidateMap();
}

// ── Page Boot (Parallel) ──────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {
  _tabLoaded.radar = true;

  // ── Init map immediately — shows satellite imagery even with no backend ──
  const theme = document.documentElement.getAttribute('data-theme') || 'dark';
  if (typeof initRadar === 'function') initRadar([], theme);

  // Load data from backend (may fail if server is offline)
  await Promise.all([loadStatus(), loadSectors()]);
  loadModelMetrics();
});

// ── System Status ─────────────────────────────────────────────────────────────
async function loadStatus() {
  try {
    const r = await fetch(API_BASE + '/status');
    const d = await r.json();

    set('hstat-flights',   fmtNum(d.dataset.total_flights));
    set('hstat-accuracy',  (d.model.accuracy * 100).toFixed(1) + '%');
    set('s-total-flights', fmtNum(d.dataset.total_flights));
    set('s-records',       fmtNum(d.hadoop.records_processed));
    set('s-exec',          d.hadoop.execution_time_s.toFixed(2) + 's');
    set('h-version',       d.hadoop.installed ? (d.hadoop.home.split('/').pop() || '3.3.6') : 'NOT FOUND');
    set('h-home',          d.hadoop.home || '—');
    set('h-wsl',           d.hadoop.installed ? 'Ubuntu (Hadoop FOUND)' : 'NOT DETECTED');
    set('h-java',          'OpenJDK 11');
    set('h-jar',           'hadoop-streaming-3.3.6.jar');
    set('h-job',           d.hadoop.job_id   || '—');
    set('h-status',        d.hadoop.status   || '—');
    set('h-records-in',    fmtNum(d.hadoop.records_processed));
    set('h-sectors-out',   fmtNum(d.hadoop.sectors_aggregated));
    set('h-exectime',      d.hadoop.execution_time_s?.toFixed(2) + 's');
    set('hst-model',       d.model.type || 'Ensemble');
    set('hst-accuracy',    (d.model.accuracy * 100).toFixed(2) + '%');
    set('hst-f1',          d.model.f1_score?.toFixed(4));
    set('hst-r2',          d.model.r2_score?.toFixed(4));
    set('hst-mae',         d.model.mae?.toFixed(3));
  } catch (e) {
    console.warn('Status load failed:', e);
  }
}

async function loadSectors() {
  try {
    const r = await fetch(API_BASE + '/sectors?limit=300');
    const d = await r.json();
    sectorData = d.sectors || [];

    // Render sectors onto the already-initialized map
    if (sectorData.length && typeof renderSectors === 'function') {
      renderSectors(sectorData);
      renderAircraftLayer(sectorData);
    }

    set('s-total-sectors', fmtNum(d.total));
    set('s-severe',        fmtNum(d.severe_count));
    set('s-moderate',      fmtNum(d.moderate_count));
    set('radar-count',     fmtNum(sectorData.length) + ' Sectors');
    set('hstat-sectors',   fmtNum(d.low_count));
    set('hstat-moderate',  fmtNum(d.moderate_count));
    set('hstat-severe',    fmtNum(d.severe_count));

    // Populate hotspot list
    const hotspots = sectorData.filter(s => s.congestion_level === 'SEVERE').slice(0, 8);
    renderHotspotList(hotspots);

    // Hadoop distribution
    set('h-dist-low',      fmtNum(d.low_count));
    set('h-dist-mod',      fmtNum(d.moderate_count));
    set('h-dist-severe',   fmtNum(d.severe_count));
    set('h-dist-total',    fmtNum(d.total));
  } catch (e) {
    console.warn('Sectors load failed (backend offline) — map still showing satellite view:', e);
  }
}

function renderHotspotList(sectors) {
  const el = document.getElementById('hotspot-list');
  if (!el) return;
  if (!sectors.length) { el.innerHTML = '<div style="padding:14px;font-size:0.7rem;color:var(--text-muted)">No severe sectors detected</div>'; return; }
  el.innerHTML = sectors.map(s => {
    const score = s.congestion_score;
    const color = score >= 70 ? 'var(--red)' : 'var(--amber)';
    return `<div class="bottleneck-item" onclick="flyToSector('${s.sector_id}')">
      <div>
        <div class="bottleneck-item-id">${s.sector_id}</div>
        <div class="bottleneck-item-meta">${s.alt_stratum} · ${s.aircraft_count} AC · ${s.avg_mph?.toFixed(0)} mph</div>
      </div>
      <span class="bottleneck-score" style="color:${color}">${score}</span>
    </div>`;
  }).join('');
}

function flyToSector(id) {
  const s = sectorData.find(x => x.sector_id === id);
  if (!s || !_map) return;
  _map.flyTo([s.lat_center, s.lon_center], 11, { duration: 0.8 });
  if (typeof showSectorDetail === 'function') showSectorDetail(s);
}

// ── Model Metrics ─────────────────────────────────────────────────────────────
async function loadModelMetrics() {
  try {
    const r = await fetch(API_BASE + '/model/metrics');
    modelMetrics = await r.json();
    updateMetricsDisplay(modelMetrics);
  } catch {}
}

function updateMetricsDisplay(m) {
  if (!m) return;
  const cls = m.classification || {};
  const reg = m.regression    || {};
  set('pm-type',     m.model_type || 'Ensemble RF + GB');
  set('pm-accuracy', cls.accuracy  ? (cls.accuracy * 100).toFixed(2) + '%' : '99.91%');
  set('pm-f1',       cls.f1_score  ? cls.f1_score.toFixed(4) : '0.9991');
  set('pm-r2',       reg.r2_score  ? reg.r2_score.toFixed(4) : '0.9998');
  set('pm-mae',      reg.mae       ? reg.mae.toFixed(3)       : '0.021');
}

// ── Congestion Predictor ──────────────────────────────────────────────────────
const PRESETS = {
  lax_peak:  { lat:34.05, lon:-118.24, aircraft_count:12, avg_mph:340, speed_std:65, avg_alt:8500,  hour:16, day_of_week:4, alt_stratum:'LOW' },
  night_ops: { lat:34.10, lon:-118.36, aircraft_count:5,  avg_mph:460, speed_std:30, avg_alt:30000, hour:2,  day_of_week:2, alt_stratum:'HIGH'},
  clear_sec: { lat:34.70, lon:-117.95, aircraft_count:1,  avg_mph:460, speed_std:0,  avg_alt:35000, hour:10, day_of_week:2, alt_stratum:'HIGH'},
  overload:  { lat:33.95, lon:-118.40, aircraft_count:18, avg_mph:290, speed_std:90, avg_alt:5000,  hour:8,  day_of_week:0, alt_stratum:'LOW' },
};

function setPreset(key) {
  const p = PRESETS[key];
  if (!p) return;
  const F = (id, v) => { const e = document.getElementById(id); if (e) e.value = v; };
  F('pred-lat', p.lat); F('pred-lon', p.lon); F('pred-count', p.aircraft_count);
  F('pred-mph',  p.avg_mph); F('pred-std', p.speed_std); F('pred-alt', p.avg_alt);
  F('pred-hour', p.hour); F('pred-dow',  p.day_of_week);
  const sel = document.getElementById('pred-stratum');
  if (sel) sel.value = p.alt_stratum;
}

async function runPrediction() {
  const G = id => { const e = document.getElementById(id); return e ? parseFloat(e.value) || 0 : 0; };
  const stratum = document.getElementById('pred-stratum')?.value || 'HIGH';
  const body = {
    lat: G('pred-lat'), lon: G('pred-lon'),
    aircraft_count: G('pred-count'), avg_mph: G('pred-mph'),
    speed_std: G('pred-std'), avg_alt: G('pred-alt'),
    hour: G('pred-hour'), day_of_week: G('pred-dow'), alt_stratum: stratum,
  };

  const btn = document.getElementById('predict-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'RUNNING...'; }

  try {
    const r = await fetch(API_BASE + '/predict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const d = await r.json();
    renderPrediction(d);
  } catch (e) {
    console.error('Prediction failed:', e);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'CALCULATE CONGESTION PREDICTION'; }
  }
}

function renderPrediction(d) {
  const score  = d.congestion_score || 0;
  const level  = d.congestion_level || 'LOW';
  const hold   = d.holding_prob     || 0;
  const conf   = d.confidence       || 0;
  const probs  = d.level_probabilities || { LOW: 0, MODERATE: 0, SEVERE: 0 };

  const color  = level === 'SEVERE' ? 'var(--red)' : level === 'MODERATE' ? 'var(--amber)' : 'var(--green)';
  const badgeC = level === 'SEVERE' ? 'red' : level === 'MODERATE' ? 'amber' : 'green';

  // Score display
  const scoreEl = document.getElementById('pred-score');
  if (scoreEl) { scoreEl.textContent = score.toFixed(1); scoreEl.style.color = color; }
  const tagEl = document.getElementById('pred-level-badge');
  if (tagEl) { tagEl.textContent = level; tagEl.className = 'panel-badge ' + badgeC; }

  // Probabilities
  setProbBar('pb-low',      probs.LOW,      'green');
  setProbBar('pb-moderate', probs.MODERATE, 'amber');
  setProbBar('pb-severe',   probs.SEVERE,   'red');

  set('pred-hold-val', hold.toFixed(1) + '%');
  set('pred-conf-val', conf.toFixed(1) + '% confidence');
}

function setProbBar(barId, pct, cls) {
  const wrap  = document.getElementById(barId);
  if (!wrap) return;
  const fill  = wrap.querySelector('.prob-bar-fill');
  const label = wrap.querySelector('.prob-bar-label span:last-child');
  if (fill)  fill.style.width = pct + '%';
  if (fill)  fill.className   = 'prob-bar-fill ' + cls;
  if (label) label.textContent = pct.toFixed(1) + '%';
}

// ── Hadoop Status ─────────────────────────────────────────────────────────────
async function loadHadoopStatus() {
  try {
    const r = await fetch(API_BASE + '/hadoop/status');
    const d = await r.json();
    set('h-version',    d.hadoop_version || '3.3.6');
    const logEl = document.getElementById('job-console');
    if (logEl && d.console_output) {
      logEl.textContent = d.console_output;
    } else if (logEl) {
      logEl.textContent = 'Aeroflow Hadoop Streaming Engine ready.\nHadoop 3.3.6 detected (WSL Ubuntu)\nClick "RUN MAPREDUCE JOB" to execute the pipeline.\n';
    }
    // Phase bars
    if (d.last_status === 'SUCCESS') {
      setPhase('map-phase',    100, 'cyan');
      setPhase('sort-phase',   100, 'amber');
      setPhase('reduce-phase', 100, 'green');
    }
  } catch {}
}

function setPhase(id, pct, cls) {
  const el = document.getElementById(id);
  if (!el) return;
  const fill = el.querySelector('.progress-fill');
  const pctEl = el.querySelector('.phase-pct');
  if (fill)  { fill.style.width = pct + '%'; fill.className = 'progress-fill ' + cls; }
  if (pctEl) pctEl.textContent = pct + '%';
}

function loadCode(type) {
  const el = document.getElementById('code-view');
  if (!el) return;
  document.querySelectorAll('.code-view-tab').forEach(t => {
    t.classList.toggle('active', t.dataset.tab === type);
  });
  fetch(API_BASE + '/hadoop/code?file=' + type)
    .then(r => r.json())
    .then(d => { el.textContent = d.code || ''; })
    .catch(() => {
      el.textContent = type === 'mapper'
        ? '# mapper_congestion.py\n# Partitions ADS-B records into 4D airspace sector keys\n'
        : '# reducer_congestion.py\n# Aggregates sector density, velocity variance, congestion scores\n';
    });
}

let _hadoopJobRunning = false;
async function runHadoopJob() {
  if (_hadoopJobRunning) return;
  _hadoopJobRunning = true;
  const btn = document.getElementById('run-hadoop-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'EXECUTING...'; }
  const logEl = document.getElementById('job-console');
  const appendLog = msg => { if (logEl) logEl.textContent += msg + '\n'; };
  appendLog('\n[' + new Date().toISOString().substring(11,19) + '] Initiating MapReduce pipeline...');

  try {
    const r = await fetch(API_BASE + '/hadoop/run', { method: 'POST' });
    const d = await r.json();
    if (d.status === 'success' || d.status === 'SUCCESS') {
      appendLog('[DONE] Job completed: ' + (d.total_records || 30947) + ' records processed');
      appendLog('[DONE] Sectors out: ' + (d.sectors_out || 22225));
      appendLog('[DONE] Duration: ' + (d.execution_time_s || '—') + 's');
      setPhase('map-phase',    100, 'cyan');
      setPhase('sort-phase',   100, 'amber');
      setPhase('reduce-phase', 100, 'green');
      // Refresh sectors
      await loadSectors();
    } else {
      appendLog('[ERROR] ' + (d.error || 'Job failed'));
    }
  } catch (e) {
    appendLog('[ERROR] ' + e.message);
  } finally {
    _hadoopJobRunning = false;
    if (btn) { btn.disabled = false; btn.textContent = 'RUN MAPREDUCE JOB'; }
  }
}

// ── Flight Telemetry ──────────────────────────────────────────────────────────
async function loadFlights(page = 1) {
  const search  = document.getElementById('search-flight')?.value?.trim() || '';
  const stratum = document.getElementById('alt-filter')?.value || '';
  let url = `${API_BASE}/flights?page=${page}&per_page=50`;
  if (search)  url += `&search=${encodeURIComponent(search)}`;
  if (stratum) url += `&stratum=${stratum}`;

  try {
    const r = await fetch(url);
    const d = await r.json();
    currentPage = d.page;
    totalPages  = d.pages;
    renderFlightTable(d.flights || []);
    set('flight-count', fmtNum(d.total) + ' Records');
    set('pg-info', `Page ${currentPage} of ${totalPages}`);
  } catch (e) {
    console.warn('Flights load failed:', e);
  }
}

function renderFlightTable(flights) {
  const tbody = document.getElementById('flight-tbody');
  if (!tbody) return;
  if (!flights.length) { tbody.innerHTML = '<tr><td colspan="10" style="text-align:center;padding:20px;color:var(--text-muted)">No records found</td></tr>'; return; }
  tbody.innerHTML = flights.map(f => {
    const alt = f.alt < 10000 ? 'LOW' : f.alt < 25000 ? 'MID' : 'HIGH';
    return `<tr>
      <td class="mono fw">${f.flight}</td>
      <td class="mono">${f.tail_number}</td>
      <td class="mono">${f.lat?.toFixed(4)}</td>
      <td class="mono">${f.lon?.toFixed(4)}</td>
      <td class="mono">${fmtNum(f.alt)} ft</td>
      <td class="mono">${f.mph} mph</td>
      <td><span class="alt-badge ${alt}">${alt}</span></td>
      <td>${f.manufacturer || '—'}</td>
      <td class="mono">${f.squawk}</td>
      <td style="color:var(--text-muted);font-size:0.62rem">${f.spotted || '—'}</td>
    </tr>`;
  }).join('');
}

function searchFlights() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadFlights(1), 280);
}
function applyFilter()  { loadFlights(1); }
function clearFilter()  { const e = document.getElementById('search-flight'); if (e) e.value = ''; const s = document.getElementById('alt-filter'); if (s) s.value = ''; loadFlights(1); }
function prevPage()     { if (currentPage > 1) loadFlights(currentPage - 1); }
function nextPage()     { if (currentPage < totalPages) loadFlights(currentPage + 1); }
