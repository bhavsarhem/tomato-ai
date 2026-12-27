# Tomato AI Platform — Problem Statement

## 1. Project Overview

**Project:** Tomato AI Platform  
**Role / scale context:** AI Engineer — Scale  
**Primary objective:** Build an internal LLM platform that allows 40 product teams to access multiple LLM providers through one reliable, secure, observable, and cost-controlled API.

### The problem

Tomato currently has 40 product teams integrating directly with five LLM providers. This creates several operational problems:

1. **Unpredictable spend:** Teams use providers independently, making cost difficult to control and forecast.
2. **Provider dependency:** An outage at one provider previously caused customer support to become unavailable for three hours.
3. **No prompt governance:** There is no reliable way to identify which prompt version is running in production.
4. **Sensitive data exposure:** Customer phone numbers can appear in logs.
5. **Fragmented observability:** There is no unified view of provider usage, latency, errors, cache performance, or spend by team.

### What must be built

Build an internal AI platform with an **OpenAI-compatible LLM gateway**. Product teams should integrate with the gateway instead of calling LLM providers directly.

The platform must include:

- A gateway / data plane for chat completions, streaming, tool calls, routing, fallbacks, caching, and guardrails.
- A control plane and admin interface for teams, API keys, budgets, routing policies, and prompt management.
- An asynchronous trace pipeline so telemetry collection does not slow down user requests.
- A background evaluation runner for comparing prompts and models.
- A working Tomato refund-resolution agent that accesses LLMs only through the gateway.

The implementation must use **at least two real LLM providers**.

---

## 2. Main Goals

The platform should provide one consistent integration point while solving these problems:

| Goal | Expected outcome |
|---|---|
| Unified access | Teams use one OpenAI-compatible API instead of integrating each provider separately. |
| Reliability | Requests can move to another provider when the selected provider fails. |
| Cost control | Each team has enforceable rate limits and token / INR budgets. |
| Data protection | Sensitive data is redacted before reaching providers and before being written to logs. |
| Consistency | Prompts are versioned, evaluated, and promoted centrally. |
| Performance | Frequently repeated, safe requests can be served from a team-isolated semantic cache. |
| Observability | Every request can be traced, and platform performance and spend can be monitored. |
| Proof of functionality | A refund-resolution agent successfully uses the platform end to end. |

---

## 3. Expected Architecture

The system is expected to be split into multiple logical services. They may be deployed independently or organized as modules, provided the responsibilities and request boundaries are clear.

```text
                           ┌──────────────────────────┐
                           │     Control Plane        │
                           │ Teams, Keys, Budgets,    │
                           │ Policies, Prompt Registry│
                           └────────────┬─────────────┘
                                        │ configuration
                                        ▼
┌────────────────┐            ┌──────────────────────────┐
│ Product Teams  │───────────▶│      LLM Gateway         │
│ / Refund Agent │  OpenAI API│         Data Plane       │
└────────────────┘            │ Auth, Limits, Routing,   │
                              │ Cache, Guardrails, Retry │
                              └───────┬───────────┬──────┘
                                      │           │
                         provider call│           │async trace event
                                      ▼           ▼
                         ┌─────────────────┐  ┌───────────────┐
                         │ LLM Providers   │  │ Queue / Event │
                         │ At least 2      │  │ Pipeline      │
                         └─────────────────┘  └───────┬───────┘
                                                     ▼
                                             ┌───────────────┐
                                             │ Trace Store   │
                                             │ / Analytics   │
                                             └───────────────┘

                         ┌──────────────────────────┐
                         │      Eval Runner         │
                         │ Background prompt/model │
                         │ comparison jobs         │
                         └──────────────────────────┘
```

### 3.1 Gateway — Data Plane

The gateway is the runtime entry point for product-team requests. It is on the critical request path and must:

- Expose an OpenAI-compatible chat-completions API.
- Authenticate teams using bearer API keys.
- Support normal and streaming responses, including tool calls.
- Apply team rate limits and budget checks.
- Select a provider and model according to the team's routing policy.
- Apply cache lookup and guardrails.
- Retry or fall back when a provider fails.
- Record usage and publish trace events asynchronously.

