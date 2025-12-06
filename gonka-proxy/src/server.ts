import express from "express";
import cors from "cors";
import { env } from "./env";
import { createGonkaClient } from "./gonka";
import type { ChatCompletionRequest } from "./types";

const app = express();

// CORS
const allowAll = env.ALLOWED_ORIGINS.includes("*");
app.use(
  cors({
    origin(origin: string | undefined, cb: (err: Error | null, allow?: boolean) => void) {
      if (!origin || allowAll || env.ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
      return cb(new Error("CORS blocked"));
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
app.use(express.json({ limit: "1mb" }));

let ready = false;
let client: any = null; // GonkaOpenAI instance

async function init() {
  try {
    client = await createGonkaClient();
    ready = true;
    console.log("Gonka client ready");
  } catch (e) {
    console.error("Failed to init Gonka client:", e);
    process.exit(1);
  }
}

app.get("/healthz", (_req, res) => res.json({ ok: true, ready }));

// GET /v1/models — normalize to OpenAI specification
app.get("/v1/models", async (_req, res) => {
  if (!ready || !client) return res.status(503).json({ error: { message: "Proxy not ready" } });
  try {
    const upstream = await client.models.list();
    const data = upstream.body.models.map((m: any) => {
      return { id: m.id, object: "model", owned_by: 'Gonka.AI' };
    });

    res.setHeader("Content-Type", "application/json; charset=UTF-8");
    return res.status(200).json({ object: "list", data });
  } catch (err: any) {
    return res.status(502).json({ error: { message: String(err?.message || err) } });
  }
});

app.post("/v1/chat/completions", async (req, res) => {
  if (!ready || !client) return res.status(503).json({ error: { message: "Proxy not ready" } });
  const body = req.body as ChatCompletionRequest;
  if (!body || !body.model || !Array.isArray(body.messages)) {
    return res.status(400).json({ error: { message: "'model' and 'messages' are required" } });
  }

  try {
    const streamRequested = Boolean(body.stream);
    const { stream: _ignored, ...rest } = body;

    if (!streamRequested) {
      const response = await client.chat.completions.create({ ...rest, stream: false });
      return res.status(200).json(response);
    }

    // Streaming path: use Server-Sent Events and forward upstream stream
    let upstream: any;
    try {
      upstream = await client.chat.completions.create({ ...rest, stream: true });
    } catch (err: any) {
      return res.status(502).json({ error: { message: String(err?.message || err) } });
    }

    // Set SSE headers
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    // Some proxies buffer by default; this helps but may be ignored by some setups
    res.setHeader("X-Accel-Buffering", "no");
    // Flush early
    // @ts-ignore - express typings may not include flushHeaders in all versions
    if (typeof (res as any).flushHeaders === "function") (res as any).flushHeaders();

    let finished = false;
    const end = () => {
      if (finished) return;
      finished = true;
      try { res.end(); } catch {}
    };

    req.on("close", () => {
      // Client disconnected
      end();
      // Attempt to cancel upstream if possible
      try {
        if (upstream && typeof upstream.cancel === "function") upstream.cancel();
        // OpenAI-like streams expose a controller sometimes
        if (upstream && upstream.controller && typeof upstream.controller.abort === "function") upstream.controller.abort();
      } catch {}
    });

    const writeSSE = (payload: any) => {
      if (finished) return;
      try {
        if (payload instanceof Uint8Array) {
          // Already raw bytes from upstream SSE; forward as-is
          res.write(payload);
        } else if (typeof payload === "string") {
          res.write(`data: ${payload}\n\n`);
        } else {
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
      } catch {
        end();
      }
    };

    // Prefer piping a readable stream if provided by the SDK
    try {
      if (upstream && typeof upstream.toReadableStream === "function") {
        const rs: any = upstream.toReadableStream();
        // Handle Web ReadableStream
        if (rs && typeof rs.getReader === "function") {
          (async () => {
            try {
              const reader = rs.getReader();
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value) res.write(value);
              }
              end();
            } catch {
              end();
            }
          })();
          return; // We are streaming asynchronously now
        }
        // Handle Node.js Readable stream
        if (rs && typeof rs.on === "function") {
          rs.on("data", (chunk: any) => {
            if (finished) return;
            res.write(chunk);
          });
          rs.on("end", end);
          rs.on("error", end);
          return;
        }
      }
    } catch {
      // Fall back to async iteration
    }

    // Fallback: async iterator of events/chunks
    try {
      for await (const chunk of upstream as any) {
        if (finished) break;
        writeSSE(chunk);
      }
      // Signal end of stream for OpenAI-compatible clients
      writeSSE("[DONE]");
      end();
    } catch {
      end();
    }
  } catch (err: any) {
    console.error("Upstream error:", err?.message || err);
    res.status(502).json({ error: { message: String(err?.message || err) } });
  }
});

app.use((_req, res) => res.status(404).json({ error: { message: "Not found" } }));

init().then(() => {
  app.listen(env.PORT, () => {
    console.log(`Gonka proxy listening on http://0.0.0.0:${env.PORT}`);
  });
});
