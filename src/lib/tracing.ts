import { after } from "next/server";
import { query } from "@/db/pool";
import { redactPiiText } from "@/lib/guardrails";
import { getRedis } from "@/lib/redis";
import { TraceEvent } from "@/lib/types";

const TRACE_STREAM = "tomato:traces";

async function persistTraceAndUsage(event: TraceEvent): Promise<void> {
  // Double-ensure previews are PII-redacted before any storage
  const safeReqPreview = redactPiiText(event.request_preview).text.slice(0, 500);
  const safeResPreview = redactPiiText(event.response_preview).text.slice(0, 500);

  // 1. Push to Redis Stream (bounded MAXLEN so backpressure never OOMs)
  try {
    const redis = getRedis();
    await redis.xadd(
      TRACE_STREAM,
      "MAXLEN",
      "~",
      10000,
      "*",
      "payload",
      JSON.stringify({
        ...event,
        request_preview: safeReqPreview,
        response_preview: safeResPreview,
      })
    );
  } catch (err) {
    console.error("[Trace] Redis stream publish failed (non-blocking):", err);
  }

  // 2. Persist to PostgreSQL Trace Store & update team usage accounting
  try {
    await query(
      `INSERT INTO traces (
         id, request_id, team_id, team_name, route, requested_model,
         selected_provider, selected_model, prompt_version,
         prompt_tokens, completion_tokens, total_tokens, cost_inr,
         latency_ms, gateway_overhead_ms, cache_hit, fallback_occurred,
         status_code, error_message, pii_redacted_count, schema_repaired,
         request_preview, response_preview, metadata
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8, $9,
         $10, $11, $12, $13,
         $14, $15, $16, $17,
         $18, $19, $20, $21,
         $22, $23, $24::jsonb
       );`,
      [
        event.id,
        event.request_id,
        event.team_id,
        event.team_name,
        event.route,
        event.requested_model,
        event.selected_provider,
        event.selected_model,
        event.prompt_version,
        event.prompt_tokens,
        event.completion_tokens,
        event.total_tokens,
        event.cost_inr,
        event.latency_ms,
        event.gateway_overhead_ms,
        event.cache_hit,
        event.fallback_occurred,
        event.status_code,
        event.error_message,
        event.pii_redacted_count,
        event.schema_repaired,
        safeReqPreview,
        safeResPreview,
        JSON.stringify(event.metadata),
      ]
    );

    if (event.team_id && (event.total_tokens > 0 || event.cost_inr > 0)) {
      await query(
        `UPDATE teams
         SET tokens_used = tokens_used + $1,
             spend_inr = spend_inr + $2
         WHERE id = $3;`,
        [event.total_tokens, event.cost_inr, event.team_id]
      );
    }
  } catch (err) {
    // Trace store failure must never break gateway inference
    console.error("[Trace] Postgres persistence failed (non-blocking):", err);
  }
}

/**
 * Schedules trace persistence off the hot path using Next.js `after()`
 * (Vercel waitUntil equivalent) with fire-and-forget fallback.
 */
export function publishTraceAsync(event: TraceEvent): void {
  try {
    after(() => persistTraceAndUsage(event));
  } catch {
    void persistTraceAndUsage(event);
  }
}