**Important:** The gateway must not wait for trace persistence. Trace events should be handed off to a queue or equivalent asynchronous mechanism.

### 3.2 Control Plane and Admin UI

The control plane manages configuration and governance rather than handling provider inference directly. It must support management of:

- Teams and their API keys.
- Team request-per-minute limits.
- Team token and INR budgets.
- Provider/model routing policies.
- Blocked-topic policies.
- Prompt templates and versions.
- Prompt-version promotion.

An admin UI is part of the expected architecture. A functional UI is listed as a good-to-have item, while the underlying platform capabilities are mandatory.

### 3.3 Asynchronous Trace Pipeline

The gateway publishes trace events to a queue or equivalent mechanism. A background consumer stores and indexes those events.

The gateway's response must not depend on trace-store availability or trace-write latency. The system should define how it handles queue failures or backpressure without blocking normal inference requests.

### 3.4 Evaluation Runner

The evaluation runner executes background jobs against evaluation datasets. It must compare prompt versions and models, measure accuracy, latency, and cost, and make results available for review.

### 3.5 Reference Application — Refund Agent

Build a Tomato refund-resolution agent that:

- Uses tools backed by a mock orders database.
- Sends all LLM requests through the Tomato gateway.
- Does not call provider APIs directly.
- Produces request traces that can be inspected in the platform.

---

## 4. Technology Choices

Any technology stack is acceptable. Suggested options from the brief are:

| Component | Suggested technologies |
|---|---|
| Gateway | Go, Node.js, or Python |
| Control plane | PostgreSQL |
| Rate limits and cache | Redis |
| Semantic cache / vector search | pgvector or Qdrant |
| Trace storage / analytics | ClickHouse, PostgreSQL, or OpenSearch |
| Queue | Redis Streams, Kafka, or AWS SQS |
| LLM integrations | At least two real LLM providers |

These are suggestions, not mandatory technology choices. The functional requirements and API contract are the important part.

---

## 5. Required API Contract and Automated Test Hooks

These interfaces and behaviours are explicit requirements. **Keep the paths, HTTP methods, header names, request fields, and response shapes exactly as specified.**

### 5.1 OpenAI-compatible chat completions

**Endpoint**

```http
POST /v1/chat/completions
Authorization: Bearer <api_key>
Content-Type: application/json
```

The endpoint must support:

- OpenAI-compatible chat-completion requests and responses.
- `stream: true` using Server-Sent Events (SSE).
- Tool/function calls.
- Per-team authentication and policy enforcement.

### 5.2 Chaos testing header

The automated tests use this header to simulate a provider failure:

```http
X-Tomato-Chaos: fail-provider=<name>
```

When the header is present, the gateway must treat the named provider as failing **for that request**. It should then use the configured retry/fallback behaviour so the request can still succeed through another provider when one is available.

The provider name in the header must match one of the names returned by `/api/eval/providers`.

### 5.3 Create an evaluation team and API key

**Endpoint**

```http
POST /api/eval/team
```

**Optional request body**

```json
{
  "rpm": 60,
  "budget_inr": 500,
  "blocked_topics": ["topic-name"]
}
```

The fields are optional:

- `rpm`: requests-per-minute limit for the created team.
- `budget_inr`: INR budget for the created team.
- `blocked_topics`: topics that the team's requests must not be allowed to process.

**Required response shape**

```json
{
  "api_key": "<generated_api_key>"
}
```

The endpoint creates a team with one API key and returns that key. The generated key must be usable as a bearer token against the gateway.

### 5.4 List supported provider names

**Endpoint**

```http
GET /api/eval/providers
```

**Required response shape**

```json
{
  "providers": ["<name>", "<name>"]
}
```

The returned values must be the actual provider names accepted by the chaos header.

### 5.5 Unknown model names and automatic routing

The tests may send a request containing:

```json
{
  "model": "auto"
}
```

