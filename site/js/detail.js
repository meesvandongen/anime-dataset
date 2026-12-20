// Detail drawer: one anime's history, with the shared date cursor marked on the charts.
import {
  byId, N, dates, state, update, subscribe, fmtDate, toggleCompare, imageUrl, malUrl, typeLabel, MAX_COMPARE,
} from "./store.js";
import { createLineChart } from "./linechart.js";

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
const seriesOf = (a, metric) => ({
  id: a.id,
  name: a.title,
  color: "var(--accent)",
  values: metric === "rank" ? a.rank.map((v) => v || null) : a.score.map((v) => (v ? v / 100 : null)),
});

export function initDetail() {
  const drawer = document.getElementById("drawer");
  let shownId = null;
  let charts = null;
  let nodes = null;

  function build(a) {
    shownId = a.id;
    const img = h("img", { src: imageUrl(a), alt: "", loading: "lazy", referrerpolicy: "no-referrer", width: 72, height: 102 });
    img.addEventListener("error", () => img.remove());
    const rankHost = h("div", { class: "mini-chart" });
    const scoreHost = h("div", { class: "mini-chart" });
    nodes = {
      stats: h("dl", { class: "stats" }),
      pin: h("button", { type: "button", class: "ghost", onclick: () => {
        if (!toggleCompare(a.id)) pinHint.textContent = `Compare holds up to ${MAX_COMPARE} anime — remove one first.`;
      } }),
    };
    const pinHint = h("p", { class: "hint", role: "status" });
    nodes.pinHint = pinHint;
    drawer.replaceChildren(
      h("button", { type: "button", class: "close", "aria-label": "Close details", text: "×", onclick: () => update({ detail: null }) }),
      h(
        "div",
        { class: "dh" },
        img,
        h(
          "div",
          {},
          h("h2", { text: a.title }),
          a.titleOriginal ? h("p", { class: "muted", text: a.titleOriginal }) : "",
          h("p", { class: "muted", text: [a.year, typeLabel(a.type)].filter(Boolean).join(" · ") }),
        ),
      ),
      nodes.stats,
      h("h3", { text: "Rank" }),
      rankHost,
      h("h3", { text: "Score" }),
      scoreHost,
      h("div", { class: "actions" }, nodes.pin, h("a", { href: malUrl(a), target: "_blank", rel: "noopener", text: "MyAnimeList ↗" })),
      pinHint,
    );
    const pick = (i) => update({ cursor: i });
    charts = {
      rank: createLineChart(rankHost, { onPick: pick, label: `${a.title} rank over time` }),
      score: createLineChart(scoreHost, { onPick: pick, label: `${a.title} score over time` }),
    };
    charts.a = a;
  }

  function refresh() {
    const a = charts.a;
    const cur = state.cursor;
    charts.rank.update({ series: [seriesOf(a, "rank")], metric: "rank", i0: 0, marker: cur });
    charts.score.update({ series: [seriesOf(a, "score")], metric: "score", i0: 0, marker: cur });
    let best = Infinity, bestI = 0, worst = 0, peak = 0, peakI = 0;
    for (let i = 0; i < N; i++) {
      const r = a.rank[i];
      if (r && r < best) (best = r), (bestI = i);
      if (r > worst) worst = r;
      if (a.score[i] > peak) (peak = a.score[i]), (peakI = i);
    }
    const rn = a.rank[cur];
    const stat = (k, v, sub) => [h("dt", { text: k }), h("dd", {}, h("strong", { text: v }), sub ? h("small", { text: sub }) : "")];
    nodes.stats.replaceChildren(
      ...stat(`Rank on ${fmtDate(cur)}`, rn ? "#" + rn : "unranked"),
      ...stat(`Score on ${fmtDate(cur)}`, a.score[cur] ? (a.score[cur] / 100).toFixed(2) : "–"),
      ...stat("Best rank", isFinite(best) ? "#" + best : "–", isFinite(best) ? fmtDate(bestI) : ""),
      ...stat("Peak score", peak ? (peak / 100).toFixed(2) : "–", peak ? fmtDate(peakI) : ""),
    );
    const pinned = state.compare.includes(a.id);
    nodes.pin.textContent = pinned ? "Remove from Compare" : "Add to Compare";
  }

  subscribe((changed) => {
    if (state.detail == null) {
      drawer.hidden = true;
      document.body.classList.remove("drawer-open");
      shownId = null;
      return;
    }
    const a = byId.get(state.detail);
    drawer.hidden = false;
    document.body.classList.add("drawer-open");
    if (shownId !== a.id) {
      build(a);
      drawer.scrollTop = 0;
    }
    if (changed.some((k) => ["detail", "cursor", "compare"].includes(k))) {
      nodes.pinHint.textContent = "";
      requestAnimationFrame(refresh);
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.detail != null && !e.target.closest("input, select")) update({ detail: null });
  });
}
