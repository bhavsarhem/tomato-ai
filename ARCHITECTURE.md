# Tomato AI Platform — Architecture & Design Trade-offs

## 1. System Architecture

```mermaid
flowchart LR
  Teams["40 Product Teams / Refund Agent"] -->|"POST /v1/chat/completions (Bearer Key)"| GW["LLM Gateway (Next.js Edge/Node)"]
  CP["Control Plane UI & APIs"] -->|"Teams, Keys, Budgets, Prompts"| DB[("PostgreSQL + pgvector")]
  GW -->|"15s Cached Policy / RPM / CB"| Redis[("Redis (Upstash / Local)")]
  GW -->|"Vector Similarity Lookup"| DB
  GW -->|"Retry / Fallback / Chaos"| Providers["LLM Providers (Groq, Gemini, OpenRouter, Ollama)"]
  GW -.->|"Non-blocking after() / Redis Stream"| Queue["Async Trace Pipeline"]
  Queue --> DB
  Eval["Eval Runner"] -->|"v1 vs v2 across 2+ Models"| Providers
  Eval --> DB
```

---

## 2. Hot Path vs. Asynchronous Off-Path

- **Synchronous Hot Path** (must finish before responding):
  1. Bearer key authentication (15s Redis-cached `TeamContext` lookup).
  2. Sliding-window RPM rate limit (`ZREMRANGEBYSCORE` + `ZCARD` + `ZADD` in Redis).
  3. Team token & INR budget pre-check.
  4. Input guardrails: PII redaction (Phone, Email, Aadhaar, PAN + Hindi Devanagari PII) and team `blocked_topics` enforcement.
  5. Team-isolated semantic cache lookup (bypassed for tool calls, high temperature, or streaming).
  6. Policy-based provider selection (`cheapest`, `fastest`, `best_quality`), chaos header check (`X-Tomato-Chaos`), circuit breaker check, retry/backoff, and automatic fallback.
  7. Output guardrail: JSON Schema validation (`ajv`) with **at most 1 automatic repair retry**.
- **Asynchronous Off-Path** (never blocks user latency):
  - `publishTraceAsync()` uses Next.js `after()` (Vercel `waitUntil`) to publish redacted trace events to Redis Streams (`tomato:traces`, bounded `MAXLEN ~ 10000`), persist to PostgreSQL `traces`, and increment team `tokens_used` and `spend_inr`.
  - If Redis or PostgreSQL trace writes fail, errors are logged and the gateway response still succeeds.

---

## 3. Data Model (PostgreSQL)

- `teams`: `id`, `name`, `routing_policy`, `rpm_limit`, `token_budget`, `tokens_used`, `budget_inr`, `spend_inr`, `blocked_topics`
- `api_keys`: `id`, `team_id`, `key_hash` (SHA-256), `key_prefix`, `label`, `is_active`
- `prompts` & `prompt_versions`: versioned templates (`v1`, `v2`, ...) with `{{variables}}` and `active_version_id` for zero-deploy promotion
- `eval_datasets` & `eval_runs`: test cases and model/prompt comparison metrics (accuracy, latency, INR cost)
- `semantic_cache`: `team_id`-isolated entries with `cache_key_hash` (covering `team_id | model | policy | prompt_version | response_format`), `embedding_json`, `hits`, `expires_at`
- `traces`: redacted request/response previews, provider, model, tokens, INR cost, latency, gateway overhead, cache hit, fallback flag, PII count
- `orders`: mock orders database for the Refund-Resolution Agent

---

## 4. Circuit Breaker State Machine

- **CLOSED**: Normal traffic flows; failures are tracked in a sliding `CIRCUIT_BREAKER_WINDOW_SECONDS` (default 60s) window.
- **OPEN**: Trips when failures ≥ `CIRCUIT_BREAKER_FAILURE_THRESHOLD` (default 3). Requests immediately skip this provider and fall back to the next eligible provider.
- **HALF_OPEN**: After `CIRCUIT_BREAKER_COOLDOWN_SECONDS` (default 30s), one controlled probe request is allowed. Success resets to `CLOSED`; failure re-opens for another cooldown.

---

## 5. Semantic Cache Correctness & Isolation

1. **Team Isolation**: Every query filters strictly by `WHERE team_id = $1 AND expires_at > NOW()`.
2. **Context Identity**: `cache_key_hash` binds `team_id`, `model`, `routing_policy`, `prompt_version`, and `response_format` so a `v1` answer or different JSON schema is never returned for `v2`.
3. **Bypass Rules**: Requests with `tools`, `temperature > 0.3`, `stream: true`, or `X-Tomato-Cache: bypass` skip the cache.
4. **Threshold**: Configurable via `SEMANTIC_CACHE_THRESHOLD` (default `0.92`).

---

## 6. What Breaks First at 10× Traffic?

1. **Upstream Provider Rate Limits (429s)**: Mitigated by multi-provider fallback, circuit breakers, and semantic caching for repeated FAQs.
2. **PostgreSQL Connection Pool Saturation**: Mitigated by PgBouncer / Neon pooled connections, Redis caching of auth/policies on the hot path, and moving trace writes off the hot path.
3. **Budget Accounting Contention**: At 10× concurrency, `UPDATE teams SET spend_inr = ...` can contend on hot team rows; at higher scale, batch increments from the Redis Stream consumer every 1–5s instead of per-request `UPDATE`.
4. **Embedding Latency**: Mitigated by local trigram fallback if Gemini embedding API times out (>4s), or moving to a dedicated Redis/pgvector HNSW index.