If the gateway does not recognize a requested model name, it must route the request using the authenticated team's routing policy. It must not simply reject the request because the model name is unknown.

### 5.6 Test-hook deployment flag

The three `/api/eval/*` test hooks must be enabled through an environment flag on the deployment. The brief does not prescribe the environment-variable name; choose one and document it clearly.

---

## 6. Mandatory Functional Requirements

The following eight requirements are mandatory and correspond to the main evaluation categories.

### M1 — Gateway API

Build an OpenAI-compatible gateway that supports:

- `POST /v1/chat/completions`.
- Standard chat-completion requests and responses.
- Streaming responses using SSE when `stream: true`.
- Tool calls across at least two LLM providers.
- Per-team API keys.

**Expected result:** A client can switch from calling a provider directly to calling the Tomato gateway with minimal API changes.

### M2 — Routing and Resilience

Implement routing and provider failure handling.

**Routing policies:**

- **Cheapest:** Prefer the eligible provider/model with the lowest configured cost.
- **Fastest:** Prefer the eligible provider/model with the lowest expected latency.
- **Best quality:** Prefer the provider/model selected for the highest quality under the platform's configured policy.

**Resilience requirements:**

- Automatically fall back when a provider returns HTTP 429 or 5xx, or when a request times out.
- Support retries and backoff.
- Implement a circuit breaker.
- Honour the chaos header and keep requests working through fallback when another eligible provider is available.

The circuit breaker should prevent repeated calls to a provider that is consistently failing and should allow controlled recovery checks before normal traffic is restored.

### M3 — Budgets and Rate Limits

Enforce usage controls per team and per key.

| Control | Scope | Required behaviour |
|---|---|---|
| Token budget | Team | Track token consumption and prevent usage beyond the configured allowance. |
| INR budget | Team | Track estimated/actual provider spend in INR and enforce the configured budget. |
| Request rate limit | API key / team policy | Enforce requests per minute and return a clear `429` response when exceeded. |

Additional requirements:

- Account for provider-reported token usage.
- Usage accounting should match the token counts returned by providers.
- Define how provider cost is converted into INR and document the pricing assumptions or configuration used.
- Return clear error responses when a budget or rate limit is exceeded.

### M4 — Semantic Cache

Implement an embedding-based semantic cache.

It must provide:

- Embedding-based similarity matching rather than only exact-string matching.
- A configurable similarity threshold.
- A configurable time-to-live (TTL).
- Isolation between teams so one team's cached data cannot be served to another team.
- A cache-hit metric.

**Correctness requirement:** The cache must not return an answer merely because two prompts look similar. Cache keys and eligibility checks should include relevant context such as team, model/policy, prompt version, and other response-affecting request settings. Requests involving non-deterministic tool execution or other unsafe-to-reuse behaviour should bypass the cache unless safe reuse is explicitly guaranteed.

The brief specifically evaluates whether the cache can avoid serving wrong answers. Document the chosen threshold, isolation strategy, and cache bypass rules.

### M5 — Guardrails and Data Protection

Implement request and response safety controls.

#### PII redaction

Detect and redact at least these data types before sending content to an LLM provider:

- Phone numbers.
- Email addresses.
- Aadhaar numbers.
- PAN identifiers.

The same sensitive values must also be redacted before content is written to application logs or traces. Avoid logging raw request bodies or raw provider payloads that could reintroduce PII.

#### Blocked topics

- Support a blocked-topics policy per team.
- Reject or safely handle requests that violate that team's policy.
- Use the `blocked_topics` field in the evaluation-team creation hook.

#### JSON Schema output validation

- Allow structured output to be validated against a JSON Schema.
- Detect invalid output.
- Automatically retry once with a repair instruction.
- Validate the repaired output before returning it.
- Do not retry indefinitely; the repair attempt is limited to one automatic retry.

### M6 — Prompt Registry and Evaluations

Create a versioned prompt-management and evaluation system.

#### Prompt registry

