// Ranks-over-time viewer. No build step, no dependencies.
const MAX_SERIES = 8;
const $ = (id) => document.getElementById(id);
const NS = "http://www.w3.org/2000/svg";

const data = await (await fetch("history.json")).json();
const { dates, anime } = data;
const T = dates.map((d) => Date.parse(d + "T00:00:00Z"));
const N = dates.length;
const byId = new Map(anime.map((a) => [a.id, a]));

const state = { ids: [], metric: "rank", range: 0, hover: null };
const slotOf = new Map(); // anime id -> categorical slot (stable per entity)

// ---------- helpers ----------
const fmtDate = (i, long) =>
  new Date(T[i]).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: long || state.range === 0 || state.range > 120 ? "numeric" : undefined,
    timeZone: "UTC",
  });
const value = (a, i) => {
  const v = state.metric === "rank" ? a.rank[i] : a.score[i] / 100;
  return v ? v : null;
};
const fmtVal = (v, metric = state.metric) => (v == null ? "–" : metric === "rank" ? "#" + v : v.toFixed(2));
const name = (a) => a.title;
const el = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
};
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const k in props) {
    if (k === "text") e.textContent = props[k];
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), props[k]);
    else e.setAttribute(k, props[k]);
  }
  kids.forEach((c) => e.append(c));
  return e;
};
const startIndex = () => {
  if (!state.range) return 0;
  const cutoff = T[N - 1] - state.range * 86400000;
  let i = 0;
  while (i < N - 1 && T[i] < cutoff) i++;
  return i;
};

// ---------- state <-> url ----------
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const ids = (p.get("ids") || "").split(",").map(Number).filter((id) => byId.has(id));
  state.ids = ids.slice(0, MAX_SERIES);
  if (!p.has("ids")) state.ids = anime.filter((a) => a.rank[N - 1]).slice(0, MAX_SERIES).map((a) => a.id);
  if (["rank", "score"].includes(p.get("metric"))) state.metric = p.get("metric");
  if (["0", "30", "90", "365"].includes(p.get("range"))) state.range = +p.get("range");
  slotOf.clear();
  state.ids.forEach((id) => assignSlot(id));
}
function writeHash() {
  const p = new URLSearchParams({ ids: state.ids.join(","), metric: state.metric, range: state.range });
  history.replaceState(null, "", "#" + p);
}
function assignSlot(id) {
  const used = new Set(slotOf.values());
  for (let s = 1; s <= MAX_SERIES; s++) if (!used.has(s)) return void slotOf.set(id, s);
}
const colorOf = (id) => `var(--series-${slotOf.get(id)})`;

function add(id) {
  if (state.ids.includes(id)) return;
  if (state.ids.length >= MAX_SERIES) {
    $("hint").textContent = `Up to ${MAX_SERIES} anime at a time — remove one first.`;
    return;
  }
  state.ids.push(id);
  assignSlot(id);
  render();
}
function remove(id) {
  state.ids = state.ids.filter((x) => x !== id);
  slotOf.delete(id);
  render();
}

// ---------- scales & ticks ----------
function niceStep(span, target) {
  const raw = span / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= raw) return m * mag;
  return 10 * mag;
}
function timeTicks(t0, t1, maxTicks) {
  const days = (t1 - t0) / 86400000;
  const out = [];
  if (days <= 100) {
    const step = days <= 35 ? 7 : 14;
    for (let t = t0; t <= t1; t += step * 86400000) out.push(t);
    return { ticks: out, fmt: { day: "numeric", month: "short", timeZone: "UTC" } };
  }
  const months = [1, 2, 3, 6, 12].find((m) => days / 30.4 / m <= maxTicks) || 12;
  const d = new Date(t0);
  let y = d.getUTCFullYear();
  let m = d.getUTCMonth() + (d.getUTCDate() > 1 ? 1 : 0);
  m = Math.ceil(m / months) * months;
  for (;;) {
    const t = Date.UTC(y + Math.floor(m / 12), m % 12, 1);
    if (t > t1) break;
    if (t >= t0) out.push(t);
    m += months;
  }
  return { ticks: out, fmt: { month: "short", year: "2-digit", timeZone: "UTC" } };
}

