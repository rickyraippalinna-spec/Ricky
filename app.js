const form = document.querySelector("#chat-form");
const input = document.querySelector("#message-input");
const accessCode = document.querySelector("#access-code");
const sendButton = document.querySelector("#send-button");
const newChatButton = document.querySelector("#new-chat-button");
const modeSelect = document.querySelector("#assistant-mode");
const serviceStatus = document.querySelector("#service-status");
const serviceStatusText = document.querySelector("#service-status-text");
const messagesElement = document.querySelector("#messages");
const welcome = document.querySelector("#welcome");
const storageKey = "ricky-conversation";
let chatConfigured = false;
const history = loadHistory();

async function updateServiceStatus() {
  try {
    const healthUrl =
      window.location.hostname.endsWith("github.io")
        ? "./api/health.json"
        : "./api/health";
    const response = await fetch(healthUrl);
    if (!response.ok) throw new Error(`Health check returned HTTP ${response.status}`);
    const result = await response.json();
    if (typeof result.chatConfigured !== "boolean") {
      throw new Error("Health check returned an invalid response");
    }

    serviceStatus.classList.toggle("setup-needed", !result.chatConfigured);
    serviceStatus.classList.toggle("ready", result.chatConfigured);
    serviceStatusText.textContent = result.chatConfigured ? "Configuration ready" : "Setup needed";
    chatConfigured = result.chatConfigured;
    sendButton.disabled = !chatConfigured;
  } catch (error) {
    console.warn("Could not check Ricky's configuration.", error);
    serviceStatus.classList.add("unavailable");
    serviceStatusText.textContent = "Status unavailable";
    chatConfigured = false;
    sendButton.disabled = true;
  }
}

updateServiceStatus();

function isValidHistory(value) {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 12 &&
    value[0]?.role === "user" &&
    value.every(
      (message, index) =>
        message &&
        (message.role === "user" || message.role === "assistant") &&
        typeof message.content === "string" &&
        message.content.trim().length > 0 &&
        (index === 0 || message.role !== value[index - 1].role),
    )
  );
}

function loadHistory() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null");
    return isValidHistory(saved) ? saved : [];
  } catch (error) {
    console.warn("Could not restore the conversation from this browser session.", error);
    return [];
  }
}

function saveHistory() {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(history.slice(-12)));
  } catch (error) {
    console.warn("Could not save the conversation to this browser session.", error);
  }
}

function addMessage(role, content, className = "") {
  const message = document.createElement("div");
  message.className = `message ${role}${className ? ` ${className}` : ""}`;
  message.textContent = content;
  messagesElement.append(message);
  message.scrollIntoView({ behavior: "smooth", block: "nearest" });
  return message;
}

for (const message of history) addMessage(message.role, message.content);
if (history.length) welcome.hidden = true;

async function sendMessage(content, { retry = false } = {}) {
  const text = content.trim();
  if (!text || !chatConfigured || sendButton.disabled) return;
  if (!accessCode.value.trim()) {
    accessCode.reportValidity();
    accessCode.focus();
    return;
  }

  if (!retry) {
    welcome.hidden = true;
    addMessage("user", text);
  }
  history.push({ role: "user", content: text });
  input.value = "";
  input.style.height = "40px";
  sendButton.disabled = true;
  newChatButton.disabled = true;
  form.setAttribute("aria-busy", "true");
  const pending = addMessage("assistant", "Thinking...", "pending");

  try {
    const response = await fetch("./api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accessCode: accessCode.value,
        mode: modeSelect.value,
        messages: history.slice(-12),
      }),
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("Ricky returned an invalid response. Please try again.");
    }

    if (!response.ok) {
      throw new Error(result.error || "Ricky couldn’t answer just now. Please try again.");
    }

    if (typeof result.reply !== "string" || !result.reply.trim()) {
      throw new Error("Ricky didn’t return a usable answer. Please try again.");
    }

    pending.textContent = result.reply.trim();
    pending.classList.remove("pending");
    history.push({ role: "assistant", content: result.reply.trim() });
    saveHistory();
  } catch (error) {
    pending.textContent = error.message || "Connection error. Please try again.";
    pending.classList.remove("pending");
    pending.classList.add("error");
    const retryButton = document.createElement("button");
    retryButton.type = "button";
    retryButton.className = "retry-button";
    retryButton.textContent = "Try again";
    retryButton.addEventListener("click", () => {
      pending.remove();
      sendMessage(text, { retry: true });
    });
    pending.append(retryButton);
    history.pop();
  } finally {
    sendButton.disabled = !chatConfigured;
    newChatButton.disabled = false;
    form.removeAttribute("aria-busy");
    input.focus();
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  sendMessage(input.value);
});

input.addEventListener("input", () => {
  input.style.height = "40px";
  input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});

newChatButton.addEventListener("click", () => {
  if (sendButton.disabled) return;
  history.length = 0;
  messagesElement.replaceChildren();
  welcome.hidden = false;
  try {
    sessionStorage.removeItem(storageKey);
  } catch (error) {
    console.warn("Could not clear the saved conversation from this browser session.", error);
  }
  input.value = "";
  input.focus();
});

document.querySelectorAll("[data-prompt]").forEach((button) => {
  button.addEventListener("click", () => sendMessage(button.dataset.prompt));
});
