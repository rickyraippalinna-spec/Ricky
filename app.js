const form = document.querySelector("#chat-form");
const input = document.querySelector("#message-input");
const accessCode = document.querySelector("#access-code");
const sendButton = document.querySelector("#send-button");
const messagesElement = document.querySelector("#messages");
const welcome = document.querySelector("#welcome");
const history = [];

function addMessage(role, content, className = "") {
  const message = document.createElement("div");
  message.className = `message ${role}${className ? ` ${className}` : ""}`;
  message.textContent = content;
  messagesElement.append(message);
  message.scrollIntoView({ behavior: "smooth", block: "nearest" });
  return message;
}

async function sendMessage(content) {
  const text = content.trim();
  if (!text || sendButton.disabled) return;

  welcome.hidden = true;
  addMessage("user", text);
  history.push({ role: "user", content: text });
  input.value = "";
  input.style.height = "40px";
  sendButton.disabled = true;
  const pending = addMessage("assistant", "Thinking...", "pending");

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accessCode: accessCode.value,
        messages: history.slice(-12),
      }),
    });
    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || "Ricky couldn’t answer just now. Please try again.");
    }

    pending.textContent = result.reply;
    pending.classList.remove("pending");
    history.push({ role: "assistant", content: result.reply });
  } catch (error) {
    pending.textContent = error.message || "Connection error. Please try again.";
    pending.classList.remove("pending");
    pending.classList.add("error");
    history.pop();
  } finally {
    sendButton.disabled = false;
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

document.querySelectorAll("[data-prompt]").forEach((button) => {
  button.addEventListener("click", () => sendMessage(button.dataset.prompt));
});
