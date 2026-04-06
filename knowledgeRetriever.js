/**
 * 轻量 RAG：本地 txt 分块 + 中文/英文词打分，无需向量库。
 */
const fs = require("fs");
const path = require("path");

const MAX_CHUNK_CHARS = Number(process.env.RAG_CHUNK_CHARS) || 1600;
const TOP_K = Number(process.env.RAG_TOP_K) || 4;
const MAX_TERMS = 80;

function tokenizeQuery(q) {
  const s = (q || "").trim();
  const terms = new Set();
  if (s.length < 2) return [];

  if (s.length <= 40) terms.add(s);

  const zhRuns = s.match(/[\u4e00-\u9fff]+/g) || [];
  for (const run of zhRuns) {
    if (run.length >= 2 && run.length <= 12) terms.add(run);
    const Lmax = Math.min(4, run.length);
    for (let L = 2; L <= Lmax; L++) {
      for (let i = 0; i + L <= run.length; i++) {
        terms.add(run.slice(i, i + L));
        if (terms.size >= MAX_TERMS) return [...terms];
      }
    }
  }

  const en = s.match(/[a-zA-Z]{3,}/g) || [];
  for (const w of en) terms.add(w.toLowerCase());

  return [...terms].slice(0, MAX_TERMS);
}

function countOccurrences(haystack, needle) {
  if (!needle || !haystack) return 0;
  let c = 0;
  let i = 0;
  while (true) {
    const j = haystack.indexOf(needle, i);
    if (j === -1) break;
    c++;
    i = j + Math.max(1, needle.length);
  }
  return c;
}

function scoreChunk(chunk, terms) {
  const heading = chunk.heading || "";
  const text = chunk.text || "";
  const hayZh = text + "\n" + heading;
  const hayEn = hayZh.toLowerCase();
  let score = 0;
  for (const t of terms) {
    if (!t) continue;
    if (/[\u4e00-\u9fff]/.test(t)) {
      score += countOccurrences(hayZh, t) * (t.length >= 3 ? 2 : 1);
    } else {
      score += countOccurrences(hayEn, t.toLowerCase()) * 2;
    }
  }
  if (heading && terms.some((t) => t.length >= 2 && heading.includes(t))) {
    score += 4;
  }
  return score;
}

function splitBySize(text, source, heading) {
  const out = [];
  let start = 0;
  while (start < text.length) {
    const piece = text.slice(start, start + MAX_CHUNK_CHARS).trim();
    if (piece) out.push({ source, heading, text: piece });
    start += MAX_CHUNK_CHARS;
  }
  return out;
}

function chunkGuide(filename, raw) {
  const source = filename;
  const parts = raw
    .split(/(?=第\d+章)/g)
    .map((p) => p.trim())
    .filter(Boolean);
  const out = [];
  for (const part of parts) {
    const lines = part.split("\n");
    const headLine = lines[0] || "";
    const heading = headLine.slice(0, 120).trim();

    if (part.length <= MAX_CHUNK_CHARS) {
      out.push({ source, heading: heading || source, text: part });
      continue;
    }

    const subs = part
      .split(/(?=\n\d+\.\d+)/g)
      .map((x) => x.trim())
      .filter(Boolean);
    if (subs.length <= 1) {
      out.push(...splitBySize(part, source, heading || source));
      continue;
    }
    for (const sub of subs) {
      const subHead = (sub.split("\n")[0] || "").slice(0, 80);
      const h = `${heading} ${subHead}`.trim();
      if (sub.length <= MAX_CHUNK_CHARS) {
        out.push({ source, heading: h, text: sub });
      } else {
        out.push(...splitBySize(sub, source, h));
      }
    }
  }
  return out;
}

function chunkGenericFile(filename, raw) {
  const source = filename;
  const text = raw.replace(/\r\n/g, "\n").trim();
  if (!text) return [];

  if (filename.includes("护肤指南") || /^第\d+章/m.test(text)) {
    return chunkGuide(filename, text);
  }

  if (text.length <= MAX_CHUNK_CHARS) {
    return [{ source, heading: filename.replace(/\.txt$/i, ""), text }];
  }

  return splitBySize(text, source, filename.replace(/\.txt$/i, ""));
}

let cache = null;

function loadAllChunks() {
  if (cache) return cache;
  const dir = path.join(__dirname, "knowledge");
  const chunks = [];
  if (!fs.existsSync(dir)) {
    cache = chunks;
    return chunks;
  }
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith(".txt"))
    .sort();
  for (const f of files) {
    const raw = fs.readFileSync(path.join(dir, f), "utf8");
    chunks.push(...chunkGenericFile(f, raw));
  }
  cache = chunks;
  return chunks;
}

function invalidateCache() {
  cache = null;
}

function retrieve(query, k = TOP_K) {
  const all = loadAllChunks();
  const terms = tokenizeQuery(query);
  if (all.length === 0) return { chunks: [] };

  const scored = all.map((c) => ({
    ...c,
    score: terms.length ? scoreChunk(c, terms) : 0,
  }));
  scored.sort((a, b) => b.score - a.score);

  const positive = scored.filter((x) => x.score > 0).slice(0, k);
  if (positive.length > 0) return { chunks: positive };

  return { chunks: scored.slice(0, Math.min(1, scored.length)) };
}

function formatContext(chunks) {
  if (!chunks.length) return "";
  const parts = chunks.map((c, i) => {
    const label = c.heading ? `${c.source} — ${c.heading}` : c.source;
    return `【摘录${i + 1} · ${label}】\n${c.text.trim()}`;
  });
  return parts.join("\n\n---\n\n");
}

module.exports = {
  loadAllChunks,
  retrieve,
  formatContext,
  invalidateCache,
  MAX_CHUNK_CHARS,
  TOP_K,
};
