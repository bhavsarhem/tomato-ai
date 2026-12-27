import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/db/pool";
import { hashKey } from "@/lib/auth";
import { config } from "@/lib/config";

export async function POST(req: NextRequest) {
  if (!config.enableEvalHooks) {
    return NextResponse.json(
      { error: "Evaluation hooks are disabled (set TOMATO_ENABLE_EVAL_HOOKS=true)." },
      { status: 404 }
    );
  }

  let body: {
    rpm?: number;
    budget_inr?: number;
    blocked_topics?: string[];
  } = {};
  try {
    const raw = await req.text();
    if (raw.trim()) {
      body = JSON.parse(raw);
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const teamId = crypto.randomUUID();
  const keyId = crypto.randomUUID();
  const rawApiKey = `tm_eval_${crypto.randomBytes(18).toString("hex")}`;
  const keyHash = hashKey(rawApiKey);
  const keyPrefix = rawApiKey.slice(0, 12);

  const rpm = typeof body.rpm === "number" && body.rpm > 0 ? body.rpm : 60;
  const budgetInr =
    typeof body.budget_inr === "number" && body.budget_inr >= 0
      ? body.budget_inr
      : 500;
  const blockedTopics = Array.isArray(body.blocked_topics)
    ? body.blocked_topics
    : [];

  await query(
    `INSERT INTO teams (id, name, routing_policy, rpm_limit, token_budget, budget_inr, blocked_topics)
     VALUES ($1, $2, 'cheapest', $3, 1000000, $4, $5::jsonb);`,
    [
      teamId,
      `Eval Team ${teamId.slice(0, 6)}`,
      rpm,
      budgetInr,
      JSON.stringify(blockedTopics),
    ]
  );

  await query(
    `INSERT INTO api_keys (id, team_id, key_hash, key_prefix, label, is_active)
     VALUES ($1, $2, $3, $4, 'eval-hook-key', TRUE);`,
    [keyId, teamId, keyHash, keyPrefix]
  );

  // Exact required response shape from Section 5.3
  return NextResponse.json({ api_key: rawApiKey }, { status: 201 });
}
