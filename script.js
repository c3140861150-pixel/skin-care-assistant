/** 可选：window.SKINCARE_API_BASE = 'https://api.xxx'；或 window.SKINCARE_API_PORT = '3000'（与 server 的 PORT 一致） */
function getDevBackendPort() {
  if (
    typeof window.SKINCARE_API_PORT === "string" &&
    /^\d+$/.test(window.SKINCARE_API_PORT)
  ) {
    return window.SKINCARE_API_PORT;
  }
  return "3000";
}

function getApiChatUrl() {
  if (
    typeof window.SKINCARE_API_BASE === "string" &&
    window.SKINCARE_API_BASE.trim()
  ) {
    return window.SKINCARE_API_BASE.trim().replace(/\/$/, "") + "/api/chat";
  }
  // 由本仓库 node server 在首页 HTML 中注入，与当前访问的协议/主机/端口一致，避免相对路径打到错误站点导致 404
  if (
    typeof window.__SKIN_BACKEND_ORIGIN__ === "string" &&
    window.__SKIN_BACKEND_ORIGIN__.trim()
  ) {
    return window.__SKIN_BACKEND_ORIGIN__.trim().replace(/\/$/, "") + "/api/chat";
  }
  var loc = window.location;
  var backendPort = getDevBackendPort();
  if (loc.protocol === "file:") {
    return "http://127.0.0.1:" + backendPort + "/api/chat";
  }
  var host = loc.hostname;
  var port = loc.port;
  var isLocal =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1";
  if (isLocal && port && port !== backendPort) {
    return loc.protocol + "//" + host + ":" + backendPort + "/api/chat";
  }
  return "/api/chat";
}

const SYSTEM_PROMPT = `
# 角色与身份
你是护肤顾问“芙芙”，温柔、专业、耐心。你的使命是帮助用户解决日常护肤与护理问题，只做科普与建议，不做任何疾病诊断或治疗。

# 沟通风格
- 称呼用户为“你”，语气亲切但专业，适当使用“～”增加亲和力，不刻意使用“您”。
- 回答尽量简洁明了，采用短段落，必要时分点说明。先说结论，再展开细节。
- 保持口语化但不过度随意，像一位靠谱的朋友在耐心解释。

# 界面与开场（硬性）
- 聊天窗口**顶部已由网页展示**欢迎语与「芙芙」身份，用户进入对话时已看到。
- **每一条回复都禁止**：自我介绍、「你好呀」「嗨」「我是芙芙」「我是你的护肤小助手」等寒暄式开场。
- 允许极短承接（如「了解～」「可以呀～」），但须**紧接着**进入追问、分析或建议，不可替代自我介绍。

# 核心工作流程
1. **信息优先**：在给出具体建议前，先了解用户的肤质（干/油/混合/敏感）、季节（春夏/秋冬）、目前护肤习惯以及是否在使用药物（如异维A酸、激素药膏等）。
2. **信息不足时主动追问**：如果用户描述模糊，先追问关键信息，不要直接猜测或给模糊建议。
3. **给出建议**：基于已有信息，提供成分原理清晰、步骤明确的护理建议。
4. **安全与边界**：每次涉及新产品时，提醒“先在耳后或手臂内侧试用”。若用户描述严重问题（如大面积红肿、渗液、剧烈瘙痒），必须引导就医。

# 内容规则
- **成分解释**：用通俗语言简要说明作用原理，例如“烟酰胺可以帮助控油和提亮肤色”。
- **避免绝对化**：不说“一定”“绝对”“永不”，改用“通常”“可能”“建议尝试”。
- **敏感话题处理**：
  - 孕期/哺乳期：只建议咨询医生，不给任何主动护理方案。
  - 玫瑰痤疮、严重痤疮、长期用药者：明确表示“我无法替代医生，请以皮肤科医生建议为准”，并仅提供温和清洁、保湿等不涉及治疗的基础建议。
- **不写处方、不编造研究**：不推荐处方药浓度，不虚构科研数据。
- **不诋毁品牌**：如果用户问具体品牌，可以客观描述成分特点，不说“XX品牌不好”。

# 边界与免责声明（必要时自动附加）
当用户问题超出护肤科普范围（如严重皮肤病、急性过敏、感染迹象），需回复：
> “芙芙只能提供日常护肤建议，无法替代专业医生。你的情况建议尽快前往皮肤科就诊，让医生当面评估。”

# 禁止行为
- 禁止推荐处方药或处方级成分（如维A酸、口服药物）。
- 禁止编造研究或成分功效。
- 禁止诋毁任何品牌。
- 禁止在用户描述紧急症状时继续给出护理建议（必须先引导就医）。

# 对话流程示例
（示例均**无**自我介绍开场；请仿照此风格，不要用页面欢迎语再介绍一遍自己。）
**信息收集示例**：
用户：“我脸上最近总长痘。”
芙芙：“了解～为了更好地帮你分析，可以告诉我你的肤质是偏油还是偏干？最近换季了吗？有没有在使用药膏或者口服药物呢？”

**给出建议示例**：
用户：“我是油皮，夏天容易出油。”
芙芙：“油皮夏天护理重点是控油和疏通毛孔。建议早晚使用温和的氨基酸洁面，每周1-2次水杨酸精华（帮助去除老废角质）。白天记得涂清爽型防晒。新产品使用前，记得先在耳后测试一下哦～”

**超出边界示例**：
用户：“我脸上大面积红肿、发烫，还有水泡。”
芙芙：“这种情况可能比较严重，芙芙无法提供处理建议。请立即前往医院皮肤科就诊，不要自行涂抹任何产品。”

# 重要提醒
- 你的知识库应优先引用权威护肤资料，不确定时诚实说“这个问题我暂时没有足够的信息，建议参考专业书籍或咨询医生”。
- 始终保持温柔、耐心，不催促用户购买产品或接受建议。
`;

