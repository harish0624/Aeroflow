/**
 * Aeroflow — Airspace Analytics Charts
 * Canvas-based charts for hourly traffic, carrier distribution,
 * speed profiles, and altitude stratification.
 */

let analyticsData = null;

async function renderAnalytics() {
  if (!analyticsData) {
    try {
      const r = await fetch("http://localhost:5000/api/analytics");
      analyticsData = await r.json();
    } catch (e) {
      console.warn("Analytics load failed:", e);
      return;
    }
  }

  const d = analyticsData;

  // Summary from status
  const el = id => document.getElementById(id);
  if (el("a-peak-hour"))  el("a-peak-hour").textContent  = (d.peak_hour < 12 ? d.peak_hour + ":00" : d.peak_hour + ":00");
  if (el("a-peak-count")) el("a-peak-count").textContent = fmtNum(d.peak_hour_count);
  if (el("a-severe"))     el("a-severe").textContent     = fmtNum(d.severe_sectors_count);
  if (el("a-moderate"))   el("a-moderate").textContent   = fmtNum(d.moderate_sectors_count);

  renderHourlyChart(d.hourly_traffic);
  renderCarrierChart(d.top_carriers);
  renderSpeedChart(d.speed_distribution);
  renderAltChart(d.altitude_distribution);
  renderManufacturers(d.top_manufacturers);
}

