# Build a production‑ready AI app on Gonka: end‑to‑end guide

Gonka is a proof‑of‑work AI network that load‑balances OpenAI‑style inference across verified hardware providers, pays in GNK, and spot‑checks results to deter fraud. If you can call an OpenAI‑style API, you can ship on Gonka. For a more detailed overview, see the [Gonka website](https://gonka.ai).

Here’s what we’re building — imagine we’re at a whiteboard together:

- A tiny Spanish practice app that runs an endless loop of bite‑sized exercises.
- You click “Start New Exercise,” the AI generates a single cloze prompt (one blank in a sentence).
- You type your answer, click “Check Answer,” and the AI grades it with a short, personal explanation.
- You move on to the next one. Rinse, repeat. It’s fast, focused, and a little addictive.

> Live demo: [carrera.gonka.ai](https://carrera.gonka.ai)

Under the hood, there are two pieces: a React frontend and a 50‑line Node proxy that signs requests to Gonka. That’s the only new concept vs. a typical OpenAI integration — we sign on the server so your key stays safe, and everything else looks like a standard OpenAI‑style chat completions call.

High‑level flow at a glance:

```mermaid
sequenceDiagram
  participant User
  participant Web as Web (React)
  participant Proxy as Proxy (Node)
  participant Gonka as Gonka Network

  User->>Web: Start New Exercise
  Web->>Proxy: POST /v1/chat/completions (generate)
  Proxy->>Gonka: Signed request (model, messages)
  Gonka-->>Proxy: JSON exercise
  Proxy-->>Web: JSON exercise
  Web-->>User: Show exercise

  User->>Web: Check Answer
  Web->>Proxy: POST /v1/chat/completions (grade)
  Proxy->>Gonka: Signed request (exercise + answer)
  Gonka-->>Proxy: JSON result (pass/fail + tip)
  Proxy-->>Web: JSON result
  Web-->>User: Show feedback → Next Exercise
```

Along the way, we’ll cover a quick developer account setup (so you can sign requests), a tiny prompting strategy, and reproducible build/deploy steps. If you already know OpenAI’s API, you’ll feel right at home.

The two components or the app are:
- A Vite React web app that can target any OpenAI‑compatible endpoint (mock/local/prod)
- A Node/Express proxy that signs requests using your Gonka account and forwards them to the network

Let's now run the app locally with your own Gonka account!

---

## Quick Start

Prereqs: Node 20+ installed

0) Clone this repository
```bash
git clone git@github.com:product-science/carrera.git
cd carrera
```

1) Create a Gonka account and set env
```bash
# Create with inferenced CLI
# See quickstart docs for how to download the CLI:
# https://gonka.ai/developer/quickstart/#2-create-an-account

# ACCOUNT_NAME can be any locally-unique name. 
# Just a human-readable name for you account key-pair
ACCOUNT_NAME="carrera-quickstart"

NODE_URL=http://node2.gonka.ai:8000
inferenced create-client "$ACCOUNT_NAME" \
  --node-address "$NODE_URL"

# Export your private key for server-side use only
export GONKA_PRIVATE_KEY=$(inferenced keys export "$ACCOUNT_NAME" --unarmored-hex --unsafe)
```

2) Run the proxy
```bash
cd gonka-proxy
npm i
npm run build
NODE_URL=http://node2.gonka.ai:8000 ALLOWED_ORIGINS=http://localhost:5173 PORT=8080 npm start
```

3) Health check the proxy
```bash
curl http://localhost:8080/healthz
# Expect: {"ok":true,"ready":true}
```

4) Run the frontend (preconfigure Base URL)
```bash
cd web
npm i
VITE_DEFAULT_API_BASE_URL=http://localhost:8080/v1 npm run dev
```

5) In the app, open Settings → the Base URL is prefilled. Choose a model (e.g., Qwen/Qwen3-235B-A22B-Instruct-2507-FP8) and click “Test connection”.

---

## Walkthrough: the Gonka proxy

This is the Gonka integration point. The proxy signs requests with your key, then forwards OpenAI‑style calls to the network.
You can spin up a proxy like this for your own app and start processing inferences on Gonka. You’ll likely want to add authentication so only authorized users can request inference.

Environment variables used by the proxy:

```typescript
// gonka-proxy/src/env.ts
export const env = {
  PORT: num("PORT", 8080),
  GONKA_PRIVATE_KEY: str("GONKA_PRIVATE_KEY"),
  NODE_URL: str("NODE_URL"),
  ALLOWED_ORIGINS: (process.env.ALLOWED_ORIGINS ?? "*")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
};
```