- Store prompts centrally.
- Support prompt variables / placeholders.
- Maintain multiple versions of a prompt, such as v1 and v2.
- Make the active version identifiable.
- Promote a prompt version without deploying new gateway or application code.

#### Evaluation datasets and runs

- Store evaluation datasets with test inputs and expected outcomes or scoring criteria.
- Run comparisons of prompt v1 versus prompt v2.
- Compare each prompt version across at least two models.
- Report at least:
  - Accuracy.
  - Latency.
  - Cost.

The system must make it possible to review the results and promote a selected prompt version without a deployment.

### M7 — Observability

Create a trace for every gateway request.

Each trace should capture at least:

- Team / request identity.
- Selected route and provider.
- Token usage.
- INR cost.
- Latency.
- Cache hit or miss.
- Whether fallback occurred.
- Error outcome, where applicable.

The trace pipeline must be asynchronous and must not block the gateway response while writing to the trace store.

#### Dashboard

Provide a dashboard showing:

- p50 latency.
- p95 latency.
- Error rate.
- Spend by team.

The dashboard should make it possible to identify which teams and providers contribute to latency, errors, and cost.

### M8 — Reference Refund-resolution Agent

Build a working Tomato refund-resolution agent.

Requirements:

- Use a mock orders database.
- Expose tools the agent can call to retrieve order details and support refund-resolution workflows.
- Route every LLM interaction through the Tomato gateway.
- Demonstrate tool calls through the gateway.
- Make the agent's traces visible in the observability interface.

The reference app is the end-to-end proof that the platform is usable by a real product application.

---

## 7. Good-to-have Requirements

These features are desirable but are not part of the mandatory list.

### G1 — Admin UI

A user interface to manage:

- Teams and API keys.
- Budgets and rate limits.
- Routing policies.
- Other relevant platform settings.

### G2 — Load Testing

Run a load test with:

- 50 concurrent streams.
- Gateway overhead p95 below 50 ms, excluding provider response time.

Record the test setup, environment, results, and methodology in the README. Clearly distinguish gateway overhead from end-to-end latency.

### G3 — Shadow Traffic

Send a copy of selected production-like requests to a candidate model without using the candidate's response for the live user response. Produce a comparison report between the live and candidate model.

---

## 8. Bonus Features

Any working bonus feature may earn additional points.

1. **MCP server:** Expose platform information through an MCP server. Example query: “Which team spent the most yesterday?”
2. **Online A/B routing:** Route traffic between alternatives and compare online metrics.
3. **Hindi PII detection:** Detect and redact PII written in Hindi text.

---

## 9. Evaluation and Scoring

| Evaluation area | What will be assessed | Points |
|---|---|---:|
| Gateway API | OpenAI compatibility, streaming, tool calls | 15 |
| Routing and resilience | Routing policies, fallback, circuit breaker, chaos tests | 15 |
| Budgets and limits | Correct accounting, enforcement, error responses | 10 |
| Semantic cache | Hit rate, team isolation, prevention of incorrect cache responses | 8 |
| Guardrails | PII redaction, blocked-topic policy, schema repair | 12 |
| Prompt registry and evals | Versioning, comparison runs, prompt promotion | 12 |
| Observability | Async traces, dashboard, spend by team | 10 |
| Reference agent | End-to-end refund agent through the gateway | 8 |
| Engineering | Deployment, load test, documentation, tests | 10 |
| **Mandatory total** |  | **100** |
| Bonus | Any working bonus feature | **+30** |

---

## 10. Walkthrough Questions to Prepare For

The reviewer will ask about the design and operational trade-offs. Prepare clear explanations and, ideally, demonstrate them in the running system.

### 10.1 Where does the hot path end?

Explain which operations must finish before the response is returned and which work is asynchronous.

A sensible boundary is:

- **Synchronous / hot path:** authentication, policy lookup or cached policy access, budget and rate-limit checks, guardrails, cache lookup, provider selection, provider request, fallback, response validation, and returning the response.
- **Asynchronous / off the hot path:** trace persistence, analytics aggregation, evaluation jobs, and other reporting work.

