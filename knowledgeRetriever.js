/**
 * 轻量 RAG：本地 txt 分块 + 中文/英文词打分，无需向量库。
 */
const fs = require("fs");
const path = require("path");

let SYNONYM_GROUPS = [];
try {
  SYNONYM_GROUPS = require(path.join(__dirname, "knowledge", "rag_synonyms"))
    .SYNONYM_GROUPS;
} catch {
  /* 缺省文件时跳过同义扩展 */
}

const MAX_CHUNK_CHARS = Number(process.env.RAG_CHUNK_CHARS) || 1600;
const TOP_K = Number(process.env.RAG_TOP_K) || 4;
const MAX_TERMS = 80;

/** 标题命中乘数（相对正文） */
const HEADING_HIT_MULT = Number(process.env.RAG_HEADING_MULT) || 2.8;
/** 正文命中乘数 */
const BODY_HIT_MULT = Number(process.env.RAG_BODY_MULT) || 1;

/**
 * 用户问题中更像「名词/实体」的中文词：纯汉字且长度≥3（如「水杨酸」「神经酰胺」）在命中时额外加权。
 */
function nounEntityBoost(t) {
  if (!t || t.length < 3) return 1;
  if (!/^[\u4e00-\u9fff]+$/.test(t)) return 1;
  if (t.length >= 5) return 2.2;
  if (t.length >= 4) return 2.0;
  return 1.65;
}

/** 原逻辑：中文检索词≥3字的基础档更高 */
function zhCharTier(t) {
  return /[\u4e00-\u9fff]/.test(t) && t.length >= 3 ? 2 : 1;
}

/**
 * 若 query 中某词与同组任一词匹配（相等或相互包含，词长≥2），将该组全部词加入检索。
 */
function expandWithSynonyms(terms) {
  if (!SYNONYM_GROUPS.length || !terms.length) return terms;

  function termMatchesGroupMember(t, w) {
    if (!t || !w) return false;
    if (t === w) return true;
    if (t.length >= 2 && w.length >= 2) {
      if (t.includes(w) || w.includes(t)) return true;
    }
    return false;
  }

  const base = new Set(terms);
  const extra = new Set();
  for (const t of terms) {
    for (const group of SYNONYM_GROUPS) {
      const hit = group.some((w) => termMatchesGroupMember(t, w));
      if (hit) group.forEach((w) => w && extra.add(w));
    }
  }

  const out = [...terms];
  for (const x of extra) {
    if (out.length >= MAX_TERMS) break;
    if (!base.has(x)) out.push(x);
  }
  return out;
}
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
  let score = 0;
  for (const t of terms) {
    if (!t) continue;
    if (/[\u4e00-\u9fff]/.test(t)) {
      const tier = zhCharTier(t);
      const noun = nounEntityBoost(t);
      const h = countOccurrences(heading, t);
      const b = countOccurrences(text, t);
      score += h * tier * HEADING_HIT_MULT * noun;
      score += b * tier * BODY_HIT_MULT * noun;
    } else {
      const low = t.toLowerCase();
      const hayH = heading.toLowerCase();
      const hayB = text.toLowerCase();
      const enBoost = low.length >= 6 ? 1.35 : 1;
      score +=
        countOccurrences(hayH, low) * 2 * HEADING_HIT_MULT * enBoost;
      score += countOccurrences(hayB, low) * 2 * BODY_HIT_MULT * enBoost;
    }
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

/**
 * @returns {{ chunks: Array, knowledgeHit: boolean }}
 * knowledgeHit 为 true 表示至少有一条 score>0 的摘录；否则不调知识库上下文，由模型通用回答。
 */
function retrieve(query, k = TOP_K) {
  const all = loadAllChunks();
  const rawTerms = tokenizeQuery(query);
  const terms = expandWithSynonyms(rawTerms);
  if (all.length === 0) {
    return { chunks: [], knowledgeHit: false };
  }

  const scored = all.map((c) => ({
    ...c,
    score: terms.length ? scoreChunk(c, terms) : 0,
  }));
  scored.sort((a, b) => b.score - a.score);

  const positive = scored.filter((x) => x.score > 0).slice(0, k);
  if (positive.length > 0) {
    return { chunks: positive, knowledgeHit: true };
  }

  return { chunks: [], knowledgeHit: false };
}

function formatContext(chunks) {
  if (!chunks.length) return "";
  const parts = chunks.map((c, i) => {
    const label = c.heading ? `${c.source} — ${c.heading}` : c.source;
    return `[参考段落 ${i + 1} · ${label}]\n${c.text.trim()}`;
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
