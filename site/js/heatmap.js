// Heatmap: every anime (rows) x every day (columns), coloured by rank. Scroll vertically through all of it.
import { anime, N, T, dates, state, update, subscribe, fmtDate } from "./store.js";
import { timeTicks } from "./linechart.js";

const $ = (id) => document.getElementById(id);
const GUTTER = 230; // title column
const HEAD = 34; // axis row
const PAD_R = 12;
const MAX_RANK = 500; // colour scale ends here

// piecewise colour ramps (the sequential blue steps); t=0 is rank 500+, t=1 is rank 1
const RAMPS = {
  light: ["#cce3fd", "#84b9f3", "#338ced", "#1b64be", "#0e3d7e"],
  dark: ["#1c3556", "#1b64be", "#338ced", "#84b9f3", "#cce3fd"],
};
const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
function ramp(stops, t) {
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const a = hex(stops[i]);
  const b = hex(stops[i + 1]);
  const f = x - i;
  return a.map((v, k) => Math.round(v + (b[k] - v) * f));
}
const LEVELS = 64;
const tOf = (rank) => 1 - Math.log(Math.min(rank, MAX_RANK)) / Math.log(MAX_RANK);

export function initHeatmap() {
  const scroller = $("hm-scroll");
  const inner = $("hm-inner");
  const canvas = $("hm-canvas");
  const ctx = canvas.getContext("2d");
  const tip = $("hm-tip");
  const wrap = $("hm-wrap");
  const opts = { sort: "current", best: 500, rowH: 16 };

  // per-anime stats used for sorting/filtering
  const stats = new Map();
  for (const a of anime) {
    let best = Infinity, sum = 0, sum2 = 0, n = 0, firstR = 0;
    for (let i = 0; i < N; i++) {
      const r = a.rank[i];
      if (!r) continue;
      best = Math.min(best, r);
      const l = Math.log(r);
      sum += l;
      sum2 += l * l;
      n++;
      if (!firstR) firstR = r;
    }
    const mean = sum / n;
    const lastR = a.rank[N - 1];
    stats.set(a.id, {
      best,
      vol: Math.sqrt(Math.max(0, sum2 / n - mean * mean)),
      change: firstR && lastR ? firstR - lastR : 0, // > 0 = climbed
      last: lastR || 1e9,
    });
  }
  const sorters = {
    current: (a, b) => stats.get(a.id).last - stats.get(b.id).last || stats.get(a.id).best - stats.get(b.id).best,
    best: (a, b) => stats.get(a.id).best - stats.get(b.id).best,
    climb: (a, b) => stats.get(b.id).change - stats.get(a.id).change,
    drop: (a, b) => stats.get(a.id).change - stats.get(b.id).change,
    vol: (a, b) => stats.get(b.id).vol - stats.get(a.id).vol,
    year: (a, b) => (b.year || "").localeCompare(a.year || "") || stats.get(a.id).best - stats.get(b.id).best,
    title: (a, b) => a.title.localeCompare(b.title),
  };

  let list = [];
  let cells = null; // N x R canvas: one pixel per anime-day
  let scaled = null; // cells resampled to the on-screen width
  let W = 0, H = 0, dpr = 1, heatW = 0;
  let hoverRow = -1, hoverCol = -1;
  let colours = null;

  function readColours() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const stops = dark ? RAMPS.dark : RAMPS.light;
    const lut = new Uint32Array(LEVELS);
    for (let k = 0; k < LEVELS; k++) {
      const [r, g, b] = ramp(stops, k / (LEVELS - 1));
      lut[k] = (255 << 24) | (b << 16) | (g << 8) | r; // little-endian RGBA
    }
    colours = { lut, surface: v("--surface-1"), empty: v("--cell-empty"), text: v("--text-primary"), muted: v("--text-secondary"), axis: v("--axis"), accent: v("--accent"), grid: v("--grid") };
  }

  function buildCells() {
    readColours();
    list = anime.filter((a) => stats.get(a.id).best <= opts.best).sort(sorters[opts.sort]);
    const R = list.length;
    cells = document.createElement("canvas");
    cells.width = N;
    cells.height = Math.max(1, R);
    const cctx = cells.getContext("2d");
    const img = cctx.createImageData(N, Math.max(1, R));
    const px = new Uint32Array(img.data.buffer);
    list.forEach((a, row) => {
      const base = row * N;
      for (let i = 0; i < N; i++) {
        const r = a.rank[i];
        if (r) px[base + i] = colours.lut[Math.round(tOf(r) * (LEVELS - 1))];
      }
    });
    cctx.putImageData(img, 0, 0);
    $("hm-summary").textContent = `${R} anime · ${fmtDate(0)} → ${fmtDate(N - 1)} · sorted by ${$("hm-sort").selectedOptions[0].text.toLowerCase()}`;
    layout();
  }

  function layout() {
    if (!cells) return;
    W = scroller.clientWidth;
    H = scroller.clientHeight;
    if (!W || !H) return;
    dpr = window.devicePixelRatio || 1;
    heatW = Math.max(50, W - GUTTER - PAD_R);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    inner.style.height = HEAD + list.length * opts.rowH + "px";
    scaled = document.createElement("canvas");
    scaled.width = Math.round(heatW * dpr);
    scaled.height = cells.height;
    const sctx = scaled.getContext("2d");
    sctx.imageSmoothingEnabled = true;
    sctx.drawImage(cells, 0, 0, N, cells.height, 0, 0, scaled.width, scaled.height);
    draw();
  }

  const xOf = (i) => GUTTER + (i / (N - 1)) * heatW;

  function draw() {
    if (!scaled || !W) return;
    const { rowH } = opts;
    const st = scroller.scrollTop;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = colours.surface;
    ctx.fillRect(0, 0, W, H);

    const r0 = Math.max(0, Math.floor(st / rowH));
    const r1 = Math.min(list.length, Math.ceil((st + H - HEAD) / rowH));
    // heat cells
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, HEAD, W, H - HEAD);
    ctx.clip();
    ctx.fillStyle = colours.empty;
    ctx.fillRect(GUTTER, HEAD, heatW, H - HEAD);
    if (r1 > r0) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(scaled, 0, r0, scaled.width, r1 - r0, GUTTER, HEAD + r0 * rowH - st, heatW, (r1 - r0) * rowH);
    }
    // labels
    if (rowH >= 12) {
      ctx.font = "12px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
      ctx.textBaseline = "middle";
      ctx.fillStyle = colours.text;
      const maxChars = Math.floor((GUTTER - 14) / 6.1);
      for (let r = r0; r < r1; r++) {
        const t = list[r].title;
        ctx.fillText(t.length > maxChars ? t.slice(0, maxChars - 1) + "…" : t, 8, HEAD + r * rowH - st + rowH / 2);
      }
    }
    // hover row + column, selected date
    if (hoverRow >= r0 && hoverRow < r1) {
      ctx.fillStyle = colours.accent;
      ctx.globalAlpha = 0.18;
      ctx.fillRect(0, HEAD + hoverRow * rowH - st, GUTTER + heatW, rowH);
      ctx.globalAlpha = 1;
    }
    const cx = xOf(state.cursor);
    ctx.fillStyle = colours.accent;
    ctx.fillRect(cx - 0.75, HEAD, 1.5, H - HEAD);
    if (hoverCol >= 0) {
      ctx.fillStyle = colours.muted;
      ctx.fillRect(xOf(hoverCol) - 0.5, HEAD, 1, H - HEAD);
    }
    // selected anime outline
    const sel = list.findIndex((a) => a.id === state.detail);
    if (sel >= r0 && sel < r1) {
      ctx.strokeStyle = colours.accent;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(0.75, HEAD + sel * rowH - st + 0.75, GUTTER + heatW - 1.5, rowH - 1.5);
    }
    ctx.restore();

    // sticky axis
    ctx.fillStyle = colours.surface;
    ctx.fillRect(0, 0, W, HEAD);
    ctx.strokeStyle = colours.grid;
    ctx.beginPath();
    ctx.moveTo(0, HEAD - 0.5);
    ctx.lineTo(W, HEAD - 0.5);
    ctx.stroke();
    ctx.font = "12px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = colours.muted;
    ctx.textAlign = "center";
    const { ticks, fmt } = timeTicks(T[0], T[N - 1], Math.max(3, Math.floor(heatW / 80)));
    for (const t of ticks) {
      const x = GUTTER + ((t - T[0]) / (T[N - 1] - T[0])) * heatW;
      ctx.fillStyle = colours.muted;
      ctx.fillText(new Date(t).toLocaleDateString("en-GB", fmt), x, HEAD - 14);
      ctx.fillStyle = colours.axis;
      ctx.fillRect(x - 0.5, HEAD - 8, 1, 7);
    }
    // cursor flag
    ctx.fillStyle = colours.accent;
    ctx.beginPath();
    ctx.moveTo(cx - 5, HEAD - 8);
    ctx.lineTo(cx + 5, HEAD - 8);
    ctx.lineTo(cx, HEAD - 1);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.fillStyle = colours.muted;
    ctx.fillText("Title", 8, HEAD - 14);
  }

  // ---- interaction ----
  function locate(e) {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    if (y < HEAD) return { row: -1, col: -1, x, y };
    const row = Math.floor((y - HEAD + scroller.scrollTop) / opts.rowH);
    const col = x >= GUTTER && x <= GUTTER + heatW ? Math.round(((x - GUTTER) / heatW) * (N - 1)) : -1;
    return { row: row >= 0 && row < list.length ? row : -1, col, x, y };
  }
  canvas.addEventListener("pointermove", (e) => {
    const { row, col, x, y } = locate(e);
    hoverRow = row;
    hoverCol = row >= 0 ? col : -1;
    draw();
    if (row < 0) return void (tip.hidden = true);
    const a = list[row];
    tip.replaceChildren();
    const t = document.createElement("div");
    t.className = "d";
    t.textContent = a.title;
    tip.append(t);
    const line = document.createElement("div");
    if (col >= 0) {
      const r = a.rank[col];
      line.textContent = `${fmtDate(col)} · ${r ? "#" + r : "unranked"}${a.score[col] ? " · " + (a.score[col] / 100).toFixed(2) : ""}`;
    } else line.textContent = `Best #${stats.get(a.id).best}`;
    tip.append(line);
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = Math.min(Math.max(4, x + 14), wrap.clientWidth - tw - 4) + "px";
    tip.style.top = Math.min(y + 16, wrap.clientHeight - 60) + "px";
  });
  canvas.addEventListener("pointerleave", () => {
    hoverRow = hoverCol = -1;
    tip.hidden = true;
    draw();
  });
  canvas.addEventListener("click", (e) => {
    const { row, col } = locate(e);
    if (row < 0) return;
    const patch = { detail: list[row].id };
    if (col >= 0) patch.cursor = col;
    update(patch);
  });
  scroller.addEventListener("scroll", () => requestAnimationFrame(draw), { passive: true });
  new ResizeObserver(() => state.view === "heatmap" && layout()).observe(scroller);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => state.view === "heatmap" && buildCells());

  $("hm-sort").addEventListener("change", (e) => ((opts.sort = e.target.value), (scroller.scrollTop = 0), buildCells()));
  $("hm-best").addEventListener("change", (e) => ((opts.best = +e.target.value), (scroller.scrollTop = 0), buildCells()));
  $("hm-density").addEventListener("change", (e) => ((opts.rowH = +e.target.value), layout()));

  // legend gradient
  const lg = $("hm-legend");
  const lctx = lg.getContext("2d");
  function drawLegend() {
    readColours();
    for (let x = 0; x < lg.width; x++) {
      const [r, g, b] = ramp(matchMedia("(prefers-color-scheme: dark)").matches ? RAMPS.dark : RAMPS.light, x / (lg.width - 1));
      lctx.fillStyle = `rgb(${r},${g},${b})`;
      lctx.fillRect(x, 0, 1, lg.height);
    }
  }

  let built = false;
  subscribe((changed) => {
    if (state.view !== "heatmap") return;
    if (!built) {
      built = true;
      drawLegend();
      buildCells();
      return;
    }
    if (changed.includes("view")) layout();
    else if (changed.some((k) => ["cursor", "detail"].includes(k))) draw();
    // bring a newly selected row into view
    if (changed.includes("detail") && state.detail != null) {
      const i = list.findIndex((a) => a.id === state.detail);
      if (i >= 0) {
        const top = i * opts.rowH;
        if (top < scroller.scrollTop || top + opts.rowH > scroller.scrollTop + H - HEAD)
          scroller.scrollTop = Math.max(0, top - (H - HEAD) / 2);
      }
    }
  });
}