// ---------- chart ----------
const chartEl = $("chart");
const tip = $("tip");
let geo = null; // geometry of the last render, used by hover handlers

function drawChart() {
  chartEl.replaceChildren();
  const W = chartEl.clientWidth;
  const H = chartEl.clientHeight;
  const narrow = W < 640;
  const m = { t: 26, r: narrow ? 14 : 190, b: 28, l: 44 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;
  const i0 = startIndex();
  const series = state.ids.map((id) => byId.get(id));

  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Line chart of rank over time" });
  chartEl.append(svg);
  if (!series.length) {
    svg.append(el("text", { x: W / 2, y: H / 2, "text-anchor": "middle" }, "Add an anime to see its history."));
    geo = null;
    return;
  }

  // y domain from the visible values
  let lo = Infinity;
  let hi = -Infinity;
  for (const a of series)
    for (let i = i0; i < N; i++) {
      const v = value(a, i);
      if (v != null) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
  if (!isFinite(lo)) {
    lo = 1;
    hi = 10;
  }
  const rank = state.metric === "rank";
  // very wide rank spans (e.g. #1 next to #1400) are unreadable on a linear axis
  const log = rank && hi / lo > 30;
  let d0, d1;
  if (log) {
    d0 = Math.max(1, lo / 1.15);
    d1 = hi * 1.15;
  } else if (rank) {
    d0 = Math.max(1, Math.floor(lo - Math.max(1, (hi - lo) * 0.05))); // best (top of chart)
    d1 = hi + Math.max(1, (hi - lo) * 0.05);
    if (d1 - d0 < 4) d1 = d0 + 4;
  } else {
    const pad = Math.max(0.02, (hi - lo) * 0.08);
    d0 = hi + pad; // best score at top
    d1 = lo - pad;
  }
  const x = (i) => m.l + ((T[i] - T[i0]) / (T[N - 1] - T[i0] || 1)) * pw;
  const y = log
    ? (v) => m.t + ((Math.log(v) - Math.log(d0)) / (Math.log(d1) - Math.log(d0))) * ph
    : (v) => m.t + ((v - d0) / (d1 - d0)) * ph;

  // grid + y axis
  const gridG = el("g");
  svg.append(gridG);
  const yTicks = [];
  if (log) {
    for (let p10 = 1; p10 <= d1; p10 *= 10)
      for (const k of [1, 2, 5]) if (p10 * k >= d0 && p10 * k <= d1) yTicks.push(p10 * k);
  } else if (rank) {
    const step = niceStep(Math.abs(d1 - d0), 6);
    for (let v = Math.ceil(d0 / step) * step; v <= d1; v += step) yTicks.push(Math.round(v));
    if (d0 <= 1.5 && !yTicks.includes(1)) yTicks.unshift(1);
  } else {
    const step = niceStep(Math.abs(d0 - d1), 6);
    for (let v = Math.ceil(Math.min(d0, d1) / step) * step; v <= Math.max(d0, d1) + 1e-9; v += step) yTicks.push(+v.toFixed(3));
  }
  for (const v of [...new Set(yTicks)]) {
    const yy = y(v);
    if (yy < m.t - 1 || yy > m.t + ph + 1) continue;
    gridG.append(el("line", { x1: m.l, x2: m.l + pw, y1: yy, y2: yy, stroke: "var(--grid)", "stroke-width": 1 }));
    gridG.append(el("text", { x: m.l - 8, y: yy + 4, "text-anchor": "end" }, rank ? v : v.toFixed(2)));
  }
  // x axis
  const { ticks, fmt } = timeTicks(T[i0], T[N - 1], Math.max(3, Math.floor(pw / 90)));
  svg.append(el("line", { x1: m.l, x2: m.l + pw, y1: m.t + ph, y2: m.t + ph, stroke: "var(--axis)" }));
  for (const t of ticks) {
    const xx = m.l + ((t - T[i0]) / (T[N - 1] - T[i0] || 1)) * pw;
    svg.append(el("line", { x1: xx, x2: xx, y1: m.t + ph, y2: m.t + ph + 4, stroke: "var(--axis)" }));
    svg.append(
      el("text", { x: xx, y: m.t + ph + 18, "text-anchor": "middle" }, new Date(t).toLocaleDateString("en-GB", fmt)),
    );
  }
  svg.append(
    el("text", { x: 4, y: 8, class: "axis-title" }, rank ? (log ? "Rank (1 = best, log scale)" : "Rank (1 = best)") : "Score (higher = better)"),
  );

  // lines
  const labels = [];
  for (const a of series) {
    const c = colorOf(a.id);
    let dpath = "";
    let pen = false;
        let lastI = -1;
    for (let i = i0; i < N; i++) {
      const v = value(a, i);
      if (v == null) {
        pen = false;
        continue;
      }
      dpath += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      pen = true;
      lastI = i;
    }
    svg.append(
      el("path", {
        d: dpath,
        fill: "none",
        stroke: c,
        "stroke-width": 2,
        "stroke-linejoin": "round",
        "stroke-linecap": "round",
      }),
    );
    if (lastI >= 0) {
      const cy = y(value(a, lastI));
      svg.append(el("circle", { cx: x(lastI), cy, r: 4, fill: c, stroke: "var(--surface-1)", "stroke-width": 2 }));
      labels.push({ a, y: cy, text: `${fmtVal(value(a, lastI))} ${name(a)}` });
    }
  }

  // direct labels at the line ends (wide layouts only), nudged apart
  if (!narrow) {
    labels.sort((p, q) => p.y - q.y);
    const gap = 14;
    for (let k = 1; k < labels.length; k++) labels[k].y = Math.max(labels[k].y, labels[k - 1].y + gap);
    const over = labels.length ? labels.at(-1).y - (m.t + ph) : 0;
    if (over > 0) labels.forEach((l) => (l.y -= over));
    for (let k = labels.length - 2; k >= 0; k--) labels[k].y = Math.min(labels[k].y, labels[k + 1].y - gap);
    for (const l of labels) {
      const t = el("text", { x: m.l + pw + 12, y: l.y + 4, class: "lbl" });
      const max = 26;
      t.textContent = l.text.length > max ? l.text.slice(0, max - 1) + "…" : l.text;
      svg.append(t);
    }
  }

  // hover layer
  const cross = el("line", { y1: m.t, y2: m.t + ph, stroke: "var(--axis)", "stroke-width": 1, visibility: "hidden" });
  const dots = series.map((a) =>
    el("circle", { r: 4, fill: colorOf(a.id), stroke: "var(--surface-1)", "stroke-width": 2, visibility: "hidden" }),
  );
  svg.append(cross, ...dots);
  geo = { m, pw, ph, i0, x, y, W, H, series, cross, dots };

  const hit = el("rect", { x: m.l, y: m.t, width: pw, height: ph, fill: "transparent" });
  svg.append(hit);
  const pick = (clientX) => {
    const r = svg.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * W;
    const t = T[i0] + ((px - m.l) / pw) * (T[N - 1] - T[i0]);
    let lo2 = i0;
    let hi2 = N - 1;
    while (hi2 - lo2 > 1) {
      const mid = (lo2 + hi2) >> 1;
      if (T[mid] < t) lo2 = mid;
      else hi2 = mid;
    }
    return Math.abs(T[lo2] - t) <= Math.abs(T[hi2] - t) ? lo2 : hi2;
  };
  hit.addEventListener("pointermove", (e) => showHover(pick(e.clientX)));
  hit.addEventListener("pointerdown", (e) => showHover(pick(e.clientX)));
  hit.addEventListener("pointerleave", hideHover);
  if (state.hover != null && state.hover >= i0) showHover(state.hover, true);
}

function showHover(i, keepFocus) {
  if (!geo) return;
  state.hover = i;
  const { cross, dots, series, x, y, W, m, pw } = geo;
  const xx = x(i);
  cross.setAttribute("x1", xx);
  cross.setAttribute("x2", xx);
  cross.setAttribute("visibility", "visible");
  const rows = [];
  series.forEach((a, k) => {
    const v = value(a, i);
    if (v == null) dots[k].setAttribute("visibility", "hidden");
    else {
      dots[k].setAttribute("cx", xx);
      dots[k].setAttribute("cy", y(v));
      dots[k].setAttribute("visibility", "visible");
    }
    rows.push({ a, v });
  });
  rows.sort((p, q) => (p.v == null) - (q.v == null) || (state.metric === "rank" ? p.v - q.v : q.v - p.v));
  tip.replaceChildren(
    h("div", { class: "d", text: fmtDate(i, true) }),
    ...rows.map(({ a, v }) =>
      h(
        "div",
        { class: "row", style: `--c:${colorOf(a.id)}` },
        h("span", { class: "key" }),
        h("span", { class: "v", text: fmtVal(v) }),
        h("span", { class: "n", text: name(a) }),
      ),
    ),
  );
  tip.hidden = false;
  // position: right of the crosshair unless there's no room
  const card = chartEl.parentElement;
  const scale = chartEl.clientWidth / W;
  const left = chartEl.offsetLeft + xx * scale;
  const tw = tip.offsetWidth;
  const flip = left + 16 + tw > card.clientWidth - 8;
  tip.style.left = Math.max(8, flip ? left - 16 - tw : left + 16) + "px";
  tip.style.top = chartEl.offsetTop + m.t + "px";
}
function hideHover() {
  state.hover = null;
  tip.hidden = true;
  if (geo) {
    geo.cross.setAttribute("visibility", "hidden");
    geo.dots.forEach((d) => d.setAttribute("visibility", "hidden"));
  }
}
chartEl.addEventListener("keydown", (e) => {
  if (!geo || !["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(e.key)) return;
  e.preventDefault();
  if (e.key === "Escape") return hideHover();
  const cur = state.hover ?? N - 1;
  const next = e.key === "Home" ? geo.i0 : e.key === "End" ? N - 1 : cur + (e.key === "ArrowLeft" ? -1 : 1);
  showHover(Math.min(N - 1, Math.max(geo.i0, next)));
});
chartEl.addEventListener("blur", hideHover);

// ---------- chips, table, movers ----------
function drawChips() {
  $("chips").replaceChildren(
    ...state.ids.map((id) =>
      h(
        "li",
        { class: "chip", style: `--c:${colorOf(id)}` },
        h("span", { class: "key" }),
        h("span", { text: name(byId.get(id)) }),
        h("button", { type: "button", "aria-label": `Remove ${name(byId.get(id))}`, onclick: () => remove(id), text: "×" }),
      ),
    ),
  );
}

function drawTable() {
  const i0 = startIndex();
  const rank = state.metric === "rank";
  const head = h(
    "tr",
    {},
    ...["Anime", `Now`, "Best", "Worst", `Change since ${fmtDate(i0)}`].map((t) => h("th", { text: t, scope: "col" })),
  );
  const rows = state.ids.map((id) => {
    const a = byId.get(id);
    const vals = [];
    for (let i = i0; i < N; i++) {
      const v = value(a, i);
      if (v != null) vals.push(v);
    }
    const now = value(a, N - 1);
    const first = vals[0];
    const best = vals.length ? (rank ? Math.min(...vals) : Math.max(...vals)) : null;
    const worst = vals.length ? (rank ? Math.max(...vals) : Math.min(...vals)) : null;
    let change = "–";
    if (now != null && first != null) {
      const diff = rank ? first - now : now - first; // positive = improved
      change = diff === 0 ? "no change" : `${diff > 0 ? "▲" : "▼"} ${rank ? Math.abs(diff) : Math.abs(diff).toFixed(2)}`;
    }
    return h("tr", {}, ...[name(a), fmtVal(now), fmtVal(best), fmtVal(worst), change].map((t) => h("td", { text: t })));
  });
  $("summary").replaceChildren(h("thead", {}, head), h("tbody", {}, ...rows));
}

function drawMovers() {
  const i0 = startIndex();
  $("movers-range").textContent = `· ${fmtDate(i0, true)} → ${fmtDate(N - 1, true)}`;
  const moves = [];
  for (const a of anime) {
    const r0 = a.rank[i0];
    const r1 = a.rank[N - 1];
    if (r0 && r1 && r0 !== r1 && Math.min(r0, r1) <= data.topN) moves.push({ a, r0, r1, d: r0 - r1 }); // d > 0 = climbed
  }
  const list = (items, up) =>
    items.map(({ a, r0, r1, d }) =>
      h(
        "li",
        {},
        h("button", { class: "t", type: "button", title: "Add to chart", onclick: () => add(a.id), text: name(a) }),
        h("span", { class: "ft", text: `#${r0} → #${r1}` }),
        h("span", { class: "dl", text: `${up ? "▲" : "▼"} ${Math.abs(d)}` }),
      ),
    );
  moves.sort((p, q) => q.d - p.d);
  $("up").replaceChildren(...list(moves.filter((x) => x.d > 0).slice(0, 10), true));
  $("down").replaceChildren(...list(moves.filter((x) => x.d < 0).slice(-10).reverse(), false));
  if (!$("up").children.length) $("up").append(h("li", { class: "muted", text: "No movement in this range." }));
  if (!$("down").children.length) $("down").append(h("li", { class: "muted", text: "No movement in this range." }));
}

// ---------- search ----------
const q = $("q");
const resultsEl = $("results");
let active = 0;
let matches = [];
function search() {
  const term = q.value.trim().toLowerCase();
  matches = term
    ? anime
        .filter((a) => (a.title + " " + (a.titleOriginal || "")).toLowerCase().includes(term) && !state.ids.includes(a.id))
        .slice(0, 12)
    : [];
  active = 0;
  resultsEl.replaceChildren(
    ...matches.map((a, k) =>
      h(
        "li",
        { role: "option", "aria-selected": String(k === active), onmousedown: (e) => (e.preventDefault(), pickResult(a)) },
        h("span", { text: name(a) }),
        h("span", { text: a.rank[N - 1] ? `#${a.rank[N - 1]} · ${a.year}` : a.year }),
      ),
    ),
  );
  resultsEl.hidden = !matches.length;
  q.setAttribute("aria-expanded", String(!!matches.length));
}
function pickResult(a) {
  q.value = "";
  search();
  add(a.id);
}
q.addEventListener("input", search);
q.addEventListener("blur", () => ((resultsEl.hidden = true), q.setAttribute("aria-expanded", "false")));
q.addEventListener("focus", search);
q.addEventListener("keydown", (e) => {
  if (!matches.length) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    active = (active + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
    [...resultsEl.children].forEach((li, k) => li.setAttribute("aria-selected", String(k === active)));
  } else if (e.key === "Enter") {
    e.preventDefault();
    pickResult(matches[active]);
  } else if (e.key === "Escape") {
    resultsEl.hidden = true;
  }
});

// ---------- controls ----------
function bindSeg(id, key, parse) {
  $(id).addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    state[key] = parse(b.dataset.v);
    render();
  });
}
bindSeg("metric", "metric", String);
bindSeg("range", "range", Number);
$("top").addEventListener("click", () => {
  state.ids = anime.filter((a) => a.rank[N - 1]).slice(0, MAX_SERIES).map((a) => a.id);
  slotOf.clear();
  state.ids.forEach(assignSlot);
  render();
});
$("clear").addEventListener("click", () => {
  state.ids = [];
  slotOf.clear();
  render();
});

function render() {
  $("hint").textContent = "";
  for (const b of $("metric").children) b.setAttribute("aria-pressed", String(b.dataset.v === state.metric));
  for (const b of $("range").children) b.setAttribute("aria-pressed", String(+b.dataset.v === state.range));
  drawChips();
  drawChart();
  drawTable();
  drawMovers();
  writeHash();
}

$("lede").textContent = `Daily MyAnimeList ranking snapshots, ${fmtDate(0, true)} to ${fmtDate(N - 1, true)} (${N} days), reconstructed from the git history of this dataset.`;
$("topn").textContent = data.topN;
readHash();
render();
new ResizeObserver(() => drawChart()).observe(chartEl);
window.addEventListener("hashchange", () => (readHash(), render()));