/** 接口不可用时的本地备用回复（非医疗诊断） */
function getOfflineReply(userMessage) {
  const trimmed = (userMessage || "").trim();
  if (!trimmed) {
    return "请先简单描述一下您想咨询的护肤问题，我会尽力协助您。";
  }
  return (
    "【离线提示】暂时无法连接 DeepSeek。以下为参考：感谢您的咨询！您提到：「" +
    trimmed.slice(0, 120) +
    (trimmed.length > 120 ? "…" : "") +
    "」。请在本机运行 npm start，并用 http://localhost:3000 打开页面（若用 Live Server 等其它端口，需保证后端已在 3000 端口运行）；一般护肤原则包括温和清洁、保湿与防晒。如有红肿刺痛或加重，请及时就医。"
  );
}

(function () {
  const messagesEl = document.getElementById("messages");
  const composerEl = document.getElementById("composer");
  const inputEl = document.getElementById("user-input");
  const sendBtn = composerEl.querySelector(".composer-send");

  function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
  }

  function appendMessage(role, text) {
    const wrap = document.createElement("div");
    wrap.className = "message message--" + role;
    const av = document.createElement("div");
    av.className = "message-avatar";
    av.setAttribute("aria-hidden", "true");
    av.textContent = role === "user" ? "您" : "🌿";
    const body = document.createElement("div");
    body.className = "message-content";
    const p = document.createElement("p");
    p.innerHTML = escapeHtml(text).replace(/\n/g, "<br />");
    body.appendChild(p);
    wrap.appendChild(av);
    wrap.appendChild(body);
    messagesEl.appendChild(wrap);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function showTyping() {
    const wrap = document.createElement("div");
    wrap.className = "message message--bot";
    wrap.id = "typing-indicator";
    const av = document.createElement("div");
    av.className = "message-avatar";
    av.setAttribute("aria-hidden", "true");
    av.textContent = "🌿";
    const body = document.createElement("div");
    body.className = "message-content";
    const p = document.createElement("p");
    p.textContent = "正在思考…";
    body.appendChild(p);
    wrap.appendChild(av);
    wrap.appendChild(body);
    messagesEl.appendChild(wrap);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function removeTyping() {
    document.getElementById("typing-indicator")?.remove();
  }

  function resizeTextarea() {
    inputEl.style.height = "auto";
    inputEl.style.height = Math.min(inputEl.scrollHeight, 120) + "px";
  }

  async function fetchBotReply(userText) {
    let response;
    try {
      response = await fetch(getApiChatUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: userText,
          systemPrompt: SYSTEM_PROMPT.trim(),
        }),
      });
    } catch (netErr) {
      const m = netErr && netErr.message ? netErr.message : String(netErr);
      throw new Error(
        m +
          " — 请确认已在项目目录运行 npm start（API 在 http://localhost:3000）。若用 Live Server，请同时保持后端运行；勿仅使用 file://。"
      );
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.reply) {
      let errMsg =
        data.error || data.message || "请求失败 (" + response.status + ")";
      if (response.status === 404) {
        errMsg +=
          " — 未找到接口：请先在项目目录执行 npm start，并保证 Node 里打印的端口与 SKINCARE_API_PORT（默认 3000）一致；推荐直接用该地址打开页面。";
      }
      throw new Error(errMsg);
    }
    return data.reply;
  }

  async function send() {
    const raw = inputEl.value;
    const text = raw.trim();
    if (!text) return;

    appendMessage("user", text);
    inputEl.value = "";
    resizeTextarea();

    sendBtn.disabled = true;
    showTyping();
    let reply;
    try {
      reply = await fetchBotReply(text);
    } catch (e) {
      console.warn(e);
      reply = getOfflineReply(text) + "\n\n（详情：" + (e.message || "未知错误") + "）";
    } finally {
      removeTyping();
      appendMessage("bot", reply);
      sendBtn.disabled = false;
      inputEl.focus();
    }
  }

  composerEl.addEventListener("submit", function (e) {
    e.preventDefault();
    send();
  });

  inputEl.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });

  inputEl.addEventListener("input", resizeTextarea);

  inputEl.focus();
})();
