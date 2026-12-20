// Explore: scrub or play through time while the whole leaderboard re-sorts.
import {
  anime, N, T, dates, TOP_N, state, update, subscribe, fmtDate, idxDaysBefore, typeLabel,
} from "./store.js";

const $ = (id) => document.getElementById(id);
const ROW_H = 44;
const SPARK_W = 160;
const SPARK_H = 28;
const STEP = 4; // days per sparkline point

function sparkPath(a) {
  // Each sparkline is scaled to that anime's own rank range (log), with a minimum
  // span so a rank that only wobbled between #3 and #4 doesn't look dramatic.
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < N; i++) {
    const r = a.rank[i];
    if (r) {
      lo = Math.min(lo, Math.log(r));
      hi = Math.max(hi, Math.log(r));
    }
  }
  const MIN_SPAN = Math.log(6);
  if (hi - lo < MIN_SPAN) {
    const mid = (hi + lo) / 2;
    lo = mid - MIN_SPAN / 2;
    hi = mid + MIN_SPAN / 2;
  }
  let d = "";
  let pen = false;
  const pt = (i) => {
    const r = a.rank[i];
    if (!r) return void (pen = false);
    const x = (i / (N - 1)) * SPARK_W;
    const y = 3 + ((Math.log(r) - lo) / (hi - lo)) * (SPARK_H - 6); // best at the top
    d += `${pen ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    pen = true;
  };
  for (let i = 0; i < N; i += STEP) pt(i);
  pt(N - 1);
  return d;
}

const svgNS = "http://www.w3.org/2000/svg";
function buildRow(a) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "row";
  el.dataset.id = a.id;
  el.hidden = true; // shown (and positioned) by render()
  const rk = document.createElement("span");
  rk.className = "rk";
  const dl = document.createElement("span");
  dl.className = "dl";
  const ti = document.createElement("span");
  ti.className = "ti";
  const b = document.createElement("b");
  b.textContent = a.title;
  const small = document.createElement("small");
  small.textContent = [a.year, typeLabel(a.type)].filter(Boolean).join(" · ");
  ti.append(b, small);
  const sc = document.createElement("span");
  sc.className = "sc";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("class", "spark");
  svg.setAttribute("viewBox", `0 0 ${SPARK_W} ${SPARK_H}`);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svgNS, "path");
  path.setAttribute("d", sparkPath(a));
  svg.append(path);
  el.append(rk, dl, ti, sc, svg);
  return { a, el, rk, dl, sc, cache: {}, shown: false, y: 0 };
}

export function initExplore() {
  const body = $("lb-body");
  const slider = $("slider");
  slider.max = N - 1;
  const rows = anime.map(buildRow);
  body.append(...rows.map((r) => r.el));
  const curLine = document.createElement("div");
  curLine.className = "curline";
  body.append(curLine);

  const opts = { cmp: 30, sort: "rank", type: "", q: "" };

  // type filter options come from the data
  const types = [...new Set(anime.map((a) => a.type).filter(Boolean))].sort();
  for (const t of types) $("type").append(new Option(typeLabel(t), t));

  // year ticks under the slider
  const ticks = $("slider-ticks");
  for (let y = new Date(T[0]).getUTCFullYear() + 1; y <= new Date(T[N - 1]).getUTCFullYear(); y++) {
    const t = Date.UTC(y, 0, 1);
    if (t < T[0] || t > T[N - 1]) continue;
    const s = document.createElement("span");
    s.textContent = y;
    s.style.left = ((t - T[0]) / (T[N - 1] - T[0])) * 100 + "%";
    ticks.append(s);
  }

  const snapQueue = new Set();
  function render() {
    const cur = state.cursor;
    slider.value = cur;
    $("date").textContent = fmtDate(cur);
    $("lb-dh").textContent = `vs. ${opts.cmp === 1 ? "yesterday" : opts.cmp === 7 ? "1 week" : opts.cmp === 365 ? "1 year" : opts.cmp + " days"}`;
    const prev = idxDaysBefore(cur, opts.cmp);
    const q = opts.q.trim().toLowerCase();

    const list = [];
    for (const r of rows) {
      const a = r.a;
      const rk = a.rank[cur];
      r.rkNow = rk;
      const ok =
        rk > 0 &&
        rk <= TOP_N &&
        (!opts.type || a.type === opts.type) &&
        (!q || (a.title + " " + (a.titleOriginal || "")).toLowerCase().includes(q));
      r.visible = ok;
      if (!ok) continue;
      const before = prev >= 0 ? a.rank[prev] : -1; // -1: no data that far back
      r.delta = before > 0 ? before - rk : null;
      r.isNew = before === 0;
      r.score = a.score[cur] / 100;
      list.push(r);
    }
    const byRank = (p, q2) => p.rkNow - q2.rkNow;
    if (opts.sort === "rank") list.sort(byRank);
    else if (opts.sort === "score") list.sort((p, q2) => q2.score - p.score || byRank(p, q2));
    else {
      const dir = opts.sort === "rise" ? 1 : -1;
      list.sort((p, q2) => {
        if (p.delta == null || q2.delta == null) return (p.delta == null) - (q2.delta == null) || byRank(p, q2);
        return dir * (q2.delta - p.delta) || byRank(p, q2);
      });
    }

    list.forEach((r, idx) => {
      const y = idx * ROW_H;
      if (!r.shown) {
        // appearing: place it without gliding in from a stale position
        r.el.classList.add("snap");
        snapQueue.add(r.el);
      }
      if (r.y !== y || !r.shown) r.el.style.transform = `translateY(${y}px)`;
      r.y = y;
      if (!r.shown) {
        r.el.hidden = false;
        r.shown = true;
      }
      set(r, "rk", r.rkNow);
      const d = r.delta;
      const dtxt = r.isNew ? "new" : d == null ? "" : d > 0 ? `▲ ${d}` : d < 0 ? `▼ ${-d}` : "–";
      set(r, "dl", dtxt);
      const dcls = r.isNew ? "dl new" : d > 0 ? "dl up" : d < 0 ? "dl down" : "dl";
      if (r.cache.dcls !== dcls) (r.dl.className = dcls), (r.cache.dcls = dcls);
      set(r, "sc", r.score ? r.score.toFixed(2) : "–");
    });
    for (const r of rows)
      if (!r.visible && r.shown) {
        r.el.hidden = true;
        r.shown = false;
      }
    body.style.height = list.length * ROW_H + "px";
    $("lb-summary").textContent =
      `${list.length} anime in the top ${TOP_N} on ${fmtDate(cur)}` +
      (list.length < Math.min(TOP_N, anime.length) ? " (filtered)" : "");
    const sel = String(state.detail);
    for (const r of rows) {
      const on = r.shown && r.el.dataset.id === sel;
      if (r.cache.sel !== on) (r.el.classList.toggle("sel", on), (r.cache.sel = on));
    }
    // cursor marker over the sparkline column
    curLine.style.right = `calc(12px + ${(1 - cur / (N - 1)) * SPARK_W}px)`;
    if (snapQueue.size)
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          snapQueue.forEach((el) => el.classList.remove("snap"));
          snapQueue.clear();
        }),
      );
  }
  function set(r, key, text) {
    if (r.cache[key] === text) return;
    r.cache[key] = text;
    r[key].textContent = text;
  }

  // ---- controls ----
  slider.addEventListener("input", () => {
    stop();
    update({ cursor: +slider.value });
  });
  $("prev").addEventListener("click", () => (stop(), update({ cursor: Math.max(0, state.cursor - 1) })));
  $("next").addEventListener("click", () => (stop(), update({ cursor: Math.min(N - 1, state.cursor + 1) })));
  $("cmp").addEventListener("change", (e) => ((opts.cmp = +e.target.value), render()));
  $("sort").addEventListener("change", (e) => ((opts.sort = e.target.value), render()));
  $("type").addEventListener("change", (e) => ((opts.type = e.target.value), render()));
  $("lb-q").addEventListener("input", (e) => ((opts.q = e.target.value), render()));
  body.addEventListener("click", (e) => {
    const row = e.target.closest(".row");
    if (row) update({ detail: state.detail === +row.dataset.id ? null : +row.dataset.id });
  });

  // ---- play ----
  let raf = 0;
  let pos = 0;
  let last = 0;
  const playBtn = $("play");
  function frame(now) {
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    pos += +$("speed").value * dt;
    if (pos >= N - 1) {
      pos = N - 1;
      update({ cursor: N - 1 });
      return stop();
    }
    update({ cursor: Math.round(pos) });
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (state.cursor >= N - 1) update({ cursor: 0 });
    pos = state.cursor;
    last = performance.now();
    playBtn.textContent = "❚❚";
    playBtn.setAttribute("aria-label", "Pause");
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
    playBtn.textContent = "▶";
    playBtn.setAttribute("aria-label", "Play");
  }
  playBtn.addEventListener("click", () => (raf ? stop() : start()));
  document.addEventListener("keydown", (e) => {
    if (state.view !== "explore" || e.target.closest("input, select, textarea, button")) return;
    if (e.key === " ") (e.preventDefault(), raf ? stop() : start());
    else if (e.key === "ArrowLeft") (stop(), update({ cursor: Math.max(0, state.cursor - (e.shiftKey ? 30 : 1)) }));
    else if (e.key === "ArrowRight") (stop(), update({ cursor: Math.min(N - 1, state.cursor + (e.shiftKey ? 30 : 1)) }));
  });

  subscribe((changed) => {
    if (state.view !== "explore") {
      if (raf) stop();
      return;
    }
    if (changed.some((k) => ["cursor", "detail", "view"].includes(k))) render();
  });
  return { render, stop };
}
