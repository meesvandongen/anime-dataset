// Builds the data behind the "ranks over time" site by walking the git history
// of data/anime.csv. Output: site/history.json
//
// Usage: bun run history
//
// One snapshot per day (the last commit of each day) is used. Only anime that
// were ever within the top TOP_N of the MyAnimeList ranking are kept, which
// keeps the file small enough to ship to a browser.

import { spawnSync } from "child_process";
import fs from "fs";

const TOP_N = 500;
const CSV_PATH = "data/anime.csv";
const OUT_PATH = "site/history.json";

function git(args: string[]): string {
  const res = spawnSync("git", args, {
    encoding: "utf-8",
    maxBuffer: 1024 * 1024 * 512,
  });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")}: ${res.stderr}`);
  return res.stdout;
}

/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, newlines). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    let field: string;
    if (text.charCodeAt(i) === 34) {
      // quoted field: scan for the closing quote with indexOf
      let j = i + 1;
      field = "";
      for (;;) {
        const q = text.indexOf('"', j);
        if (q === -1) {
          field += text.slice(j);
          i = n;
          break;
        }
        field += text.slice(j, q);
        if (text.charCodeAt(q + 1) === 34) {
          field += '"';
          j = q + 2;
        } else {
          i = q + 1;
          break;
        }
      }
    } else {
      let j = i;
      while (j < n) {
        const c = text.charCodeAt(j);
        if (c === 44 || c === 10 || c === 13) break;
        j++;
      }
      field = text.slice(i, j);
      i = j;
    }
    row.push(field);
    const c = text.charCodeAt(i);
    if (c === 44) i++;
    else {
      // end of record (or end of input)
      if (c === 13 && text.charCodeAt(i + 1) === 10) i++;
      i++;
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    }
  }
  if (row.length) rows.push(row);
  return rows;
}

// --- 1. pick the last commit of each (UTC) day -------------------------------
const log = git(["log", "--format=%H %cs", "--", CSV_PATH])
  .trim()
  .split("\n")
  .map((l) => l.split(" "));
// log is newest first; the first hit for a date is the last commit of that day
const perDay = new Map<string, string>();
for (const [sha, date] of log) if (!perDay.has(date)) perDay.set(date, sha);
const days = [...perDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
console.log(`${log.length} commits -> ${days.length} daily snapshots`);

// --- 2. stream every snapshot through one `git cat-file --batch` -------------
function* readBlobs(specs: string[]): Generator<Buffer | null> {
  // batches keep each git invocation (and its output buffer) small, and
  // yielding lets callers drop each snapshot before the next is parsed
  for (let i = 0; i < specs.length; i += 40) {
    const batch = specs.slice(i, i + 40);
    const res = spawnSync("git", ["cat-file", "--batch"], {
      input: batch.join("\n") + "\n",
      maxBuffer: 1024 * 1024 * 1024,
    });
    if (res.status !== 0) throw new Error(`git cat-file failed: ${res.stderr}`);
    const buf = res.stdout;
    let pos = 0;
    for (const spec of batch) {
      const eol = buf.indexOf(10, pos);
      const header = buf.toString("utf-8", pos, eol).split(" ");
      if (header[1] === "missing") {
        // e.g. a commit where the file did not exist
        yield null;
        pos = eol + 1;
        continue;
      }
      if (header[1] !== "blob") throw new Error(`bad object: ${spec}`);
      const size = parseInt(header[2]);
      yield buf.subarray(eol + 1, eol + 1 + size);
      pos = eol + 1 + size + 1;
    }
  }
}

const blobs = readBlobs(days.map(([, sha]) => `${sha}:${CSV_PATH}`));

// --- 3. parse snapshots ------------------------------------------------------
// Memory matters here: ~25k anime x ~1000 days. Keep dense typed arrays per
// anime (rank, score x100) instead of per-snapshot maps, and only the most
// recent metadata. (A Map-per-snapshot version gets OOM-killed on CI runners.)
type Meta = { title: string; titleEn: string; image: string; type: string; year: string };
const ranks = new Map<number, Uint16Array>();
const scores = new Map<number, Uint16Array>();
const metas = new Map<number, Meta>();
const rankedDays: number[] = []; // indices into `days` that have a rank column
let i = -1;
for (const blob of blobs) {
  i++;
  if (!blob) continue;
  const table = parseCsv(new TextDecoder().decode(blob));
  const head = table[0];
  const col = (name: string) => head.indexOf(name);
  const [cId, cRank, cMean] = ["id", "rank", "mean"].map(col);
  if (cRank === -1) continue; // earliest snapshots have no rank column
  const [cTitle, cEn, cImg, cType, cStart] = ["title", "titleEn", "image", "media_type", "start_date"].map(col);
  const k = rankedDays.length;
  rankedDays.push(i);
  for (let r = 1; r < table.length; r++) {
    const f = table[r];
    const rank = parseInt(f[cRank]);
    if (!rank) continue;
    const id = parseInt(f[cId]);
    let rk = ranks.get(id);
    if (!rk) {
      rk = new Uint16Array(days.length);
      ranks.set(id, rk);
      scores.set(id, new Uint16Array(days.length));
    }
    rk[k] = Math.min(rank, 65535);
    scores.get(id)![k] = Math.round((parseFloat(f[cMean]) || 0) * 100);
    // later snapshots overwrite earlier ones, so this ends up as the latest
    metas.set(id, {
      title: f[cTitle],
      titleEn: f[cEn],
      image: f[cImg],
      type: f[cType],
      year: (f[cStart] || "").slice(0, 4),
    });
  }
}
const dates = rankedDays.map((d) => days[d][0]);
console.log(`${dates.length} snapshots with rank data (${dates[0]} .. ${dates.at(-1)})`);

// --- 4. keep anime that were ever in the top N -------------------------------
const anime = [];
for (const [id, rk] of ranks) {
  let best = Infinity;
  for (let k = 0; k < dates.length; k++) if (rk[k] && rk[k] < best) best = rk[k];
  if (best > TOP_N) continue;
  const m = metas.get(id)!;
  anime.push({
    id,
    title: m.titleEn || m.title,
    titleOriginal: m.titleEn && m.titleEn !== m.title ? m.title : undefined,
    image: m.image,
    type: m.type,
    year: m.year,
    // 0 = not ranked in that snapshot. Score is stored as an integer (x100).
    rank: Array.from(rk.subarray(0, dates.length)),
    score: Array.from(scores.get(id)!.subarray(0, dates.length)),
  });
}
// order by latest rank (unranked last), so the default selection is "today's top"
const last = dates.length - 1;
anime.sort((a, b) => (a.rank[last] || 1e9) - (b.rank[last] || 1e9) || a.id - b.id);

fs.mkdirSync("site", { recursive: true });
fs.writeFileSync(
  OUT_PATH,
  JSON.stringify({ generated: new Date().toISOString(), topN: TOP_N, dates, anime }),
);
console.log(`${anime.length} anime -> ${OUT_PATH} (${(fs.statSync(OUT_PATH).size / 1024).toFixed(0)} KiB)`);
