import { NextResponse } from "next/server";
import { query } from "@/db/pool";
import { getCircuitStatusMap } from "@/lib/circuit-breaker";
import { getActiveProviderNames } from "@/lib/providers";

export async function GET() {
  try {
    const [tracesRes, metricsRes, teamSpendRes, providerRes, cacheRes] =
      await Promise.all([
        query(
          `SELECT id, request_id, team_id, team_name, route, requested_model,
                  selected_provider, selected_model, prompt_version,
                  prompt_tokens, completion_tokens, total_tokens, cost_inr,
                  latency_ms, gateway_overhead_ms, cache_hit, fallback_occurred,
                  status_code, error_message, pii_redacted_count, schema_repaired,
                  request_preview, response_preview, created_at
           FROM traces
           ORDER BY created_at DESC
           LIMIT 50;`
        ),
        query(
          `SELECT
             COUNT(*)::int AS total_requests,
             COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY latency_ms), 0)::float AS p50_latency_ms,
             COALESCE(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY latency_ms), 0)::float AS p95_latency_ms,
             COALESCE(AVG(gateway_overhead_ms), 0)::float AS avg_overhead_ms,
             COALESCE(AVG(CASE WHEN status_code >= 400 THEN 1.0 ELSE 0.0 END), 0)::float AS error_rate,
             COALESCE(AVG(CASE WHEN cache_hit THEN 1.0 ELSE 0.0 END), 0)::float AS cache_hit_rate,
             COALESCE(SUM(cost_inr), 0)::float AS total_spend_inr,
             COALESCE(SUM(pii_redacted_count), 0)::int AS total_pii_redacted
           FROM traces;`
        ),
        query(
          `SELECT id, name, routing_policy, rpm_limit, tokens_used, token_budget,
                  spend_inr::float AS spend_inr, budget_inr::float AS budget_inr
           FROM teams
           ORDER BY spend_inr DESC;`
        ),
        query(
          `SELECT
             COALESCE(selected_provider, 'none') AS provider,
             COUNT(*)::int AS requests,
             COALESCE(AVG(latency_ms), 0)::float AS avg_latency_ms,
             COALESCE(SUM(cost_inr), 0)::float AS cost_inr,
             COALESCE(SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END), 0)::int AS errors
           FROM traces
           GROUP BY selected_provider
           ORDER BY requests DESC;`
        ),
        query(
          `SELECT COUNT(*)::int AS cached_entries, COALESCE(SUM(hits), 0)::int AS total_cache_hits
           FROM semantic_cache
           WHERE expires_at > NOW();`
        ),
      ]);

    const providerNames = getActiveProviderNames();
    const circuitBreakers = await getCircuitStatusMap(providerNames);

    return NextResponse.json({
      metrics: metricsRes.rows[0] || {},
      spend_by_team: teamSpendRes.rows,
      provider_breakdown: providerRes.rows,
      cache_stats: cacheRes.rows[0] || { cached_entries: 0, total_cache_hits: 0 },
      circuit_breakers: circuitBreakers,
      traces: tracesRes.rows,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load traces" },
      { status: 500 }
    );
  }
}