Then you create the Gonka client using the Gonka OpenAI SDK for TypeScript (`gonka-openai`).
Go and Python versions are also available; more language support is coming. Keep an eye on the [repo](https://github.com/gonka-ai/gonka-openai).

```typescript
// gonka-proxy/src/gonka.ts
import { GonkaOpenAI, resolveEndpoints } from "gonka-openai";
import { env } from "./env";

export async function createGonkaClient() {
  const endpoints = await resolveEndpoints({ sourceUrl: env.NODE_URL });
  return new GonkaOpenAI({ gonkaPrivateKey: env.GONKA_PRIVATE_KEY, endpoints });
}
```

Expose the OpenAI‑compatible chat completions endpoint (`/v1/chat/completions`):

```typescript
// gonka-proxy/src/server.ts
app.get("/healthz", (_req, res) => res.json({ ok: true, ready }));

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
  // ...
```

Streaming passthrough (SSE) is also included in `server.ts`, so you can toggle `stream: true` from clients that support it.

There's also a Dockerfile for reproducible builds and easy deployment of the app.

```dockerfile
# gonka-proxy/Dockerfile
# ---- build ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json tsconfig.json ./
COPY src ./src
RUN npm ci && npm run build

# ---- runtime ----
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
EXPOSE 8080
CMD ["node", "dist/server.js"]
```

---

## Walkthrough: frontend (provider‑agnostic)

The React app stays OpenAI‑compatible and doesn’t need to know about Gonka specifics. It just calls an OpenAI‑style endpoint and renders the loop you saw above.

All backend interactions happen in `web/src/llmClient.ts`. It makes a single call to the OpenAI‑style chat completions endpoint:

```typescript
// web/src/llmClient.ts
  const url = `${s.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (s.apiKey) headers.Authorization = `Bearer ${s.apiKey}`; // optional

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ model: s.model, messages, temperature }),
    signal,
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`LLM error ${res.status}: ${body}`);
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content ?? "";
  return { text, raw: data };
```

To point the app at a particular API provider, open the Settings modal in the header and set the Base URL. You can also configure the model there; the default is `"Qwen/Qwen3-235B-A22B-Instruct-2507-FP8"`. For local testing without network, use `mock:` as the Base URL; for real calls, set it to your proxy (we prefilled it in Quick Start).

```typescript
// web/src/settings.ts
export function getDefaultSettings(): Settings {
  const prodBase = (import.meta as any).env?.VITE_DEFAULT_API_BASE_URL || "";
  const baseUrlDefault = prodBase || "mock:";
  return { baseUrl: baseUrlDefault, apiKey: "", model: "Qwen/Qwen3-235B-A22B-Instruct-2507-FP8" };
}
```

---

## How the app prompts and grades

We use two prompts:
- Generation prompt: “You are a Spanish language teacher… output STRICT JSON only… produce a cloze sentence with exactly one blank (____), an answer, instructions, and difficulty.”
- Grading prompt: “You are a Spanish teacher grading… output STRICT JSON with status pass/fail and an explanation.”

Example slices from the generation flow:

```typescript
// web/src/App.tsx
      const sys: ChatMsg = {
        role: "system",
        content: `You are a Spanish language teacher creating engaging exercises.
Output STRICT JSON only (no prose, no code fences). The object must have exactly these keys:
{
  "type": "cloze",
  "text": "<Spanish sentence with EXACTLY ONE blank marked as ____>",
  "answer": "<the single correct answer for the blank>",
  "instructions": "<clear instruction>",
  "difficulty": "beginner|intermediate|advanced"
}

Content policy:
- Use natural, everyday contexts.
- One blank only (use the exact token ____ in the sentence).
- Keep the sentence 8–20 words.
- Spanish only in text; English allowed in instructions.
- Vary focus: ser/estar, preterite vs imperfect, subjunctive, por/para, agreement, common prepositions, core vocabulary.`
      };
```

We add a couple of few‑shot examples so the model “sees” what to output, then parse the JSON and render the exercise. For grading, we do the same with a strict JSON schema for pass/fail plus a brief explanation.

Parsing is resilient — it strips code fences and extracts the first JSON block if needed:

```typescript
// web/src/App.tsx
// Best-effort JSON extractor to tolerate models that wrap output in prose or code fences
function extractJsonObject<TExpected>(raw: string): TExpected {
  const trimmed = String(raw ?? "").trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fence ? fence[1] : trimmed;
  const tryParse = (s: string) => {
    try {
      return JSON.parse(s) as TExpected;
    } catch {
      return undefined;
    }
  };
  const direct = tryParse(candidate);
  if (direct) return direct;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start !== -1 && end !== -1 && end > start) {
    const block = candidate.slice(start, end + 1);
    const parsed = tryParse(block);
    if (parsed) return parsed;
  }
  throw new Error("Failed to parse JSON from model response.");
}
```

---

## Conclusion and next steps

You’ve seen the full loop: a tiny proxy that signs and forwards OpenAI‑style requests to Gonka, and a simple, provider‑agnostic frontend that generates and grades exercises.

You now have a clean, reproducible path to run AI apps on a decentralized network — with almost the same developer experience as calling a centralized OpenAI‑style API.

Try these next:

- Add your own exercise types and grading rules
- Turn on streaming UI (the proxy already supports SSE)
- Add authentication and rate limiting to the Gonka proxy
- Deploy the proxy to your infra and set `VITE_DEFAULT_API_BASE_URL` at build time for the web app