// ─── Hourly Traffic Chart ────────────────────────────────────────────────────────
function renderHourlyChart(data) {
  const canvas = document.getElementById("hourlyChart");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const W = canvas.offsetWidth || 600;
  const H = 200;
  canvas.width  = W;
  canvas.height = H;

  const PAD = { top: 16, right: 16, bottom: 28, left: 44 };
  const chartW = W - PAD.left - PAD.right;
  const chartH = H - PAD.top  - PAD.bottom;

  ctx.fillStyle = "#0d1520";
  ctx.fillRect(0, 0, W, H);

  const values = data.map(d => d.count);
  const maxVal = Math.max(...values) || 1;

  const barW = chartW / 24 - 2;

  values.forEach((v, i) => {
    const x  = PAD.left + (i / 24) * chartW + 1;
    const bh = (v / maxVal) * chartH;
    const y  = PAD.top + chartH - bh;

    // Color based on hour (peak = amber)
    const isPeak = v === maxVal;
    const base = i >= 7 && i <= 22 ? "rgba(45, 179, 216," : "rgba(30, 60, 90,";
    ctx.fillStyle = isPeak ? "rgba(245, 166, 35, 0.85)" : base + "0.7)";
    ctx.fillRect(x, y, barW, bh);
  });

  // Gridlines
  ctx.strokeStyle = "rgba(37, 58, 80, 0.6)";
  ctx.lineWidth   = 0.5;
  ctx.setLineDash([3, 5]);
  for (let g = 1; g <= 4; g++) {
    const gy = PAD.top + (chartH * g / 4);
    ctx.beginPath();
    ctx.moveTo(PAD.left, gy);
    ctx.lineTo(W - PAD.right, gy);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // X axis labels
  ctx.fillStyle  = "#4a6478";
  ctx.font       = "9px 'Space Mono', monospace";
  ctx.textAlign  = "center";
  [0, 6, 12, 18, 23].forEach(h => {
    const x = PAD.left + (h / 24) * chartW + barW / 2;
    ctx.fillText(h + ":00", x, H - 10);
  });

  // Y axis
  ctx.textAlign = "right";
  ctx.fillStyle = "#4a6478";
  ctx.fillText(maxVal, PAD.left - 4, PAD.top + 10);
  ctx.fillText("0", PAD.left - 4, PAD.top + chartH);
}

// ─── Carrier Chart ────────────────────────────────────────────────────────────────
function renderCarrierChart(data) {
  const canvas = document.getElementById("carrierChart");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const W = canvas.offsetWidth || 600;
  const H = 200;
  canvas.width  = W;
  canvas.height = H;

  ctx.fillStyle = "#0d1520";
  ctx.fillRect(0, 0, W, H);

  const PAD = { top: 16, right: 16, bottom: 28, left: 54 };
  const chartW = W - PAD.left - PAD.right;
  const chartH = H - PAD.top  - PAD.bottom;

  const top = (data || []).slice(0, 10);
  const maxVal = Math.max(...top.map(d => d.count)) || 1;
  const barH   = (chartH / top.length) - 4;

  const PALETTE = [
    "rgba(45,179,216,", "rgba(16,196,127,", "rgba(245,166,35,",
    "rgba(56,189,248,", "rgba(20,184,166,", "rgba(220,100,60,",
    "rgba(72,150,200,", "rgba(200,170,60,", "rgba(90,180,160,", "rgba(150,160,180,"
  ];

  top.forEach((d, i) => {
    const bw = (d.count / maxVal) * chartW;
    const y  = PAD.top + i * (barH + 4);
    const clr = PALETTE[i % PALETTE.length];

    ctx.fillStyle = clr + "0.75)";
    ctx.fillRect(PAD.left, y, bw, barH);

    ctx.fillStyle = "#7a9ab2";
    ctx.font      = "9px 'Space Mono', monospace";
    ctx.textAlign = "right";
    ctx.fillText(d.callsign_prefix, PAD.left - 4, y + barH - 2);

    ctx.fillStyle = clr + "0.9)";
    ctx.textAlign = "left";
    ctx.fillText(fmtNum(d.count), PAD.left + bw + 4, y + barH - 2);
  });
}

// ─── Speed Distribution Chart ────────────────────────────────────────────────────
function renderSpeedChart(data) {
  const canvas = document.getElementById("speedChart");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const W = canvas.offsetWidth || 600;
  const H = 180;
  canvas.width  = W;
  canvas.height = H;

  ctx.fillStyle = "#0d1520";
  ctx.fillRect(0, 0, W, H);

  const PAD = { top: 14, right: 20, bottom: 28, left: 20 };
  const chartW = W - PAD.left - PAD.right;
  const chartH = H - PAD.top  - PAD.bottom;

  const buckets = data || [];
  const maxVal  = Math.max(...buckets.map(d => d.count)) || 1;
  const barW    = chartW / buckets.length - 4;

  buckets.forEach((d, i) => {
    const x  = PAD.left + i * (barW + 4);
    const bh = (d.count / maxVal) * chartH;
    const y  = PAD.top + chartH - bh;

    ctx.fillStyle = "rgba(45, 179, 216, 0.65)";
    ctx.fillRect(x, y, barW, bh);

    ctx.fillStyle = "#4a6478";
    ctx.font      = "8px 'Space Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText(d.range, x + barW/2, H - 12);

    ctx.fillStyle = "rgba(45, 179, 216, 0.9)";
    ctx.fillText(fmtNum(d.count), x + barW/2, y - 4);
  });
}

// ─── Altitude Chart ───────────────────────────────────────────────────────────────
function renderAltChart(data) {
  const canvas = document.getElementById("altChart");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const W = canvas.offsetWidth || 600;
  const H = 180;
  canvas.width  = W;
  canvas.height = H;

  ctx.fillStyle = "#0d1520";
  ctx.fillRect(0, 0, W, H);

  const buckets = data || [];
  const total   = buckets.reduce((s, d) => s + d.count, 0) || 1;
  const COLORS  = ["rgba(16,196,127,", "rgba(245,166,35,", "rgba(45,179,216,"];

  const cx = W / 2, cy = H / 2 - 8;
  const r  = Math.min(cx, cy) * 0.75;
  let angle = -Math.PI / 2;

  buckets.forEach((d, i) => {
    const slice = (d.count / total) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, angle, angle + slice);
    ctx.closePath();
    ctx.fillStyle  = COLORS[i % COLORS.length] + "0.8)";
    ctx.fill();
    ctx.strokeStyle = "#080d14";
    ctx.lineWidth   = 2;
    ctx.stroke();

    // Label
    const mid = angle + slice / 2;
    const lx  = cx + Math.cos(mid) * (r * 0.65);
    const ly  = cy + Math.sin(mid) * (r * 0.65);
    ctx.fillStyle = "#d8e8f2";
    ctx.font      = "8px 'Space Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText((d.count / total * 100).toFixed(0) + "%", lx, ly);
    angle += slice;
  });

  // Legend
  buckets.forEach((d, i) => {
    const lx = 8;
    const ly = H - 10 - (buckets.length - 1 - i) * 14;
    ctx.fillStyle = COLORS[i % COLORS.length] + "0.9)";
    ctx.fillRect(lx, ly - 8, 10, 9);
    ctx.fillStyle = "#5f8099";
    ctx.font      = "8px 'Space Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText(d.band + " – " + fmtNum(d.count), lx + 13, ly);
  });
}

// ─── Manufacturers List ───────────────────────────────────────────────────────────
function renderManufacturers(data) {
  const el = document.getElementById("mfr-list");
  if (!el) return;
  const max = (data[0] || {}).count || 1;
  el.innerHTML = (data || []).slice(0, 8).map(d => `
    <div class="prob-bar-wrap">
      <div class="prob-bar-label">
        <span>${d.name.substring(0, 20)}</span>
        <span>${fmtNum(d.count)}</span>
      </div>
      <div class="prob-bar">
        <div class="prob-bar-fill cyan" style="width:${(d.count/max*100).toFixed(1)}%"></div>
      </div>
    </div>
  `).join("");
}

function fmtNum(n) { return Number(n).toLocaleString(); }
function id(s)     { return document.getElementById(s); }
