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
type Snap = {
  date: string;
  rows: Map<number, { rank: number; score: number }>;
  meta: Map<number, { title: string; titleEn: string; image: string; type: string; year: string }>;
};
const snaps: Snap[] = [];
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
  const rows: Snap["rows"] = new Map();
  const meta: Snap["meta"] = new Map();
  for (let r = 1; r < table.length; r++) {
    const f = table[r];
    const rank = parseInt(f[cRank]);
    if (!rank) continue;
    const id = parseInt(f[cId]);
    rows.set(id, { rank, score: parseFloat(f[cMean]) || 0 });
    meta.set(id, {
      title: f[cTitle],
      titleEn: f[cEn],
      image: f[cImg],
      type: f[cType],
      year: (f[cStart] || "").slice(0, 4),
    });
  }
  snaps.push({ date: days[i][0], rows, meta });
}
console.log(`${snaps.length} snapshots with rank data (${snaps[0].date} .. ${snaps.at(-1)!.date})`);

// --- 4. keep anime that were ever in the top N -------------------------------
const keep = new Set<number>();
for (const s of snaps) for (const [id, v] of s.rows) if (v.rank <= TOP_N) keep.add(id);

const anime = [...keep].map((id) => {
  let m: Snap["meta"] extends Map<number, infer V> ? V : never = undefined as any;
  for (let i = snaps.length - 1; i >= 0 && !m; i--) m = snaps[i].meta.get(id)!;
  return {
    id,
    title: m.titleEn || m.title,
    titleOriginal: m.titleEn && m.titleEn !== m.title ? m.title : undefined,
    image: m.image,
    type: m.type,
    year: m.year,
    // 0 = not ranked in that snapshot. Score is stored as an integer (x100).
    rank: snaps.map((s) => s.rows.get(id)?.rank ?? 0),
    score: snaps.map((s) => Math.round((s.rows.get(id)?.score ?? 0) * 100)),
  };
});
// order by latest rank (unranked last), so the default selection is "today's top"
const last = snaps.length - 1;
anime.sort((a, b) => (a.rank[last] || 1e9) - (b.rank[last] || 1e9) || a.id - b.id);

fs.mkdirSync("site", { recursive: true });
fs.writeFileSync(
  OUT_PATH,
  JSON.stringify({ generated: new Date().toISOString(), topN: TOP_N, dates: snaps.map((s) => s.date), anime }),
);
console.log(`${anime.length} anime -> ${OUT_PATH} (${(fs.statSync(OUT_PATH).size / 1024).toFixed(0)} KiB)`);
