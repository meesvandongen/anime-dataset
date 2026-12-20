// Shared data + state. Views subscribe to `state` changes; the URL hash mirrors it.
const res = await fetch("history.json");
if (!res.ok) throw new Error(`history.json: ${res.status}`);
export const data = await res.json();
export const { dates, anime } = data;
export const TOP_N = data.topN;
export const N = dates.length;
export const T = dates.map((d) => Date.parse(d + "T00:00:00Z"));
export const byId = new Map(anime.map((a) => [a.id, a]));
export const MAX_COMPARE = 8;
export const VIEWS = ["explore", "heatmap", "compare"];

export const state = {
  view: "explore",
  cursor: N - 1, // index into dates, shared by Explore, Heatmap and the detail drawer
  compare: [], // anime ids on the Compare chart
  metric: "rank",
  range: 0, // days; 0 = all
  detail: null, // anime id shown in the drawer
};

// ---- subscriptions -----------------------------------------------------------
const subs = new Set();
export const subscribe = (fn) => (subs.add(fn), () => subs.delete(fn));
export function update(patch) {
  const changed = Object.keys(patch).filter((k) => state[k] !== patch[k]);
  if (!changed.length) return;
  Object.assign(state, patch);
  if (changed.includes("compare")) syncSlots();
  subs.forEach((fn) => fn(changed));
  scheduleHash();
}

/** Tell every subscriber that everything changed (initial paint). */
export const emitAll = () => subs.forEach((fn) => fn(Object.keys(state)));

// ---- compare colours: a slot stays with its anime while it is on the chart -----
export const slotOf = new Map();
function syncSlots() {
  for (const id of [...slotOf.keys()]) if (!state.compare.includes(id)) slotOf.delete(id);
  for (const id of state.compare) {
    if (slotOf.has(id)) continue;
    const used = new Set(slotOf.values());
    for (let s = 1; s <= MAX_COMPARE; s++)
      if (!used.has(s)) {
        slotOf.set(id, s);
        break;
      }
  }
}
export const colorOf = (id) => `var(--series-${slotOf.get(id) ?? 1})`;
export function toggleCompare(id) {
  if (state.compare.includes(id)) update({ compare: state.compare.filter((x) => x !== id) });
  else if (state.compare.length < MAX_COMPARE) update({ compare: [...state.compare, id] });
  else return false;
  return true;
}

// ---- formatting / lookup helpers ---------------------------------------------
export const TYPE_LABEL = {
  tv: "TV",
  movie: "Movie",
  ova: "OVA",
  ona: "ONA",
  special: "Special",
  tv_special: "TV special",
  music: "Music",
  cm: "CM",
  pv: "PV",
};
export const typeLabel = (t) => TYPE_LABEL[t] ?? (t || "");
export const imageUrl = (a) => `https://cdn.myanimelist.net/images/anime/${a.image}.jpg`;
export const malUrl = (a) => `https://myanimelist.net/anime/${a.id}`;

export function fmtDate(i, long = true) {
  return new Date(T[i]).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: long ? "numeric" : undefined,
    timeZone: "UTC",
  });
}

/** Largest index whose date is at least `days` before date `i`, or -1 if the data does not reach that far. */
export function idxDaysBefore(i, days) {
  const target = T[i] - days * 86400000;
  if (T[0] > target) return -1;
  let lo = 0;
  let hi = i;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (T[mid] <= target) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function startIndex() {
  return state.range ? Math.max(0, idxDaysBefore(N - 1, state.range)) : 0;
}

// ---- url hash ----------------------------------------------------------------
let hashTimer = 0;
function scheduleHash() {
  clearTimeout(hashTimer);
  hashTimer = setTimeout(() => {
    const p = new URLSearchParams({ view: state.view, d: dates[state.cursor] });
    if (state.compare.length) p.set("ids", state.compare.join(","));
    if (state.metric !== "rank") p.set("metric", state.metric);
    if (state.range) p.set("range", state.range);
    if (state.detail != null) p.set("open", state.detail);
    history.replaceState(null, "", "#" + p);
  }, 150);
}
export function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const patch = {};
  if (VIEWS.includes(p.get("view"))) patch.view = p.get("view");
  const d = dates.indexOf(p.get("d"));
  if (d >= 0) patch.cursor = d;
  patch.compare = (p.get("ids") || "")
    .split(",")
    .map(Number)
    .filter((id) => byId.has(id))
    .slice(0, MAX_COMPARE);
  if (!p.has("ids")) patch.compare = anime.filter((a) => a.rank[N - 1]).slice(0, 5).map((a) => a.id);
  patch.metric = p.get("metric") === "score" ? "score" : "rank";
  patch.range = ["30", "90", "365"].includes(p.get("range")) ? +p.get("range") : 0;
  const open = Number(p.get("open"));
  patch.detail = byId.has(open) ? open : null;
  syncSlotsFor(patch.compare);
  update(patch);
}
function syncSlotsFor(ids) {
  state.compare = ids;
  syncSlots();
}