The exact design may differ, but trace storage and dashboard aggregation must not delay the user response.

### 10.2 How does the circuit breaker open and close?

Be able to explain:

- Which failures count toward opening the breaker.
- The failure threshold and measurement window.
- The open-state cooldown period.
- How requests are routed while the breaker is open.
- How a half-open state or equivalent recovery probe works.
- When the provider is considered healthy again.

The configuration should be explicit and testable.

### 10.3 How do you prevent the cache from serving a wrong answer?

Explain:

- How embeddings and similarity thresholds are used.
- Which request attributes are part of cache identity.
- How data is isolated by team.
- How TTL and invalidation work.
- Which requests bypass caching, especially requests with tool calls or dynamic/private context.
- How cache correctness is tested.

### 10.4 What breaks first at 10× traffic?

Identify likely bottlenecks and how the design responds. Consider:

- Provider rate limits and concurrency quotas.
- Gateway CPU, memory, and connection pools.
- Queue throughput and trace-consumer lag.
- Redis throughput and hot keys.
- Database connection limits and control-plane read load.
- Vector-search throughput and embedding generation cost.
- Budget-accounting contention and consistency.

Describe monitoring signals, scaling strategy, backpressure behaviour, and graceful degradation.

---

## 11. Suggested End-to-end Request Flow

This is a practical interpretation of how the mandatory pieces fit together.

1. A product team sends `POST /v1/chat/completions` with `Authorization: Bearer <api_key>`.
2. The gateway authenticates the key and resolves the owning team.
3. The gateway loads the team's routing, budget, rate-limit, and guardrail policies.
4. It checks request limits and remaining budget. If a limit is exceeded, it returns a clear error, normally HTTP 429 for rate-limit enforcement.
5. It detects and redacts PII in the request before provider dispatch and before any logging.
6. It checks the team's semantic cache, applying configured eligibility, similarity threshold, and TTL rules.
7. On a cache miss, it selects a provider/model using the team's policy. A model value of `auto` or an unknown model name must invoke policy-based routing.
8. It sends the request to the provider. If a provider fails with 429, 5xx, timeout, or the chaos hook, the gateway applies retry/backoff and fallback rules, subject to the circuit-breaker state.
9. It validates structured output when a JSON Schema is supplied. If validation fails, it makes one repair retry and validates again.
10. It returns the normal response or streams the response to the client using SSE.
11. It publishes a redacted trace event asynchronously. A background consumer persists it for dashboards and trace inspection.
12. Usage accounting records provider-reported token counts and the corresponding INR spend.

The exact ordering of cache lookup, policy checks, and guardrails must preserve security and correctness. For example, a cache hit must not bypass team isolation, blocked-topic checks, or applicable budget controls.

---

## 12. Suggested Implementation Milestones

The following order reduces integration risk. It is a suggested delivery sequence, not an additional requirement from the brief.

### Milestone 1 — Foundation and API contract

- Create the repository and service structure.
- Configure at least two provider integrations.
- Implement bearer-key authentication.
- Implement `/v1/chat/completions` for non-streaming requests.
- Implement the exact evaluation test hooks.

### Milestone 2 — Streaming, tools, and routing

- Add SSE streaming.
- Add tool-call support.
- Add `auto` and team-policy routing.
- Add cheapest, fastest, and best-quality policies.
- Add retries, backoff, fallback, circuit breaker, and chaos-header behaviour.

### Milestone 3 — Limits and usage accounting

- Add per-key RPM enforcement.
- Add per-team token and INR budgets.
- Record provider-reported token usage.
- Add clear limit and budget error responses.

### Milestone 4 — Guardrails and cache

- Add PII detection and redaction.
- Add blocked-topic policies.
- Add JSON Schema validation and one repair retry.
- Add team-isolated semantic cache, TTL, threshold, and hit-rate metrics.

### Milestone 5 — Tracing and dashboard

- Publish trace events asynchronously.
- Store and query traces.
- Show request-level details and the required dashboard metrics.
- Verify trace failures do not block gateway responses.

