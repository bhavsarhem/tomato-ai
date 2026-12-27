import { NextRequest, NextResponse } from "next/server";
import { query } from "@/db/pool";
import { ChatCompletionResponse, ChatMessage, ToolDefinition } from "@/lib/types";

const REFUND_TOOLS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "lookup_order",
      description:
        "Look up a Tomato food order by order_id (e.g. ORD-1001) to inspect items, status, amount, and refund eligibility.",
      parameters: {
        type: "object",
        properties: {
          order_id: {
            type: "string",
            description: "The Tomato order ID, e.g. ORD-1001",
          },
        },
        required: ["order_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "issue_refund",
      description:
        "Issue a refund for an eligible Tomato order. Only call this after verifying eligibility via lookup_order.",
      parameters: {
        type: "object",
        properties: {
          order_id: {
            type: "string",
            description: "The Tomato order ID to refund",
          },
          reason: {
            type: "string",
            description: "Short reason for issuing the refund",
          },
        },
        required: ["order_id", "reason"],
      },
    },
  },
];

async function executeRefundTool(
  name: string,
  argsJson: string
): Promise<Record<string, unknown>> {
  let args: Record<string, string> = {};
  try {
    args = JSON.parse(argsJson || "{}");
  } catch {
    return { error: "Invalid tool arguments JSON" };
  }

  const orderId = (args.order_id || "").trim().toUpperCase();
  if (!orderId) return { error: "order_id is required" };

  if (name === "lookup_order") {
    const res = await query(
      `SELECT order_id, customer_name, item_summary, amount_inr::float AS amount_inr,
              status, issue_reported, refund_eligible, refund_reason
       FROM orders WHERE order_id = $1;`,
      [orderId]
    );
    if (res.rows.length === 0) {
      return { found: false, message: `Order ${orderId} not found.` };
    }
    return { found: true, order: res.rows[0] };
  }

  if (name === "issue_refund") {
    const res = await query<{
      order_id: string;
      status: string;
      refund_eligible: boolean;
      refund_reason: string;
      amount_inr: string;
    }>(
      `SELECT order_id, status, refund_eligible, refund_reason, amount_inr
       FROM orders WHERE order_id = $1;`,
      [orderId]
    );
    if (res.rows.length === 0) {
      return { success: false, message: `Order ${orderId} not found.` };
    }
    const order = res.rows[0];
    if (order.status === "refunded") {
      return {
        success: false,
        message: `Order ${orderId} was already refunded.`,
      };
    }
    if (!order.refund_eligible) {
      return {
        success: false,
        message: `Order ${orderId} is NOT eligible for refund: ${order.refund_reason}`,
      };
    }
    await query(
      `UPDATE orders SET status = 'refunded', updated_at = NOW() WHERE order_id = $1;`,
      [orderId]
    );
    return {
      success: true,
      order_id: orderId,
      refunded_amount_inr: Number(order.amount_inr),
      reason: args.reason || order.refund_reason,
    };
  }

  return { error: `Unknown tool: ${name}` };
}

export async function GET() {
  try {
    const res = await query(
      `SELECT order_id, customer_name, item_summary, amount_inr::float AS amount_inr,
              status, issue_reported, refund_eligible, refund_reason, updated_at
       FROM orders ORDER BY order_id ASC;`
    );
    return NextResponse.json({ orders: res.rows });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load orders" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      message: string;
      api_key?: string;
    };
    if (!body.message?.trim()) {
      return NextResponse.json(
        { error: "message is required" },
        { status: 400 }
      );
    }

    // Load active promoted prompt from Prompt Registry
    let systemPrompt =
      "You are Tomato Support AI. Always use lookup_order to verify order details and eligibility before calling issue_refund.";
    let promptVersion = "fallback";
    try {
      const pRes = await query<{ template: string; version: number }>(
        `SELECT pv.template, pv.version
         FROM prompts p
         JOIN prompt_versions pv ON pv.id = p.active_version_id
         WHERE p.slug = 'refund-resolution'
         LIMIT 1;`
      );
      if (pRes.rows.length > 0) {
        systemPrompt = pRes.rows[0].template
          .replace(/\{\{customer_name\}\}/g, "Valued Customer")
          .replace(/\{\{loyalty_tier\}\}/g, "Gold");
        promptVersion = `v${pRes.rows[0].version}`;
      }
    } catch {
      // use fallback prompt
    }

    const gatewayUrl = `${req.nextUrl.origin}/v1/chat/completions`;
    const agentApiKey = body.api_key || "tm_refund_agent_key_2026";

    const messages: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      { role: "user", content: body.message },
    ];

    const toolLog: Array<{
      tool: string;
      arguments: string;
      result: Record<string, unknown>;
    }> = [];

    let finalReply = "";
    for (let round = 0; round < 4; round++) {
      const gwRes = await fetch(gatewayUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${agentApiKey}`,
        },
        body: JSON.stringify({
          model: "auto",
          messages,
          tools: REFUND_TOOLS,
          prompt_version: promptVersion,
        }),
      });

      if (!gwRes.ok) {
        const errText = await gwRes.text();
        return NextResponse.json(
          { error: `Gateway error (${gwRes.status}): ${errText}` },
          { status: gwRes.status }
        );
      }

      const data = (await gwRes.json()) as ChatCompletionResponse;
      const assistantMsg = data.choices?.[0]?.message;
      if (!assistantMsg) break;

      messages.push(assistantMsg);

      if (assistantMsg.tool_calls && assistantMsg.tool_calls.length > 0) {
        for (const tc of assistantMsg.tool_calls) {
          const toolResult = await executeRefundTool(
            tc.function.name,
            tc.function.arguments
          );
          toolLog.push({
            tool: tc.function.name,
            arguments: tc.function.arguments,
            result: toolResult,
          });
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            name: tc.function.name,
            content: JSON.stringify(toolResult),
          });
        }
      } else {
        finalReply = assistantMsg.content || "";
        break;
      }
    }

    return NextResponse.json({
      reply: finalReply,
      prompt_version: promptVersion,
      tool_calls: toolLog,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Refund agent failed" },
      { status: 500 }
    );
  }
}
