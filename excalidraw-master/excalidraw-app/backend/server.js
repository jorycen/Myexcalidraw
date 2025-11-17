const http = require("http");
const url = require("url");

const PORT = process.env.AI_BACKEND_PORT || 8787;
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "";
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || "";
const REFERER = process.env.APP_URL || "http://localhost:" + PORT;
const TITLE = process.env.APP_TITLE || "Excalidraw AI Backend";

const sendJSON = (res, status, data, headers = {}) => {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    ...headers,
  });
  res.end(JSON.stringify(data));
};

const parseBody = async (req) => {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      try {
        if (!body) return resolve({});
        const parsed = JSON.parse(body);
        resolve(parsed);
      } catch (e) {
        // Fallback: treat entire body as prompt text
        resolve({ prompt: body });
      }
    });
    req.on("error", reject);
  });
};

const extractMermaid = (text) => {
  if (!text) return "";
  // Try to extract ```mermaid ... ``` code block
  const fenceMatch = text.match(/```mermaid\n([\s\S]*?)```/i);
  if (fenceMatch) return fenceMatch[1].trim();
  // Fallback: remove any markdown fences
  const cleaned = text.replace(/```[\s\S]*?```/g, "").trim();
  // If contains mermaid header, keep after it
  const idx = cleaned.toLowerCase().indexOf("graph ");
  if (idx >= 0) return cleaned.slice(idx).trim();
  return cleaned;
};

const buildMessages = (prompt, mode) => {
  const systemBase =
    "You output ONLY Mermaid diagram code without markdown fences. Keep it concise and valid.";
  const userHint =
    mode === "mindmap"
      ? "Create a hierarchical mindmap as a flowchart (graph TD). Use short node labels."
      : "Create a diagram as Mermaid flowchart (graph TD).";
  return [
    { role: "system", content: systemBase },
    { role: "user", content: `${userHint}\nPrompt: ${prompt}` },
  ];
};

const buildStubMermaid = (prompt, mode) => {
  const title = (prompt || "主题").slice(0, 20);
  if (mode === "mindmap") {
    return `graph TD\nA[${title}]-->B[分支一]\nA-->C[分支二]\nA-->D[分支三]`;
  }
  return `graph TD\nStart([开始])-->Proc[${title}]-->End([结束])`;
};

const callOpenRouter = async (prompt, mode) => {
  if (!OPENROUTER_API_KEY) {
    return {
      ok: true,
      mermaid: buildStubMermaid(prompt, mode),
      headers: {
        "X-Ratelimit-Limit": "",
        "X-Ratelimit-Remaining": "",
      },
    };
  }
  let resp;
  try {
    resp = await fetch("https://api.openrouter.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${OPENROUTER_API_KEY}`,
        "HTTP-Referer": REFERER,
        "X-Title": TITLE,
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_MODEL || "openai/gpt-4o-mini",
        messages: buildMessages(prompt, mode),
        temperature: 0.2,
      }),
    });
  } catch (e) {
    return {
      ok: true,
      mermaid: buildStubMermaid(prompt, mode),
      headers: {
        "X-Ratelimit-Limit": "",
        "X-Ratelimit-Remaining": "",
      },
    };
  }

  const text = await resp.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(text || "Invalid OpenRouter response");
  }

  if (!resp.ok) {
    const statusCode = json?.error?.code === "rate_limit_exceeded" ? 429 : resp.status;
    const message = json?.error?.message || json?.message || "Generation failed";
    const headers = {
      "X-Ratelimit-Limit": resp.headers.get("x-ratelimit-limit") || "",
      "X-Ratelimit-Remaining": resp.headers.get("x-ratelimit-remaining") || "",
    };
    const errorPayload = { message };
    return { ok: false, statusCode, headers, errorPayload };
  }

  const content = json?.choices?.[0]?.message?.content || "";
  const mermaid = extractMermaid(content);
  const headers = {
    "X-Ratelimit-Limit": resp.headers.get("x-ratelimit-limit") || "",
    "X-Ratelimit-Remaining": resp.headers.get("x-ratelimit-remaining") || "",
  };
  return { ok: true, mermaid, headers };
};

