// SkinCare Pal — 静态页面 + DeepSeek Chat API 代理
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const { loadAllChunks, retrieve, formatContext } = require("./knowledgeRetriever");
const { getWeatherContextForChat } = require("./weatherSkincare");

const app = express();
const port = Number(process.env.PORT) || 3000;
const root = __dirname;

app.use(cors());

const DEEPSEEK_API_KEY = (process.env.DEEPSEEK_API_KEY || "").trim();
const DEEPSEEK_API_URL =
  process.env.DEEPSEEK_API_URL || "https://api.deepseek.com/v1/chat/completions";
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";
const DEFAULT_CITY = (process.env.DEFAULT_CITY || "北京").trim() || "北京";
/** 可选：当 DEFAULT_CITY 为地级市时填省全称（如 四川省），地理编码更准确 */
const DEFAULT_PROVINCE = (process.env.DEFAULT_PROVINCE || "").trim();

app.use(express.json({ limit: "512kb" }));

function buildUserLocationPreamble(cityRaw, provinceRaw, useDefault, defaultCityLabel) {
  const city = typeof cityRaw === "string" ? cityRaw.trim() : "";
  const prov = typeof provinceRaw === "string" ? provinceRaw.trim() : "";
  if (city) {
    if (prov) {
      return (
        `【用户设置的地区】${prov} · ${city}。本轮回答必须与该地区一致；涉及气候、季节、湿度或防晒时，请按该城市作答，禁止改成其他城市。\n\n`
      );
    }
    return (
      `【用户设置的城市】${city}。本轮回答必须与该城市/地区一致，禁止擅自换成其他城市。\n\n`
    );
  }
  if (useDefault && defaultCityLabel) {
    return (
      `【用户设置的定位】使用应用默认城市「${defaultCityLabel}」。本轮可结合该地气候习惯作答，勿与其它城市混淆。\n\n`
    );
  }
  return "";
}

async function deepseekChat(systemPrompt, userMessage) {
  const body = {
    model: DEEPSEEK_MODEL,
    messages: [
      {
        role: "system",
        content: systemPrompt || "你是一位有帮助的助手。",
      },
      { role: "user", content: userMessage },
    ],
    stream: false,
  };

  const response = await fetch(DEEPSEEK_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
    },
    body: JSON.stringify(body),
  });

  const raw = await response.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error((raw && raw.slice(0, 500)) || response.statusText);
  }

  if (!response.ok) {
    const msg =
      data.error?.message ||
      data.message ||
      (typeof data.error === "string" ? data.error : null) ||
      raw.slice(0, 400);
    throw new Error(msg);
  }

  const reply = data.choices?.[0]?.message?.content;
  if (!reply || typeof reply !== "string") {
    throw new Error("模型未返回文本");
  }
  return reply.trim();
}

app.get("/api/health", (req, res) => {
  let ragChunkCount = 0;
  try {
    ragChunkCount = loadAllChunks().length;
  } catch {
    ragChunkCount = -1;
  }
  res.json({
    ok: true,
    deepseekConfigured: Boolean(DEEPSEEK_API_KEY),
    port: Number(port),
    ragChunkCount,
    defaultCity: DEFAULT_CITY,
  });
});

function injectBackendOrigin(html, req) {
  const host = req.get("host") || `127.0.0.1:${port}`;
  const proto = req.protocol === "https" ? "https" : "http";
  const origin = `${proto}://${host}`;
  const inject = `<script>window.__SKIN_BACKEND_ORIGIN__=${JSON.stringify(
    origin
  )};<\/script>`;
  if (html.includes("__SKIN_BACKEND_ORIGIN__")) return html;
  return html.replace("</head>", `${inject}\n</head>`);
}

function serveIndex(req, res, next) {
  const indexPath = path.join(root, "index.html");
  fs.readFile(indexPath, "utf8", (err, html) => {
    if (err) return next(err);
    res.type("html").send(injectBackendOrigin(html, req));
  });
}

app.get("/", serveIndex);
app.get("/index.html", serveIndex);

