/**
 * 模拟机器人回复（可后续接入真实 API）
 * @param {string} userMessage - 用户输入的文本
 * @returns {string}
 */
function getBotResponse(userMessage) {
  const trimmed = (userMessage || "").trim();
  if (!trimmed) {
    return "请先简单描述一下您想咨询的护肤问题，我会尽力协助您。";
  }
  return (
    "感谢您的咨询！作为一个智能护肤助手，我正在努力学习如何更好地为您服务。" +
    "您提到：「" +
    trimmed.slice(0, 80) +
    (trimmed.length > 80 ? "…" : "") +
    "」。如需专业诊断，建议您同时咨询皮肤科医生。"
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

  function resizeTextarea() {
    inputEl.style.height = "auto";
    inputEl.style.height = Math.min(inputEl.scrollHeight, 120) + "px";
  }

  function send() {
    const raw = inputEl.value;
    const text = raw.trim();
    if (!text) return;

    appendMessage("user", raw.trim());
    inputEl.value = "";
    resizeTextarea();

    sendBtn.disabled = true;
    const reply = getBotResponse(text);
    window.requestAnimationFrame(function () {
      appendMessage("bot", reply);
      sendBtn.disabled = false;
      inputEl.focus();
    });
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
