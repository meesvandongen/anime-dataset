// Reusable SVG line chart: rank (inverted, auto log scale) or score over time.
// Hover/keyboard crosshair with tooltip, optional marker line, click-to-pick.
import { N, T, fmtDate } from "./store.js";

const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
};
const h = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

function niceStep(span, target) {
  const raw = span / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= raw) return m * mag;
  return 10 * mag;
}
export function timeTicks(t0, t1, maxTicks) {
  const days = (t1 - t0) / 86400000;
  const out = [];
  if (days <= 100) {
    const step = days <= 35 ? 7 : 14;
    for (let t = t0; t <= t1; t += step * 86400000) out.push(t);
    return { ticks: out, fmt: { day: "numeric", month: "short", timeZone: "UTC" } };
  }
  const months = [1, 2, 3, 6, 12].find((m) => days / 30.4 / m <= maxTicks) || 12;
  const d = new Date(t0);
  const y = d.getUTCFullYear();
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

export const fmtVal = (v, metric) => (v == null ? "–" : metric === "rank" ? "#" + v : v.toFixed(2));

/**
 * cfg: { series: [{id, name, color, values: (number|null)[N]}], metric: "rank"|"score",
 *        i0: first visible index, marker: index|null, labels: bool }
 */
export function createLineChart(host, { onPick = null, label = "Line chart" } = {}) {
  host.classList.add("lc");
  host.tabIndex = 0;
  host.setAttribute("aria-label", label + ". Use the arrow keys to read values.");
  const tip = h("div", "tip");
  tip.hidden = true;
  let cfg = { series: [], metric: "rank", i0: 0, marker: null, labels: false };
  let geo = null;
  let hover = null;

  function draw() {
    const W = host.clientWidth;
    const H = host.clientHeight;
    if (!W || !H) return;
    const narrow = W < 640 || !cfg.labels;
    const m = { t: 26, r: narrow ? 14 : 190, b: 28, l: 44 };
    const pw = W - m.l - m.r;
    const ph = H - m.t - m.b;
    const { series, metric, i0 } = cfg;
    const rank = metric === "rank";
    const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": label });
    host.replaceChildren(svg, tip);
    geo = null;
    if (!series.length) {
      svg.append(svgEl("text", { x: W / 2, y: H / 2, "text-anchor": "middle" }, "Nothing to show yet."));
      return;
    }

    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series)
      for (let i = i0; i < N; i++) {
        const v = s.values[i];
        if (v != null) {
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
      }
    if (!isFinite(lo)) {
      lo = 1;
      hi = 10;
    }
    const log = rank && hi / lo > 30; // #1 next to #1400 is unreadable on a linear axis
    let d0, d1;
    if (log) {
      d0 = Math.max(1, lo / 1.15);
      d1 = hi * 1.15;
    } else if (rank) {
      const pad = Math.max(1, (hi - lo) * 0.05);
      d0 = Math.max(1, Math.floor(lo - pad));
      d1 = hi + pad;
      if (d1 - d0 < 4) d1 = d0 + 4;
    } else {
      const pad = Math.max(0.02, (hi - lo) * 0.08);
      d0 = hi + pad; // best score at the top
      d1 = lo - pad;
    }
    const x = (i) => m.l + ((T[i] - T[i0]) / (T[N - 1] - T[i0] || 1)) * pw;
    const y = log
      ? (v) => m.t + ((Math.log(v) - Math.log(d0)) / (Math.log(d1) - Math.log(d0))) * ph
      : (v) => m.t + ((v - d0) / (d1 - d0)) * ph;

    // y grid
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
      for (let v = Math.ceil(Math.min(d0, d1) / step) * step; v <= Math.max(d0, d1) + 1e-9; v += step)
        yTicks.push(+v.toFixed(3));
    }
    for (const v of new Set(yTicks)) {
      const yy = y(v);
      if (yy < m.t - 1 || yy > m.t + ph + 1) continue;
      svg.append(svgEl("line", { x1: m.l, x2: m.l + pw, y1: yy, y2: yy, stroke: "var(--grid)" }));
      svg.append(svgEl("text", { x: m.l - 8, y: yy + 4, "text-anchor": "end" }, rank ? v : v.toFixed(2)));
    }
    // x axis
    const { ticks, fmt } = timeTicks(T[i0], T[N - 1], Math.max(3, Math.floor(pw / 90)));
    svg.append(svgEl("line", { x1: m.l, x2: m.l + pw, y1: m.t + ph, y2: m.t + ph, stroke: "var(--axis)" }));
    for (const t of ticks) {
      const xx = m.l + ((t - T[i0]) / (T[N - 1] - T[i0] || 1)) * pw;
      svg.append(svgEl("line", { x1: xx, x2: xx, y1: m.t + ph, y2: m.t + ph + 4, stroke: "var(--axis)" }));
      svg.append(
        svgEl("text", { x: xx, y: m.t + ph + 18, "text-anchor": "middle" }, new Date(t).toLocaleDateString("en-GB", fmt)),
      );
    }
    svg.append(
      svgEl(
        "text",
        { x: 4, y: 8 },
        rank ? (log ? "Rank (1 = best, log scale)" : "Rank (1 = best)") : "Score (higher = better)",
      ),
    );

    // marker (e.g. the date selected in Explore)
    if (cfg.marker != null && cfg.marker >= i0) {
      const mx = x(cfg.marker);
      svg.append(svgEl("line", { x1: mx, x2: mx, y1: m.t, y2: m.t + ph, stroke: "var(--accent)", "stroke-width": 1.5, "stroke-dasharray": "4 3" }));
    }

    // lines
    const labels = [];
    for (const s of series) {
      let d = "";
      let pen = false;
      let lastI = -1;
      for (let i = i0; i < N; i++) {
        const v = s.values[i];
        if (v == null) {
          pen = false;
          continue;
        }
        d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
        pen = true;
        lastI = i;
      }
      svg.append(svgEl("path", { d, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
      if (lastI >= 0) {
        const cy = y(s.values[lastI]);
        svg.append(svgEl("circle", { cx: x(lastI), cy, r: 4, fill: s.color, stroke: "var(--surface-1)", "stroke-width": 2 }));
        labels.push({ y: cy, text: `${fmtVal(s.values[lastI], metric)} ${s.name}` });
      }
    }
    // direct labels at the line ends, nudged apart
    if (!narrow) {
      labels.sort((p, q) => p.y - q.y);
      const gap = 14;
      for (let k = 1; k < labels.length; k++) labels[k].y = Math.max(labels[k].y, labels[k - 1].y + gap);
      const over = labels.length ? labels.at(-1).y - (m.t + ph) : 0;
      if (over > 0) labels.forEach((l) => (l.y -= over));
      for (let k = labels.length - 2; k >= 0; k--) labels[k].y = Math.min(labels[k].y, labels[k + 1].y - gap);
      for (const l of labels) {
        const max = 26;
        svg.append(
          svgEl("text", { x: m.l + pw + 12, y: l.y + 4, class: "lbl" }, l.text.length > max ? l.text.slice(0, max - 1) + "…" : l.text),
        );
      }
    }

    // hover layer
    const cross = svgEl("line", { y1: m.t, y2: m.t + ph, stroke: "var(--axis)", visibility: "hidden" });
    const dots = series.map((s) =>
      svgEl("circle", { r: 4, fill: s.color, stroke: "var(--surface-1)", "stroke-width": 2, visibility: "hidden" }),
    );
    svg.append(cross, ...dots);
    geo = { m, pw, ph, x, y, W, cross, dots };
    const hit = svgEl("rect", { x: m.l, y: m.t, width: pw, height: ph, fill: "transparent" });
    svg.append(hit);
    const pick = (clientX) => {
      const r = svg.getBoundingClientRect();
      const px = ((clientX - r.left) / r.width) * W;
      const t = T[i0] + ((px - m.l) / pw) * (T[N - 1] - T[i0]);
      let a = i0;
      let b = N - 1;
      while (b - a > 1) {
        const mid = (a + b) >> 1;
        if (T[mid] < t) a = mid;
        else b = mid;
      }
      return Math.abs(T[a] - t) <= Math.abs(T[b] - t) ? a : b;
    };
    hit.addEventListener("pointermove", (e) => show(pick(e.clientX)));
    hit.addEventListener("pointerdown", (e) => show(pick(e.clientX)));
    hit.addEventListener("pointerleave", hide);
    hit.addEventListener("click", (e) => onPick?.(pick(e.clientX)));
    if (hover != null && hover >= i0) show(hover);
  }

  function show(i) {
    if (!geo) return;
    hover = i;
    const { cross, dots, x, y, W, m } = geo;
    const { series, metric } = cfg;
    const xx = x(i);
    cross.setAttribute("x1", xx);
    cross.setAttribute("x2", xx);
    cross.setAttribute("visibility", "visible");
    const rows = series.map((s, k) => {
      const v = s.values[i];
      if (v == null) dots[k].setAttribute("visibility", "hidden");
      else {
        dots[k].setAttribute("cx", xx);
        dots[k].setAttribute("cy", y(v));
        dots[k].setAttribute("visibility", "visible");
      }
      return { s, v };
    });
    rows.sort((p, q) => (p.v == null) - (q.v == null) || (metric === "rank" ? p.v - q.v : q.v - p.v));
    tip.replaceChildren(
      h("div", "d", fmtDate(i)),
      ...rows.map(({ s, v }) => {
        const row = h("div", "trow");
        row.style.setProperty("--c", s.color);
        row.append(h("span", "key"), h("span", "v", fmtVal(v, metric)), h("span", "n", s.name));
        return row;
      }),
    );
    tip.hidden = false;
    const tw = tip.offsetWidth;
    const flip = xx + 16 + tw > W - 4;
    tip.style.left = Math.max(4, flip ? xx - 16 - tw : xx + 16) + "px";
    tip.style.top = m.t + "px";
  }
  function hide() {
    hover = null;
    tip.hidden = true;
    if (geo) {
      geo.cross.setAttribute("visibility", "hidden");
      geo.dots.forEach((d) => d.setAttribute("visibility", "hidden"));
    }
  }
  host.addEventListener("keydown", (e) => {
    if (!geo || !["ArrowLeft", "ArrowRight", "Home", "End", "Escape", "Enter"].includes(e.key)) return;
    e.preventDefault();
    if (e.key === "Escape") return hide();
    if (e.key === "Enter") return hover != null && onPick?.(hover);
    const cur = hover ?? N - 1;
    const next = e.key === "Home" ? cfg.i0 : e.key === "End" ? N - 1 : cur + (e.key === "ArrowLeft" ? -1 : 1);
    show(Math.min(N - 1, Math.max(cfg.i0, next)));
  });
  host.addEventListener("blur", hide);
  new ResizeObserver(draw).observe(host);

  return {
    update(next) {
      cfg = { ...cfg, ...next };
      draw();
    },
  };
}
