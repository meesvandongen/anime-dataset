import { state, update, subscribe, readHash, emitAll, fmtDate, data, N, VIEWS } from "./js/store.js";
import { initExplore } from "./js/explore.js";
import { initHeatmap } from "./js/heatmap.js";
import { initCompare } from "./js/compare.js";
import { initDetail } from "./js/detail.js";

const $ = (id) => document.getElementById(id);

$("lede").textContent =
  `Daily MyAnimeList rankings from ${fmtDate(0)} to ${fmtDate(N - 1)} (${N} days), reconstructed from the git history of this dataset. ` +
  `Scrub through time in Explore, see everything at once in the Heatmap, or pick favourites in Compare.`;
$("topn").textContent = data.topN;

function showView() {
  for (const v of VIEWS) $("v-" + v).hidden = v !== state.view;
  for (const b of $("tabs").children) {
    if (b.dataset.v === state.view) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
}
$("tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) update({ view: b.dataset.v });
});

initDetail();
initExplore();
initHeatmap();
initCompare();
subscribe((changed) => changed.includes("view") && showView());
window.addEventListener("hashchange", readHash);

// first paint: apply the URL (or defaults), then let every view render itself
readHash();
showView();
emitAll();
