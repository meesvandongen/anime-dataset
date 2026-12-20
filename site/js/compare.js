// Compare: hand-picked lines on one chart, with search, chips and a table view.
import {
  anime, byId, N, state, update, subscribe, colorOf, toggleCompare, MAX_COMPARE, startIndex, fmtDate,
} from "./store.js";
import { createLineChart, fmtVal } from "./linechart.js";

const $ = (id) => document.getElementById(id);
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
const values = (a, metric) =>
  metric === "rank" ? a.rank.map((v) => v || null) : a.score.map((v) => (v ? v / 100 : null));

export function initCompare() {
  const chart = createLineChart($("chart"), {
    label: "Line chart of the selected anime over time",
    onPick: (i) => update({ cursor: i }),
  });

  function render() {
    $("hint").textContent = "";
    for (const b of $("metric").children) b.setAttribute("aria-pressed", String(b.dataset.v === state.metric));
    for (const b of $("range").children) b.setAttribute("aria-pressed", String(+b.dataset.v === state.range));
    const items = state.compare.map((id) => byId.get(id));
    $("chips").replaceChildren(
      ...items.map((a) => {
        const li = h("li", { class: "chip" }, h("span", { class: "key" }), h("button", { type: "button", class: "name", title: "Details", onclick: () => update({ detail: a.id }), text: a.title }),
          h("button", { type: "button", "aria-label": `Remove ${a.title}`, onclick: () => toggleCompare(a.id), text: "×" }));
        li.style.setProperty("--c", colorOf(a.id));
        return li;
      }),
    );
    chart.update({
      series: items.map((a) => ({ id: a.id, name: a.title, color: colorOf(a.id), values: values(a, state.metric) })),
      metric: state.metric,
      i0: startIndex(),
      labels: true,
    });
    drawTable(items);
  }

  function drawTable(items) {
    const i0 = startIndex();
    const rank = state.metric === "rank";
    const head = h("tr", {}, ...["Anime", "Now", "Best", "Worst", `Change since ${fmtDate(i0)}`].map((t) => h("th", { text: t, scope: "col" })));
    const rows = items.map((a) => {
      const vals = values(a, state.metric).slice(i0).filter((v) => v != null);
      const now = values(a, state.metric)[N - 1];
      const first = vals[0];
      const best = vals.length ? (rank ? Math.min(...vals) : Math.max(...vals)) : null;
      const worst = vals.length ? (rank ? Math.max(...vals) : Math.min(...vals)) : null;
      let change = "–";
      if (now != null && first != null) {
        const diff = rank ? first - now : now - first; // positive = improved
        change = diff === 0 ? "no change" : `${diff > 0 ? "▲" : "▼"} ${rank ? Math.abs(diff) : Math.abs(diff).toFixed(2)}`;
      }
      return h("tr", {}, ...[a.title, fmtVal(now, state.metric), fmtVal(best, state.metric), fmtVal(worst, state.metric), change].map((t) => h("td", { text: t })));
    });
    $("summary").replaceChildren(h("thead", {}, head), h("tbody", {}, ...rows));
  }

  // ---- search ----
  const q = $("q");
  const resultsEl = $("results");
  let active = 0;
  let matches = [];
  function search() {
    const term = q.value.trim().toLowerCase();
    matches = term
      ? anime.filter((a) => (a.title + " " + (a.titleOriginal || "")).toLowerCase().includes(term) && !state.compare.includes(a.id)).slice(0, 12)
      : [];
    active = 0;
    resultsEl.replaceChildren(
      ...matches.map((a, k) =>
        h("li", { role: "option", "aria-selected": String(k === active), onmousedown: (e) => (e.preventDefault(), pick(a)) },
          h("span", { text: a.title }), h("span", { text: a.rank[N - 1] ? `#${a.rank[N - 1]} · ${a.year}` : a.year })),
      ),
    );
    resultsEl.hidden = !matches.length;
    q.setAttribute("aria-expanded", String(!!matches.length));
  }
  function pick(a) {
    q.value = "";
    search();
    if (!toggleCompare(a.id)) $("hint").textContent = `Up to ${MAX_COMPARE} anime at a time — remove one first.`;
  }
  q.addEventListener("input", search);
  q.addEventListener("focus", search);
  q.addEventListener("blur", () => ((resultsEl.hidden = true), q.setAttribute("aria-expanded", "false")));
  q.addEventListener("keydown", (e) => {
    if (!matches.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
      [...resultsEl.children].forEach((li, k) => li.setAttribute("aria-selected", String(k === active)));
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(matches[active]);
    } else if (e.key === "Escape") resultsEl.hidden = true;
  });

  // ---- controls ----
  $("metric").addEventListener("click", (e) => e.target.closest("button") && update({ metric: e.target.closest("button").dataset.v }));
  $("range").addEventListener("click", (e) => e.target.closest("button") && update({ range: +e.target.closest("button").dataset.v }));
  $("top").addEventListener("click", () => update({ compare: anime.filter((a) => a.rank[N - 1]).slice(0, 5).map((a) => a.id) }));
  $("clear").addEventListener("click", () => update({ compare: [] }));

  subscribe((changed) => {
    if (state.view === "compare" && changed.some((k) => ["compare", "metric", "range", "view"].includes(k))) render();
  });
  return { render };
}
