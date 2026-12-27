# Tomato AI Platform

An internal **OpenAI-compatible LLM Gateway, Control Plane, Semantic Cache, Guardrails, Async Observability, Prompt Registry/Eval Runner, and Refund-Resolution Agent** built with Next.js (TypeScript), PostgreSQL (`pgvector`), and Redis.

---

## Quick Start (Local or Cloud / Vercel)

### 1. Environment Variables
Copy `.env.example` to `.env` and configure:
- `DATABASE_URL`: PostgreSQL connection string (e.g. Neon free tier or local Docker `postgresql://postgres:postgres@localhost:5432/tomato_ai`)
- `REDIS_URL`: Redis connection string (e.g. Upstash Redis or local Docker `redis://localhost:6379`; falls back to in-memory Redis if omitted for unit tests)
- `TOMATO_ENABLE_EVAL_HOOKS=true`: Enables `/api/eval/team` and `/api/eval/providers`
- **LLM Providers (at least 2):**
  - `GROQ_API_KEY` (free tier — runs Llama 3.3 70B & Llama 3.1 8B)
  - `GEMINI_API_KEY` (free tier — runs Gemini 2.5 Flash + `text-embedding-004`)
  - Optional: `OPENROUTER_API_KEY`, `OLLAMA_BASE_URL` (for local Llama)

### 2. Run Locally
```bash
docker compose up -d          # Starts Postgres (pgvector) & Redis
npm install
npm run db:migrate            # Creates tables
npm run db:seed               # Seeds demo teams, prompts, eval dataset, mock orders
npm run dev                   # Starts http://localhost:3000
```
Or click **Init / Seed DB** in the top-right corner of the web UI after deploying to Vercel!

### 3. Demo Credentials (Incognito-Ready)
The Console UI works directly in an incognito window with no login wall. Seeded API keys:
- **Core Product Team (`cheapest`):** `tm_demo_core_platform_key_2026`
- **Refund Resolution Team (`best_quality`):** `tm_refund_agent_key_2026`

---

## Required API Contracts & Test Hooks

| Endpoint / Header | Behaviour |
|---|---|
| `POST /v1/chat/completions` | OpenAI-compatible chat completions, `stream: true` SSE, tool calls, `model: "auto"` & unknown model policy routing |
| `X-Tomato-Chaos: fail-provider=<name>` | Forces `<name>` to fail for that request and triggers fallback |
| `POST /api/eval/team` | Creates team & key (`rpm`, `budget_inr`, `blocked_topics`) → `{"api_key": "..."}` |
| `GET /api/eval/providers` | Returns active provider names → `{"providers": ["groq", "groq-fast", "gemini"]}` |

### Example `curl` Calls
```bash
# 1. Create an eval team
curl -X POST http://localhost:3000/api/eval/team \
  -H "Content-Type: application/json" \
  -d '{"rpm": 60, "budget_inr": 500, "blocked_topics": ["competitor_pricing"]}'

# 2. Chat completion with auto routing & PII redaction
curl -X POST http://localhost:3000/v1/chat/completions \
  -H "Authorization: Bearer tm_demo_core_platform_key_2026" \
  -H "Content-Type: application/json" \
  -d '{"model": "auto", "messages": [{"role": "user", "content": "Call me at +91-9876543210"}]}'

# 3. Chaos test (force groq-fast failure -> fallback to next provider)
curl -X POST http://localhost:3000/v1/chat/completions \
  -H "Authorization: Bearer tm_demo_core_platform_key_2026" \
  -H "X-Tomato-Chaos: fail-provider=groq-fast" \
  -H "Content-Type: application/json" \
  -d '{"model": "auto", "messages": [{"role": "user", "content": "Hello!"}]}'
```

---

## Feature Status

| Area | Status | Notes |
|---|---|---|
| **M1** OpenAI-Compatible Gateway | Implemented | `POST /v1/chat/completions`, SSE streaming, tool calls, bearer auth |
| **M2** Routing & Resilience | Implemented | `cheapest`, `fastest`, `best_quality`, retries/backoff, fallback, circuit breaker, chaos header |
| **M3** Budgets & Rate Limits | Implemented | Per-key RPM (`429`), per-team token & INR budgets, provider token accounting (`USD_TO_INR_RATE=85`) |
| **M4** Semantic Cache | Implemented | Team-isolated embeddings, configurable threshold (`0.92`) & TTL (`3600s`), tool/temp bypass |
| **M5** Guardrails & PII | Implemented | Phone, Email, Aadhaar, PAN redaction (pre-provider & pre-log), blocked topics, JSON Schema 1-retry repair |
| **M6** Prompt Registry & Evals | Implemented | Versioned prompts (`v1`/`v2`), dataset evals across 2+ models, zero-deploy promotion |
| **M7** Async Observability | Implemented | Non-blocking `after()` + Redis Streams traces; dashboard with p50, p95, error rate, spend by team |
| **M8** Refund-Resolution Agent | Implemented | Uses mock `orders` DB + `lookup_order`/`issue_refund` tools exclusively via `/v1/chat/completions` |
| **G1** Admin UI | Implemented | Teams, keys, budgets, routing policies, prompts, playground |
| **G2** 50-Stream Load Test | Script Included | `npm run load-test` |
| **Bonus 1** MCP Server Endpoint | Implemented | `POST /api/mcp` (`tools/list`, `tools/call` for top spending team & summary) |
| **Bonus 3** Hindi PII Detection | Implemented | Redacts Devanagari digits (`०-९`) for Hindi phone & Aadhaar numbers |

---

## Testing & Verification

```bash
npm test              # Runs Vitest suite (PII, schema repair, routing, circuit breaker, cache)
npm run build         # Verifies TypeScript + Next.js production build
npm run load-test     # Runs 50 concurrent SSE streams (G2)
```

---

## AI Usage Log
- **Architecture & Scaffolding:** Used AI coding assistant to scaffold Next.js App Router API routes, PostgreSQL schema, Redis sliding-window rate limiter, and Vitest unit tests.
- **Verification:** All routing, guardrail, circuit-breaker, and cache-isolation behaviors were verified via automated Vitest tests and `next build` type-checking.
