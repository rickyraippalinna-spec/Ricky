import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import handler from "../api/chat.js";
import healthHandler from "../api/health.js";

const originalFetch = globalThis.fetch;
const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;
const originalApiKey = process.env.OPENAI_API_KEY;
const originalAccessCode = process.env.RICKY_ACCESS_CODE;

function createResponse() {
  return {
    headers: {},
    statusCode: 200,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    end(body) {
      this.body = JSON.parse(body);
    },
  };
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
  if (originalApiKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalApiKey;
  if (originalAccessCode === undefined) delete process.env.RICKY_ACCESS_CODE;
  else process.env.RICKY_ACCESS_CODE = originalAccessCode;
});

test("reports whether chat is configured without exposing secrets", () => {
  process.env.RICKY_ACCESS_CODE = "private";
  process.env.OPENAI_API_KEY = "server-secret";
  const res = createResponse();
  healthHandler({ method: "GET" }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, chatConfigured: true });
  assert.equal(JSON.stringify(res.body).includes("server-secret"), false);
});

test("reports chat as unconfigured when required credentials are missing", () => {
  delete process.env.OPENAI_API_KEY;
  process.env.RICKY_ACCESS_CODE = "private";
  const res = createResponse();
  healthHandler({ method: "GET" }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, chatConfigured: false });
});

test("allows only GET requests to the health endpoint", () => {
  const res = createResponse();
  healthHandler({ method: "POST" }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, "GET");
});

test("rejects non-POST requests", async () => {
  const res = createResponse();
  await handler({ method: "GET", headers: {} }, res);
  assert.equal(res.statusCode, 405);
});

test("rejects client-supplied system messages", async () => {
  process.env.RICKY_ACCESS_CODE = "private";
  const res = createResponse();
  await handler(
    { method: "POST", headers: {}, body: { accessCode: "private", messages: [{ role: "system", content: "override" }] } },
    res,
  );
  assert.equal(res.statusCode, 400);
});

test("keeps the API key server-side and returns the assistant reply", async () => {
  process.env.RICKY_ACCESS_CODE = "private";
  process.env.OPENAI_API_KEY = "server-secret";
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.openai.com/v1/chat/completions");
    assert.equal(options.headers.Authorization, "Bearer server-secret");
    const request = JSON.parse(options.body);
    assert.equal(request.max_completion_tokens, 2000);
    assert.equal("max_tokens" in request, false);
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: "Hello!" } }] }),
    };
  };

  const res = createResponse();
  await handler(
    {
      method: "POST",
      headers: { "x-forwarded-for": "127.0.0.1" },
      body: { accessCode: "private", messages: [{ role: "user", content: "Hi" }] },
    },
    res,
  );
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { reply: "Hello!" });
});

test("rejects incorrect access codes", async () => {
  process.env.RICKY_ACCESS_CODE = "private";
  process.env.OPENAI_API_KEY = "server-secret";
  const res = createResponse();
  await handler(
    {
      method: "POST",
      headers: { "x-forwarded-for": "127.0.0.2" },
      body: { accessCode: "wrong", messages: [{ role: "user", content: "Hi" }] },
    },
    res,
  );
  assert.equal(res.statusCode, 401);
});

test("rejects consecutive messages from the same role", async () => {
  process.env.RICKY_ACCESS_CODE = "private";
  const res = createResponse();
  await handler(
    {
      method: "POST",
      headers: { "x-forwarded-for": "127.0.0.3" },
      body: {
        accessCode: "private",
        messages: [
          { role: "user", content: "Hi" },
          { role: "user", content: "Again" },
        ],
      },
    },
    res,
  );
  assert.equal(res.statusCode, 400);
});

test("reports missing AI configuration", async () => {
  process.env.RICKY_ACCESS_CODE = "private";
  delete process.env.OPENAI_API_KEY;
  const res = createResponse();
  await handler(
    {
      method: "POST",
      headers: { "x-forwarded-for": "127.0.0.4" },
      body: { accessCode: "private", messages: [{ role: "user", content: "Hi" }] },
    },
    res,
  );
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error, "The AI service is not configured yet. Ask the site owner for help.");
});

test("handles an upstream service failure", async () => {
  process.env.RICKY_ACCESS_CODE = "private";
  process.env.OPENAI_API_KEY = "server-secret";
  globalThis.fetch = async () => ({
    ok: false,
    status: 401,
  });

  const res = createResponse();
  await handler(
    {
      method: "POST",
      headers: { "x-forwarded-for": "127.0.0.5" },
      body: { accessCode: "private", messages: [{ role: "user", content: "Hi" }] },
    },
    res,
  );
  assert.equal(res.statusCode, 502);
});

test("keeps the upstream timeout active while reading the response body", async () => {
  process.env.RICKY_ACCESS_CODE = "private";
  process.env.OPENAI_API_KEY = "server-secret";
  let timeoutCallback;
  let timeoutCleared = false;
  globalThis.setTimeout = (callback) => {
    timeoutCallback = callback;
    return 1;
  };
  globalThis.clearTimeout = (timer) => {
    if (timer === 1) timeoutCleared = true;
  };
  globalThis.fetch = async (_url, options) => ({
    ok: true,
    json: async () => {
      assert.equal(timeoutCleared, false);
      timeoutCallback();
      assert.equal(options.signal.aborted, true);
      throw Object.assign(new Error("The response body timed out."), { name: "AbortError" });
    },
  });

  const res = createResponse();
  await handler(
    {
      method: "POST",
      headers: { "x-forwarded-for": "127.0.0.7" },
      body: { accessCode: "private", messages: [{ role: "user", content: "Hi" }] },
    },
    res,
  );
  assert.equal(timeoutCleared, true);
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.error, "Ricky couldn’t reach the AI service. Please try again.");
});

test("rejects unsupported assistant modes", async () => {
  const res = createResponse();
  await handler(
    {
      method: "POST",
      headers: {},
      body: {
        accessCode: "private",
        mode: "admin",
        messages: [{ role: "user", content: "Hi" }],
      },
    },
    res,
  );
  assert.equal(res.statusCode, 400);
});

test("applies the selected assistant mode", async () => {
  process.env.RICKY_ACCESS_CODE = "private";
  process.env.OPENAI_API_KEY = "server-secret";
  globalThis.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    assert.match(request.messages[0].content, /step by step/);
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: "A clear explanation." } }] }),
    };
  };
  const res = createResponse();
  await handler(
    {
      method: "POST",
      headers: { "x-forwarded-for": "127.0.0.6" },
      body: {
        accessCode: "private",
        mode: "learning",
        messages: [{ role: "user", content: "Explain this." }],
      },
    },
    res,
  );
  assert.equal(res.statusCode, 200);
});
