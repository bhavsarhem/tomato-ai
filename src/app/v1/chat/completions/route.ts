import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  authenticateApiKey,
  checkRateLimitRpm,
  checkTeamBudget,
} from "@/lib/auth";
import {
  checkBlockedTopics,
  redactMessages,
  validateJsonSchemaOutput,
} from "@/lib/guardrails";
import { computeCostInr, ProviderError } from "@/lib/providers";
import { routeAndExecute } from "@/lib/router";
import {
  lookupSemanticCache,
  shouldBypassCache,
  storeSemanticCache,
} from "@/lib/semantic-cache";
import { publishTraceAsync } from "@/lib/tracing";
import {
  ChatCompletionRequest,
  ChatCompletionResponse,
  TokenUsage,
  TraceEvent,
} from "@/lib/types";

function openaiError(message: string, status: number, type = "invalid_request_error") {
  return NextResponse.json(
    {
      error: {
        message,
        type,
        code: status,
      },
    },
    { status }
  );
}

export async function POST(req: NextRequest) {
  const startTime = Date.now();
  const requestId = `req_${crypto.randomUUID()}`;
  const traceId = crypto.randomUUID();

  let body: ChatCompletionRequest;
  try {
    body = (await req.json()) as ChatCompletionRequest;
  } catch {
    return openaiError("Invalid JSON request body.", 400);
  }

  if (!body.messages || !Array.isArray(body.messages)) {
    return openaiError("'messages' array is required.", 400);
  }

  // 1. Authenticate bearer API key
  const team = await authenticateApiKey(req.headers.get("authorization"));
  if (!team) {
    return openaiError("Invalid or missing API key.", 401, "authentication_error");
  }

  // 2. Enforce per-key RPM rate limit
  const rpm = await checkRateLimitRpm(team.key_id, team.rpm_limit);
  if (!rpm.allowed) {
    publishTraceAsync({
      id: traceId,
      request_id: requestId,
      team_id: team.id,
      team_name: team.name,
      route: "/v1/chat/completions",
      requested_model: body.model || "auto",
      selected_provider: null,
      selected_model: null,
      prompt_version: body.prompt_version || null,
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
      cost_inr: 0,
      latency_ms: Date.now() - startTime,
      gateway_overhead_ms: Date.now() - startTime,
      cache_hit: false,
      fallback_occurred: false,
      status_code: 429,
      error_message: "RPM rate limit exceeded",
      pii_redacted_count: 0,
      schema_repaired: false,
      request_preview: "",
      response_preview: "",
      metadata: { rpm_limit: rpm.limit },
    });
    return NextResponse.json(
      {
        error: {
          message: `Rate limit exceeded (${rpm.limit} requests/min).`,
          type: "rate_limit_exceeded",
          code: 429,
        },
      },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  // 3. Enforce team token & INR budget
  const budgetCheck = checkTeamBudget(team);
  if (!budgetCheck.allowed) {
    publishTraceAsync({
      id: traceId,
      request_id: requestId,
      team_id: team.id,
      team_name: team.name,
      route: "/v1/chat/completions",
      requested_model: body.model || "auto",
      selected_provider: null,
      selected_model: null,
      prompt_version: body.prompt_version || null,
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
      cost_inr: 0,
      latency_ms: Date.now() - startTime,
      gateway_overhead_ms: Date.now() - startTime,
      cache_hit: false,
      fallback_occurred: false,
      status_code: 429,
      error_message: budgetCheck.reason || "Budget exceeded",
      pii_redacted_count: 0,
      schema_repaired: false,
      request_preview: "",
      response_preview: "",
      metadata: {},
    });
    return openaiError(budgetCheck.reason || "Team budget exceeded.", 429, "insufficient_quota");
  }

  // 4. Redact PII before blocked-topic check, cache, provider call, or logging
  const { messages: sanitizedMessages, redactedCount, types: piiTypes } =
    redactMessages(body.messages);

  const sanitizedReq: ChatCompletionRequest = {
    ...body,
    model: body.model || "auto",
    messages: sanitizedMessages,
  };

  const lastUserMsg =
    [...sanitizedMessages].reverse().find((m) => m.role === "user")?.content || "";

  // 5. Check team blocked topics
  const topicCheck = checkBlockedTopics(sanitizedMessages, team.blocked_topics);
  if (topicCheck.blocked) {
    publishTraceAsync({
      id: traceId,
      request_id: requestId,
      team_id: team.id,
      team_name: team.name,
      route: "/v1/chat/completions",
      requested_model: sanitizedReq.model,
      selected_provider: null,
      selected_model: null,
      prompt_version: sanitizedReq.prompt_version || null,
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
      cost_inr: 0,
      latency_ms: Date.now() - startTime,
      gateway_overhead_ms: Date.now() - startTime,
      cache_hit: false,
      fallback_occurred: false,
      status_code: 403,
      error_message: `Blocked topic policy triggered: ${topicCheck.topic}`,
      pii_redacted_count: redactedCount,
      schema_repaired: false,
      request_preview: typeof lastUserMsg === "string" ? lastUserMsg : "",
      response_preview: "",
      metadata: { blocked_topic: topicCheck.topic, pii_types: piiTypes },
    });
    return openaiError(
      `Request blocked by team policy (topic: '${topicCheck.topic}').`,
      403,
      "policy_violation"
    );
  }

  // 6. Semantic Cache lookup (team-isolated & context-aware)
  const bypassInfo = shouldBypassCache(
    sanitizedReq,
    req.headers.get("x-tomato-cache")
  );
  if (!bypassInfo.bypass) {
    try {
      const cacheHit = await lookupSemanticCache(
        team.id,
        sanitizedReq,
        team.routing_policy
      );
      if (cacheHit.hit && cacheHit.response) {
        const latencyMs = Date.now() - startTime;
        const cachedContent =
          cacheHit.response.choices?.[0]?.message?.content || "";
        publishTraceAsync({
          id: traceId,
          request_id: requestId,
          team_id: team.id,
          team_name: team.name,
          route: "/v1/chat/completions",
          requested_model: sanitizedReq.model,
          selected_provider: "semantic-cache",
          selected_model: cacheHit.response.model,
          prompt_version: sanitizedReq.prompt_version || null,
          prompt_tokens: 0,
          completion_tokens: 0,
          total_tokens: 0,
          cost_inr: 0,
          latency_ms: latencyMs,
          gateway_overhead_ms: latencyMs,
          cache_hit: true,
          fallback_occurred: false,
          status_code: 200,
          error_message: null,
          pii_redacted_count: redactedCount,
          schema_repaired: false,
          request_preview: typeof lastUserMsg === "string" ? lastUserMsg : "",
          response_preview: typeof cachedContent === "string" ? cachedContent : "",
          metadata: { similarity: cacheHit.similarity, pii_types: piiTypes },
        });
        return NextResponse.json(cacheHit.response, {
          status: 200,
          headers: {
            "X-Tomato-Cache": "HIT",
            "X-Tomato-Request-Id": requestId,
          },
        });
      }
    } catch (err) {
      console.error("[Cache] lookup error (bypassing):", err);
    }
  }

  // 7. Route & Execute with Chaos Hook + Retry/Fallback + Circuit Breaker
  const chaosHeader = req.headers.get("x-tomato-chaos");
  let chaosFailProvider: string | null = null;
  if (chaosHeader && chaosHeader.startsWith("fail-provider=")) {
    chaosFailProvider = chaosHeader.slice("fail-provider=".length).trim();
  }

  const preProviderTime = Date.now();
  const gatewayPreMs = preProviderTime - startTime;

  try {
    const routed = await routeAndExecute(
      sanitizedReq,
      team.routing_policy,
      chaosFailProvider
    );

    // 8A. Streaming SSE path
    if (sanitizedReq.stream && routed.streamResponse?.body) {
      const upstreamBody = routed.streamResponse.body;
      const decoder = new TextDecoder();
      let streamUsage: TokenUsage | undefined;
      let accumulatedText = "";

      const transform = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          controller.enqueue(chunk);
          const text = decoder.decode(chunk, { stream: true });
          for (const line of text.split("\n")) {
            if (!line.startsWith("data: ")) continue;
            const dataStr = line.slice(6).trim();
            if (dataStr === "[DONE]") continue;
            try {
              const parsed = JSON.parse(dataStr) as {
                choices?: Array<{ delta?: { content?: string } }>;
                usage?: TokenUsage;
              };
              const delta = parsed.choices?.[0]?.delta?.content;
              if (delta) accumulatedText += delta;
              if (parsed.usage) streamUsage = parsed.usage;
            } catch {
              // ignore partial SSE JSON
            }
          }
        },
        flush() {
          const totalLatency = Date.now() - startTime;
          const usage: TokenUsage = streamUsage || {
            prompt_tokens: Math.ceil(JSON.stringify(sanitizedMessages).length / 4),
            completion_tokens: Math.ceil(accumulatedText.length / 4),
            total_tokens:
              Math.ceil(JSON.stringify(sanitizedMessages).length / 4) +
              Math.ceil(accumulatedText.length / 4),
          };
          const costInr = computeCostInr(routed.providerCfg, usage);
          const traceEvent: TraceEvent = {
            id: traceId,
            request_id: requestId,
            team_id: team.id,
            team_name: team.name,
            route: "/v1/chat/completions",
            requested_model: sanitizedReq.model,
            selected_provider: routed.providerCfg.provider,
            selected_model: routed.providerCfg.model,
            prompt_version: sanitizedReq.prompt_version || null,
            prompt_tokens: usage.prompt_tokens,
            completion_tokens: usage.completion_tokens,
            total_tokens: usage.total_tokens,
            cost_inr: costInr,
            latency_ms: totalLatency,
            gateway_overhead_ms: gatewayPreMs,
            cache_hit: false,
            fallback_occurred: routed.fallbackOccurred,
            status_code: 200,
            error_message: null,
            pii_redacted_count: redactedCount,
            schema_repaired: false,
            request_preview: typeof lastUserMsg === "string" ? lastUserMsg : "",
            response_preview: accumulatedText,
            metadata: {
              stream: true,
              attempts: routed.attempts,
              pii_types: piiTypes,
            },
          };
          publishTraceAsync(traceEvent);
        },
      });

      return new Response(upstreamBody.pipeThrough(transform), {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Tomato-Provider": routed.providerCfg.provider,
          "X-Tomato-Fallback": String(routed.fallbackOccurred),
          "X-Tomato-Request-Id": requestId,
        },
      });
    }

    // 8B. Non-streaming path + JSON Schema validation (max 1 repair retry)
    let finalResponse = routed.response as ChatCompletionResponse;
    let schemaRepaired = false;
    let totalUsage: TokenUsage = finalResponse.usage || {
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
    };

    const jsonSchema = sanitizedReq.response_format?.json_schema?.schema;
    if (sanitizedReq.response_format?.type === "json_schema" && jsonSchema) {
      const content = finalResponse.choices?.[0]?.message?.content ?? null;
      const check1 = validateJsonSchemaOutput(content, jsonSchema);

      if (!check1.valid) {
        // Perform strictly ONE automatic repair retry
        schemaRepaired = true;
        const repairReq: ChatCompletionRequest = {
          ...sanitizedReq,
          messages: [
            ...sanitizedReq.messages,
            { role: "assistant", content: content || "" },
            {
              role: "user",
              content: `Your previous response failed JSON Schema validation (${check1.errors}). Return ONLY valid JSON matching this schema: ${JSON.stringify(jsonSchema)}`,
            },
          ],
        };
        const repaired = await routeAndExecute(
          repairReq,
          team.routing_policy,
          chaosFailProvider
        );
        if (repaired.response) {
          finalResponse = repaired.response;
          if (repaired.response.usage) {
            totalUsage = {
              prompt_tokens:
                totalUsage.prompt_tokens + repaired.response.usage.prompt_tokens,
              completion_tokens:
                totalUsage.completion_tokens +
                repaired.response.usage.completion_tokens,
              total_tokens:
                totalUsage.total_tokens + repaired.response.usage.total_tokens,
            };
          }
          const repairedContent =
            finalResponse.choices?.[0]?.message?.content ?? null;
          const check2 = validateJsonSchemaOutput(repairedContent, jsonSchema);
          if (!check2.valid) {
            return openaiError(
              `JSON Schema validation failed after 1 repair retry: ${check2.errors}`,
              422,
              "schema_validation_error"
            );
          }
        }
      }
    }

    const totalLatency = Date.now() - startTime;
    const costInr = computeCostInr(routed.providerCfg, totalUsage);
    const assistantPreview =
      finalResponse.choices?.[0]?.message?.content ||
      JSON.stringify(finalResponse.choices?.[0]?.message?.tool_calls || "");

    // Store in semantic cache asynchronously if eligible
    if (!bypassInfo.bypass && !finalResponse.choices?.[0]?.message?.tool_calls) {
      storeSemanticCache(
        team.id,
        sanitizedReq,
        team.routing_policy,
        finalResponse
      ).catch((err) => console.error("[Cache] store error:", err));
    }

    publishTraceAsync({
      id: traceId,
      request_id: requestId,
      team_id: team.id,
      team_name: team.name,
      route: "/v1/chat/completions",
      requested_model: sanitizedReq.model,
      selected_provider: routed.providerCfg.provider,
      selected_model: routed.providerCfg.model,
      prompt_version: sanitizedReq.prompt_version || null,
      prompt_tokens: totalUsage.prompt_tokens,
      completion_tokens: totalUsage.completion_tokens,
      total_tokens: totalUsage.total_tokens,
      cost_inr: costInr,
      latency_ms: totalLatency,
      gateway_overhead_ms: gatewayPreMs,
      cache_hit: false,
      fallback_occurred: routed.fallbackOccurred,
      status_code: 200,
      error_message: null,
      pii_redacted_count: redactedCount,
      schema_repaired: schemaRepaired,
      request_preview: typeof lastUserMsg === "string" ? lastUserMsg : "",
      response_preview: assistantPreview,
      metadata: {
        attempts: routed.attempts,
        pii_types: piiTypes,
        cache_bypass_reason: bypassInfo.reason,
      },
    });

    return NextResponse.json(finalResponse, {
      status: 200,
      headers: {
        "X-Tomato-Cache": "MISS",
        "X-Tomato-Provider": routed.providerCfg.provider,
        "X-Tomato-Fallback": String(routed.fallbackOccurred),
        "X-Tomato-Request-Id": requestId,
      },
    });
  } catch (err) {
    const status = err instanceof ProviderError ? err.status : 502;
    const message = err instanceof Error ? err.message : "Gateway execution error";

    publishTraceAsync({
      id: traceId,
      request_id: requestId,
      team_id: team.id,
      team_name: team.name,
      route: "/v1/chat/completions",
      requested_model: sanitizedReq.model,
      selected_provider: null,
      selected_model: null,
      prompt_version: sanitizedReq.prompt_version || null,
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
      cost_inr: 0,
      latency_ms: Date.now() - startTime,
      gateway_overhead_ms: gatewayPreMs,
      cache_hit: false,
      fallback_occurred: true,
      status_code: status,
      error_message: message,
      pii_redacted_count: redactedCount,
      schema_repaired: false,
      request_preview: typeof lastUserMsg === "string" ? lastUserMsg : "",
      response_preview: "",
      metadata: { pii_types: piiTypes },
    });

    return openaiError(message, status, "provider_error");
  }
}