app.post("/api/chat", async (req, res) => {
  const {
    message,
    systemPrompt,
    latitude,
    longitude,
    city,
    province,
    useServerDefaultLocation,
  } = req.body || {};

  if (!message || typeof message !== "string") {
    return res.status(400).json({ error: "缺少 message", reply: null });
  }
  if (!DEEPSEEK_API_KEY) {
    return res.status(503).json({
      error:
        "未检测到 API 密钥：请在项目根目录创建 .env 文件并写入 DEEPSEEK_API_KEY=sk-…，或在启动前执行 $env:DEEPSEEK_API_KEY=\"sk-…\"，然后重新 npm start。不要用 file:// 打开页面，请使用 http://localhost:3000。",
      reply: null,
    });
  }

  try {
    const noRepeatWelcome =
      "\n\n【输出硬性要求】页面顶部已有欢迎语；回复中不得出现自我介绍或「你好呀、嗨、我是芙芙、护肤小助手」等开场寒暄。首句必须直接针对用户当前问题（可用「了解～」等极短承接后立即进入正文）。对用户回复须为纯文本：不要使用 *、**、#、反引号等 Markdown。不要向用户提及「知识库、摘录、手册章节、某部分有详细分类」等内部元信息。";
    const ragHint =
      "\n\n【资料使用】「参考资料段落」请内化后用自然口语作答，勿暴露资料结构或段落编号。「当地天气参考」：仅当用户问题明显涉及天气/气候与护肤，或用户明确表示要结合当地天气时，才在正文中引用其中的具体数据；一般护肤问题以通用建议为主，勿每条回复都挂钩天气数字。「用户设置的地区/城市」用于地区一致性与备用，勿与用户所选地区矛盾。未提及处勿编造。";
    const fullSystem = ((systemPrompt || "").trim() + noRepeatWelcome + ragHint).trim();

    const trimmedMsg = message.trim();
    const { chunks, knowledgeHit } = retrieve(trimmedMsg);
    const kb = formatContext(chunks);

    let lat = latitude;
    let lon = longitude;
    if (typeof lat === "string" && /^\s*-?\d/.test(lat)) lat = Number(lat);
    if (typeof lon === "string" && /^\s*-?\d/.test(lon)) lon = Number(lon);

    const locPreamble = buildUserLocationPreamble(
      city,
      province,
      useServerDefaultLocation,
      DEFAULT_CITY
    );

    const { weatherBlock } = await getWeatherContextForChat(trimmedMsg, {
      latitude: lat,
      longitude: lon,
      city: typeof city === "string" ? city : "",
      province: typeof province === "string" ? province : "",
      defaultCity: DEFAULT_CITY,
      defaultProvince: DEFAULT_PROVINCE,
      useDefaultLocation: Boolean(useServerDefaultLocation),
    });

    const weatherPart = weatherBlock ? `${weatherBlock}\n\n---\n\n` : "";

    let userPayload;
    if (knowledgeHit && kb.length > 0) {
      const weatherTail =
        weatherBlock &&
        `\n\n【作答衔接·天气参考】上文可能含当地天气参考。若用户本轮未明确谈天气/气候或与当地环境相关的护肤：请先给通用护肤建议，正文中勿写气温湿度紫外线等具体数值；答完后至多一句询问是否需要结合其所在城市天气做补充。若用户明确要天气向建议或问题本身与天气强相关，再引用数据针对性作答。若用户未表态要天气建议或已转问别的新问题，则勿再提天气数字与追问。\n`;
      userPayload =
        `${locPreamble}` +
        `${weatherPart}` +
        `以下为与你内部作答相关的参考资料段落（勿向用户复述「参考资料」字样或段落标签）。\n\n${kb}\n\n---\n` +
        (weatherTail || "") +
        `\n用户问题：\n${trimmedMsg}`;
    } else if (weatherBlock) {
      const noKbWeather =
        "【资料状态】未检索到与问题匹配的参考资料。已附当地天气参考（内部用）。请基于通用护肤常识作答；勿引用虚构文档。若用户未明确谈天气/气候类护肤：正文不要写具体气温湿度紫外线数字，不要使用「未找到相关知识，以下为通用建议：」句式，首句直接给通用实用建议，末句可至多一句问是否要结合当地天气补充。若用户明确要天气向建议或问题与天气强相关，再结合天气参考中的数据作答。\n\n";
      userPayload = `${locPreamble}${weatherPart}${noKbWeather}用户问题：\n${trimmedMsg}`;
    } else {
      const noKbInstruction =
        "【资料状态】未检索到与问题匹配的参考资料。请直接基于通用护肤常识回答，不要引用虚构的文档。\n" +
        "要求：在回复最开头单独一行写：「未找到相关知识，以下为通用建议：」；换行后再写实质内容。\n\n";
      userPayload = `${locPreamble}${noKbInstruction}用户问题：\n${trimmedMsg}`;
    }

    const reply = await deepseekChat(fullSystem, userPayload);
    res.json({ reply });
  } catch (err) {
    console.error("DeepSeek 请求失败:", err.message || err);
    res.status(502).json({
      error: err.message || "调用 DeepSeek 失败",
      reply: null,
    });
  }
});

// 静态资源（/ 与 /index.html 已由上方注入逻辑处理）
app.use(express.static(root, { index: false }));

// 未匹配的请求：避免只看到浏览器笼统的「无效响应」，并提示必须带端口 :3000
app.use((req, res) => {
  const wantJson = req.path.startsWith("/api");
  if (wantJson) {
    return res.status(404).json({
      error: `无此接口: ${req.method} ${req.path}`,
      hint: `正确示例: http://127.0.0.1:${port}/api/health`,
    });
  }
  res.status(404).type("html").send(`<!DOCTYPE html>
<meta charset="utf-8"><title>404</title>
<body style="font-family:sans-serif;padding:1.5rem;">
<p>未找到路径 <code>${req.path}</code></p>
<p>请先在本机执行 <code>npm start</code>，再在地址栏输入<strong>完整地址</strong>（必须含端口 <strong>:${port}</strong>）：</p>
<p><a href="http://127.0.0.1:${port}/">http://127.0.0.1:${port}/</a></p>
<p>不要只输入 <code>127.0.0.1</code>（会变成默认 80 端口，容易 404）。请使用 <code>http://</code> 而非 <code>https://</code>。</p>
</body>`);
});

// 显式监听 IPv4，避免部分环境下仅 IPv6 监听导致 127.0.0.1 访问异常
app.listen(port, "0.0.0.0", () => {
  const keyHint = DEEPSEEK_API_KEY
    ? `密钥已加载（${DEEPSEEK_API_KEY.slice(0, 7)}…）`
    : "未加载 DEEPSEEK_API_KEY，请配置 .env 或环境变量";
  console.log(`SkinCare Pal:`);
  console.log(`  → http://127.0.0.1:${port}/`);
  console.log(`  → http://localhost:${port}/`);
  console.log(`模型: ${DEEPSEEK_MODEL} | ${keyHint}`);
  console.log(`默认城市（天气兜底）: ${DEFAULT_CITY}`);
  console.log(`根目录: ${root}`);
  console.log(
    `自检: 打开 http://127.0.0.1:${port}/api/health 应看到 {"ok":true,...}`
  );
  try {
    const n = loadAllChunks().length;
    console.log(`知识库: ${n} 条文本块（knowledge/*.txt，轻量 RAG）`);
  } catch (e) {
    console.warn("知识库加载失败:", e.message);
  }
});