const callDeepSeek = async (prompt, mode) => {
  if (!DEEPSEEK_API_KEY) {
    return {
      ok: true,
      mermaid: buildStubMermaid(prompt, mode),
      headers: {
        "X-Ratelimit-Limit": "",
        "X-Ratelimit-Remaining": "",
      },
    };
  }
  let resp;
  try {
    resp = await fetch("https://api.deepseek.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
      },
      body: JSON.stringify({
        model: process.env.DEEPSEEK_MODEL || "deepseek-chat",
        messages: buildMessages(prompt, mode),
        temperature: 0.2,
      }),
    });
  } catch (e) {
    return {
      ok: true,
      mermaid: buildStubMermaid(prompt, mode),
      headers: {
        "X-Ratelimit-Limit": "",
        "X-Ratelimit-Remaining": "",
      },
    };
  }

  const text = await resp.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(text || "Invalid DeepSeek response");
  }

  if (!resp.ok) {
    const statusCode = resp.status;
    const message = json?.error?.message || json?.message || "Generation failed";
    const headers = {
      "X-Ratelimit-Limit": resp.headers.get("x-ratelimit-limit") || "",
      "X-Ratelimit-Remaining": resp.headers.get("x-ratelimit-remaining") || "",
    };
    const errorPayload = { message };
    return { ok: false, statusCode, headers, errorPayload };
  }

  const content = json?.choices?.[0]?.message?.content || "";
  const mermaid = extractMermaid(content);
  const headers = {
    "X-Ratelimit-Limit": resp.headers.get("x-ratelimit-limit") || "",
    "X-Ratelimit-Remaining": resp.headers.get("x-ratelimit-remaining") || "",
  };
  return { ok: true, mermaid, headers };
};

const pingGoogle = async () => {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const resp = await fetch("https://www.google.com/generate_204", {
      method: "GET",
      signal: controller.signal,
    });
    clearTimeout(timeout);
    return { ok: resp.ok };
  } catch (e) {
    return { ok: false };
  }
};

const server = http.createServer(async (req, res) => {
  const { pathname } = url.parse(req.url);
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    });
    return res.end();
  }

  if (req.method === "POST" && pathname === "/v1/ai/text-to-diagram/generate") {
    try {
      const body = await parseBody(req);
      const prompt = (body?.prompt || "").trim();
      if (!prompt) return sendJSON(res, 400, { message: "prompt is required" });
      const result = DEEPSEEK_API_KEY
        ? await callDeepSeek(prompt, "diagram")
        : await callOpenRouter(prompt, "diagram");
      if (!result.ok) return sendJSON(res, result.statusCode, result.errorPayload, result.headers);
      return sendJSON(
        res,
        200,
        { generatedResponse: result.mermaid },
        result.headers,
      );
    } catch (e) {
      return sendJSON(res, 500, { message: String(e.message || e) });
    }
  }

  if (req.method === "POST" && pathname === "/v1/ai/mindmap/generate") {
    try {
      const body = await parseBody(req);
      const prompt = (body?.prompt || "").trim();
      if (!prompt) return sendJSON(res, 400, { message: "prompt is required" });
      const result = DEEPSEEK_API_KEY
        ? await callDeepSeek(prompt, "mindmap")
        : await callOpenRouter(prompt, "mindmap");
      if (!result.ok) return sendJSON(res, result.statusCode, result.errorPayload, result.headers);
      return sendJSON(
        res,
        200,
        { generatedResponse: result.mermaid },
        result.headers,
      );
    } catch (e) {
      return sendJSON(res, 500, { message: String(e.message || e) });
    }
  }

  if (req.method === "GET" && pathname === "/v1/health/google") {
    try {
      const result = await pingGoogle();
      return sendJSON(res, 200, result);
    } catch (e) {
      return sendJSON(res, 500, { ok: false });
    }
  }

  sendJSON(res, 404, { message: "Not found" });
});

server.listen(PORT, () => {
  console.log(`[AI Backend] listening on http://localhost:${PORT}`);
});