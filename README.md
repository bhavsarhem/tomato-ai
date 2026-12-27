<div align="center">

# Tomato AI Platform

**An Internal OpenAI-Compatible LLM Gateway, Control Plane, Semantic Cache, Guardrails & Refund Agent**

[![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon%20%2F%20pgvector-4169E1?logo=postgresql&logoColor=white)](https://neon.tech/)
[![Redis](https://img.shields.io/badge/Redis-Upstash-DC382D?logo=redis&logoColor=white)](https://upstash.com/)
[![Tests](https://img.shields.io/badge/Vitest-9%2F9%20Passing-6E9F18?logo=vitest&logoColor=white)](#testing--verification)

*Built for 40+ product teams to access multiple LLM providers through one reliable, secure, observable, and cost-controlled API.*

[Architecture](./ARCHITECTURE.md) · [API Contracts](#required-api-contracts--chaos-hooks) · [Quick Start](#quick-start) · [Interactive Console](#console-walkthrough) · [AI Usage Log](#ai-usage-log)

</div>

---

## Why Tomato AI?

Product teams integrating directly with LLM providers face unpredictable spend, single-provider outages, zero prompt versioning, PII leaks in logs, and fragmented observability. **Tomato AI** acts as an internal AI Control Tower:

```mermaid
flowchart LR
  Client["Product Teams & Refund Agent"] -->|"POST /v1/chat/completions"| GW["Tomato LLM Gateway"]
  GW -->|"1. Auth, RPM, INR Budget"| Redis[("Redis (Upstash)")]
  GW -->|"2. PII Redaction & Topics"| Guard["Guardrails Engine"]
  GW -->|"3. Team-Isolated Cache"| Cache[("Semantic Cache (Postgres)")]
  GW -->|"4. Policy Route / Chaos / CB"| Providers["Groq · Gemini · OpenRouter · Ollama"]
  GW -.->|"5. Non-blocking after()"| Traces["Async Trace Pipeline"]
  Traces --> DB[("PostgreSQL (Neon)")]
```

---

## Feature Matrix

| Category | Capability | Status | Implementation |
|---|---|---:|---|
| **M1** Gateway API | OpenAI-compatible `/v1/chat/completions`, SSE streaming, tool calls, bearer auth | Implemented | [route.ts](./src/app/v1/chat/completions/route.ts) |
| **M2** Routing & Resilience | `cheapest`, `fastest`, `best_quality`, `auto`/unknown routing, retries, circuit breaker, chaos hook | Implemented | [router.ts](./src/lib/router.ts), [circuit-breaker.ts](./src/lib/circuit-breaker.ts) |
| **M3** Budgets & Limits | Per-key sliding-window RPM (`429`), per-team token & INR budgets (`USD_TO_INR_RATE=85`) | Implemented | [auth.ts](./src/lib/auth.ts) |
| **M4** Semantic Cache | Team-isolated embeddings, configurable threshold (`0.92`) & TTL (`3600s`), tool/temp bypass | Implemented | [semantic-cache.ts](./src/lib/semantic-cache.ts) |
| **M5** Guardrails | Pre-provider & pre-log PII redaction (Phone, Email, Aadhaar, PAN), blocked topics, JSON Schema 1-retry repair | Implemented | [guardrails.ts](./src/lib/guardrails.ts) |
| **M6** Prompts & Evals | Versioned templates (`v1`/`v2`) with `{{variables}}`, multi-model eval runner, zero-deploy promotion | Implemented | [prompts](./src/app/api/admin/prompts/route.ts), [evals](./src/app/api/admin/evals/route.ts) |
| **M7** Observability | Non-blocking async traces (`after()` + Redis Streams), p50/p95 latency, error rate, spend by team | Implemented | [tracing.ts](./src/lib/tracing.ts), [traces](./src/app/api/admin/traces/route.ts) |
| **M8** Refund Agent | Mock `orders` DB + `lookup_order` & `issue_refund` tools routed exclusively via gateway | Implemented | [refund/route.ts](./src/app/api/agent/refund/route.ts) |
| **G1** Admin UI | Modern sidebar console: Observability, Teams, Prompts/Evals, Refund Agent, API Playground | Implemented | [page.tsx](./src/app/page.tsx) |
| **G2** Load Test | 50-concurrent-stream SSE benchmark script | Included | [load-test.ts](./scripts/load-test.ts) |
| **Bonus 1** MCP Server | JSON-RPC `tools/list` & `tools/call` (`get_top_spending_team`, `get_platform_summary`) | Implemented | [mcp/route.ts](./src/app/api/mcp/route.ts) |
| **Bonus 3** Hindi PII | Redacts Devanagari digits (`०-९`) for Hindi phone & Aadhaar numbers | Implemented | [guardrails.ts](./src/lib/guardrails.ts) |

---

## Console Walkthrough

Open the live deployment (or `http://localhost:3000`) in an **incognito window** — no login wall blocks evaluation:

1. **Overview & Traces** — Live p50/p95 latency, cache hit rate, INR spend, PII redacted counter, provider circuit-breaker states (`CLOSED` / `OPEN` / `HALF_OPEN`), team budget progress bars, and a **clickable Trace Inspector**.
2. **Teams & Budgets** — Create teams with isolated API keys, switch routing policies (`cheapest`, `fastest`, `best_quality`), and manage RPM/INR budgets & blocked topics.
3. **Prompts & Evals** — Compare `v1` vs `v2` prompts across configured models (accuracy, latency, INR cost) and **Promote** a version with zero redeployment.
4. **Refund Agent** — One-click test scenarios (`ORD-1001` eligible cold biryani, `ORD-1002` ineligible, `ORD-1003` missing item) showing live tool calls (`lookup_order` → `issue_refund`) through the gateway.
5. **API Playground** — Built-in presets for **PII Redaction**, **Chaos Fallback**, and **Blocked Topic (`403`)** testing, plus SSE streaming toggle.

### Seeded Demo Credentials
- **Core Product Team (`cheapest`):** `tm_demo_core_platform_key_2026`
- **Refund Resolution Team (`best_quality`):** `tm_refund_agent_key_2026`

---

## Required API Contracts & Chaos Hooks

| Endpoint / Header | Behaviour |
|---|---|
| `POST /v1/chat/completions` | OpenAI-compatible chat completions, `stream: true` SSE, tool calls, `model: "auto"` & unknown model routing |
| `X-Tomato-Chaos: fail-provider=<name>` | Forces `<name>` to fail for that single request and triggers fallback |
| `POST /api/eval/team` | Creates team & key (`rpm`, `budget_inr`, `blocked_topics`) → `{"api_key": "..."}` |
| `GET /api/eval/providers` | Returns active provider names accepted by chaos header → `{"providers": ["groq", "groq-fast", "gemini"]}` |

<details>
<summary><b>Try Live API Examples (curl)</b></summary>

```bash
# 1. List active providers
curl https://your-app.vercel.app/api/eval/providers

# 2. Create an evaluation team
curl -X POST https://your-app.vercel.app/api/eval/team \
  -H "Content-Type: application/json" \
  -d '{"rpm": 60, "budget_inr": 500, "blocked_topics": ["competitor_pricing"]}'

# 3. Chat completion with auto routing & PII redaction
curl -X POST https://your-app.vercel.app/v1/chat/completions \
  -H "Authorization: Bearer tm_demo_core_platform_key_2026" \
  -H "Content-Type: application/json" \
  -d '{"model": "auto", "messages": [{"role": "user", "content": "Call +91-9876543210. Say hello!"}]}'

# 4. Chaos test: force groq-fast failure -> automatic fallback to gemini
curl -X POST https://your-app.vercel.app/v1/chat/completions \
  -H "Authorization: Bearer tm_demo_core_platform_key_2026" \
  -H "X-Tomato-Chaos: fail-provider=groq-fast" \
  -H "Content-Type: application/json" \
  -d '{"model": "auto", "messages": [{"role": "user", "content": "Confirm fallback worked."}]}'

# 5. Streaming SSE
curl -N -X POST https://your-app.vercel.app/v1/chat/completions \
  -H "Authorization: Bearer tm_demo_core_platform_key_2026" \
  -H "Content-Type: application/json" \
  -d '{"model": "auto", "stream": true, "messages": [{"role": "user", "content": "Count 1 to 5."}]}'
```

</details>

---

## Quick Start

### 1. Environment Variables
Copy [`.env.example`](./.env.example) to `.env` and configure:
- `DATABASE_URL` — PostgreSQL connection string (Neon or local Docker)
- `REDIS_URL` — Redis connection string (Upstash `rediss://...` or local Docker)
- `TOMATO_ENABLE_EVAL_HOOKS=true` — Enables `/api/eval/*` hooks
- `GROQ_API_KEY` — Free tier (`openai/gpt-oss-120b`, `openai/gpt-oss-20b`)
- `GEMINI_API_KEY` — Free tier (`gemini-3.5-flash-lite` + embeddings)
- Optional: `OPENROUTER_API_KEY`, `OLLAMA_BASE_URL` (local Llama development)

### 2. Run Locally
```bash
docker compose up -d          # Optional if using cloud Neon + Upstash
npm install
npm run db:migrate            # Create Postgres tables
npm run db:seed               # Seed demo teams, prompts, eval dataset & mock orders
npm run dev                   # Start http://localhost:3000
```

---

## Testing & Verification

```bash
npm test          # Vitest unit suite (9/9 passing: PII, Hindi PII, schema repair, routing, CB, cache)
npm run build     # Next.js production build & TypeScript type-check
npm run load-test # G2: 50 concurrent SSE streams benchmark
```

---

<details>
<summary><b>Architecture Walkthrough Q&A</b></summary>

- **Where does the hot path end?** Auth (15s Redis-cached), sliding-window RPM check, budget check, PII redaction, blocked topics, semantic cache lookup, provider routing/fallback, and schema repair run synchronously; trace persistence and team spend updates run asynchronously via Next.js `after()` and Redis Streams (`MAXLEN ~ 10000`).
- **How does the circuit breaker open/close?** Tracks failures in a 60s Redis window (`CIRCUIT_BREAKER_WINDOW_SECONDS`). At 3 failures it opens for 30s (`OPEN`), skipping the provider during routing. After cooldown it transitions to `HALF_OPEN` for 1 probe request: success resets to `CLOSED`; failure re-opens.
- **How do we prevent wrong cache hits?** Cache lookups filter strictly by `team_id` and match `cache_key_hash` (`team_id | model | policy | prompt_version | response_format`), with automatic bypass when `tools` are present, `temperature > 0.3`, or `stream: true`.

</details>

---

## AI Usage Log
- **Architecture & Code Generation:** Used AI coding assistant to scaffold Next.js App Router API routes, PostgreSQL schema, Redis sliding-window rate limiter, circuit breaker, modern sidebar console UI, and Vitest test suite.
- **Live Verification & Fixes:** Verified active Groq (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`) and Gemini (`gemini-3.5-flash-lite`) model endpoints against live APIs, verified 10/10 end-to-end gateway/chaos/agent flows, and validated production build & unit tests (`9/9`).