### Milestone 6 — Prompt registry and evals

- Add prompt variables and version history.
- Add datasets and evaluation jobs.
- Compare v1/v2 across at least two models.
- Add prompt promotion without application deployment.

### Milestone 7 — Reference agent and final validation

- Build the mock orders database and refund tools.
- Connect the agent only to the gateway.
- Verify its tool calls and traces.
- Run automated tests, chaos tests, and deployment checks.
- Add README documentation and, if implemented, the 50-stream load-test results.

---

## 13. Definition of Done

The project is ready for evaluation when all the following are true:

- [ ] The required repository is public and was created after the brief unlocks.
- [ ] At least two real LLM providers are integrated.
- [ ] The gateway accepts bearer API keys and implements `POST /v1/chat/completions`.
- [ ] Streaming SSE and tool calls work through the gateway.
- [ ] Per-team keys, routing policies, retries, fallbacks, and circuit breaker work.
- [ ] The exact chaos header causes the selected provider to be treated as failing for that request, while fallback can still succeed.
- [ ] `/api/eval/team` creates a team with one key and returns the exact `{"api_key": "..."}` response shape.
- [ ] `/api/eval/providers` returns the actual accepted provider names.
- [ ] `model: "auto"` and unknown model names route according to team policy.
- [ ] Team token / INR budgets and per-key RPM limits are enforced.
- [ ] Provider token usage is reflected in usage accounting.
- [ ] Semantic cache threshold, TTL, team isolation, and hit-rate metric work.
- [ ] Phone, email, Aadhaar, and PAN data are redacted before provider calls and before logs/traces.
- [ ] Blocked topics are enforced per team.
- [ ] JSON Schema validation performs at most one automatic repair retry.
- [ ] Prompt versions, datasets, evaluation comparisons, and promotion work.
- [ ] Traces are persisted asynchronously and include the required fields.
- [ ] Dashboard displays p50, p95, error rate, and spend by team.
- [ ] The refund agent uses the gateway for every LLM interaction and its traces are visible.
- [ ] Deployment instructions, environment variables, test instructions, and architecture decisions are documented.
- [ ] If G2 is implemented, the README includes the 50-concurrent-stream load-test setup and results.

---

## 14. Repository and Submission Expectations

The brief explicitly requires a **public GitHub repository created after the brief unlocks**.

The repository README should explain at least:

- System architecture and service responsibilities.
- How to configure and run the platform.
- Required environment variables, including provider credentials and the flag that enables evaluation test hooks.
- Which provider names are accepted by the chaos header.
- How to create an evaluation team and call the gateway.
- How to run streaming and tool-call examples.
- How routing, retries, fallback, and circuit breaking work.
- How budgets and provider token accounting are calculated.
- Cache isolation, similarity threshold, TTL, and bypass rules.
- PII redaction and blocked-topic behaviour.
- How to create, compare, and promote prompt versions.
- How to inspect traces and dashboard metrics.
- How to run the refund-resolution agent.
- Automated test and chaos-test commands.
- Load-test methodology and results, if G2 is implemented.

---

## 15. Key Interpretation: What Is Being Evaluated?

This is not simply a chat application with multiple model APIs. It is a small internal AI infrastructure platform.

The central evaluation is whether the platform can safely and reliably mediate LLM usage for many independent teams:

- **Gateway quality:** Does one API work consistently across providers?
- **Resilience:** Can the platform continue operating when one provider fails?
- **Governance:** Can each team have its own keys, budgets, limits, and policies?
- **Data protection:** Is PII removed before data leaves the platform and before it is stored in logs?
- **Operational visibility:** Can an operator explain where a request went, what it cost, and why it failed or fell back?
- **Prompt lifecycle:** Can prompt changes be evaluated and promoted without a redeployment?
- **Real integration:** Can a real agent use the gateway, tools, and observability features together?

A strong submission should demonstrate these behaviours with automated tests and a working end-to-end walkthrough, not only describe them in documentation.
