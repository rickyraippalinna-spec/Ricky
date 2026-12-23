import { timingSafeEqual } from "node:crypto";

const MAX_MESSAGES = 12;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_REQUEST_LENGTH = 12000;
const MAX_REQUESTS_PER_MINUTE = 12;
const requestCounts = new Map();
const ASSISTANT_MODES = {
  general: "Answer naturally and helpfully.",
  writing: "Focus on writing, editing, and wording. Preserve the user's intended meaning and offer a polished draft.",
  planning: "Turn goals into clear, realistic steps. Ask a focused question if an important constraint is missing.",
  learning: "Teach in plain language, build explanations step by step, and use a short example when useful.",
};

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function getRequestLength(body) {
  try {
    return JSON.stringify(body).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function isValidMessages(messages) {
  if (
    Array.isArray(messages) &&
    messages.length > 0 &&
    messages.length <= MAX_MESSAGES &&
    messages.every(
      (message) =>
        message &&
        (message.role === "user" || message.role === "assistant") &&
        typeof message.content === "string" &&
        message.content.trim().length > 0 &&
        message.content.length <= MAX_MESSAGE_LENGTH,
    ) &&
    messages[0].role === "user"
  ) {
    return messages.every((message, index) => {
      return index === 0 || message.role !== messages[index - 1].role;
    });
  }
  return false;
}

function isRateLimited(ip, now = Date.now()) {
  for (const [key, current] of requestCounts) {
    if (now - current.startedAt >= 60_000) requestCounts.delete(key);
  }

  const current = requestCounts.get(ip);
  if (!current || now - current.startedAt >= 60_000) {
    requestCounts.set(ip, { startedAt: now, count: 1 });
    return false;
  }
  current.count += 1;
  return current.count > MAX_REQUESTS_PER_MINUTE;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { error: "Use POST to send a message." });
  }

  const body =
    typeof req.body === "string"
      ? (() => {
          try {
            return JSON.parse(req.body);
          } catch {
            return null;
          }
        })()
      : req.body;

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return sendJson(res, 400, { error: "The request body must be valid JSON." });
  }

  if (getRequestLength(body) > MAX_REQUEST_LENGTH || !isValidMessages(body.messages)) {
    return sendJson(res, 400, {
      error: "Please send a message under 2,000 characters and keep the conversation brief.",
    });
  }

  if (body.mode !== undefined && !Object.hasOwn(ASSISTANT_MODES, body.mode)) {
    return sendJson(res, 400, { error: "Choose a supported assistant mode." });
  }

  const expectedCode = process.env.RICKY_ACCESS_CODE;
  if (!expectedCode?.trim()) {
    return sendJson(res, 503, { error: "Ricky is not configured yet. Ask the site owner for help." });
  }

  const suppliedCode = typeof body.accessCode === "string" ? body.accessCode : "";
  const expectedBuffer = Buffer.from(expectedCode);
  const suppliedBuffer = Buffer.from(suppliedCode);
  if (
    expectedBuffer.length !== suppliedBuffer.length ||
    !timingSafeEqual(expectedBuffer, suppliedBuffer)
  ) {
    return sendJson(res, 401, { error: "That access code wasn’t recognized." });
  }

  const forwardedFor = req.headers["x-forwarded-for"];
  const forwardedIp = Array.isArray(forwardedFor)
    ? forwardedFor[0]
    : typeof forwardedFor === "string"
      ? forwardedFor.split(",")[0]
      : "";
  const ip = forwardedIp?.trim() || "unknown";
  if (isRateLimited(ip)) {
    return sendJson(res, 429, { error: "That’s a lot of messages at once. Please wait a minute." });
  }

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    return sendJson(res, 503, { error: "The AI service is not configured yet. Ask the site owner for help." });
  }

  let upstream;
  let result;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    upstream = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || "gpt-4o-mini",
        messages: [
          {
            role: "system",
            content: [
              "You are Ricky, a friendly, patient everyday assistant. Be clear, practical, and kind. If you are unsure, say so. Do not claim to be a human or to have taken actions outside this chat.",
              ASSISTANT_MODES[body.mode || "general"],
            ].join(" "),
          },
          ...body.messages,
        ],
        max_completion_tokens: 2000,
      }),
    });
    if (!upstream.ok) {
      console.error("AI service returned HTTP", upstream.status);
      return sendJson(res, 502, { error: "Ricky couldn’t get an answer just now. Please try again." });
    }

    try {
      result = await upstream.json();
    } catch (error) {
      if (error.name === "AbortError") throw error;
      return sendJson(res, 502, { error: "Ricky received an invalid response. Please try again." });
    }
  } catch (error) {
    console.error("Could not reach the AI service:", error.message);
    return sendJson(res, 502, { error: "Ricky couldn’t reach the AI service. Please try again." });
  } finally {
    clearTimeout(timeout);
  }

  const reply = result.choices?.[0]?.message?.content;
  if (typeof reply !== "string" || !reply.trim()) {
    return sendJson(res, 502, { error: "Ricky didn’t receive a usable answer. Please try again." });
  }

  return sendJson(res, 200, { reply: reply.trim() });
}
