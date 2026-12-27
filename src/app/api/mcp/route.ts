import { NextRequest, NextResponse } from "next/server";
import { query } from "@/db/pool";
import { getCircuitStatusMap } from "@/lib/circuit-breaker";
import { getActiveProviderNames } from "@/lib/providers";

/**
 * Bonus Feature #1: MCP-compatible JSON-RPC endpoint exposing platform
 * analytics and operational insights (e.g., "Which team spent the most?").
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      jsonrpc?: string;
      id?: string | number;
      method: string;
      params?: { name?: string; arguments?: Record<string, unknown> };
    };

    if (body.method === "tools/list") {
      return NextResponse.json({
        jsonrpc: "2.0",
        id: body.id ?? 1,
        result: {
          tools: [
            {
              name: "get_top_spending_team",
              description: "Returns the team with the highest INR spend.",
              inputSchema: { type: "object", properties: {} },
            },
            {
              name: "get_platform_summary",
              description:
                "Returns p50/p95 latency, error rate, total spend, and provider circuit breaker status.",
              inputSchema: { type: "object", properties: {} },
            },
          ],
        },
      });
    }

    if (body.method === "tools/call") {
      const toolName = body.params?.name;
      if (toolName === "get_top_spending_team") {
        const res = await query(
          `SELECT name, spend_inr::float AS spend_inr, budget_inr::float AS budget_inr, tokens_used
           FROM teams ORDER BY spend_inr DESC LIMIT 1;`
        );
        return NextResponse.json({
          jsonrpc: "2.0",
          id: body.id ?? 1,
          result: {
            content: [{ type: "text", text: JSON.stringify(res.rows[0] || null) }],
          },
        });
      }
      if (toolName === "get_platform_summary") {
        const [mRes, cb] = await Promise.all([
          query(
            `SELECT COUNT(*)::int AS total_requests,
                    COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY latency_ms), 0)::float AS p50_ms,
                    COALESCE(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY latency_ms), 0)::float AS p95_ms,
                    COALESCE(SUM(cost_inr), 0)::float AS total_spend_inr
             FROM traces;`
          ),
          getCircuitStatusMap(getActiveProviderNames()),
        ]);
        return NextResponse.json({
          jsonrpc: "2.0",
          id: body.id ?? 1,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify({ metrics: mRes.rows[0], circuit_breakers: cb }),
              },
            ],
          },
        });
      }
    }

    return NextResponse.json(
      { jsonrpc: "2.0", id: body.id ?? null, error: { code: -32601, message: "Method not found" } },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "MCP error" },
      { status: 500 }
    );
  }
}
