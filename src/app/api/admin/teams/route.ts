import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/db/pool";
import { hashKey } from "@/lib/auth";

export async function GET() {
  try {
    const teamsRes = await query(
      `SELECT t.*,
              COALESCE(
                json_agg(
                  json_build_object(
                    'id', k.id,
                    'key_prefix', k.key_prefix,
                    'label', k.label,
                    'is_active', k.is_active,
                    'created_at', k.created_at
                  )
                ) FILTER (WHERE k.id IS NOT NULL),
                '[]'::json
              ) AS keys
       FROM teams t
       LEFT JOIN api_keys k ON k.team_id = t.id
       GROUP BY t.id
       ORDER BY t.created_at ASC;`
    );
    return NextResponse.json({ teams: teamsRes.rows });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load teams" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      name: string;
      routing_policy?: "cheapest" | "fastest" | "best_quality";
      rpm_limit?: number;
      token_budget?: number;
      budget_inr?: number;
      blocked_topics?: string[];
    };
    if (!body.name?.trim()) {
      return NextResponse.json({ error: "Team name is required" }, { status: 400 });
    }

    const teamId = crypto.randomUUID();
    const keyId = crypto.randomUUID();
    const rawKey = `tm_${crypto.randomBytes(18).toString("hex")}`;

    await query(
      `INSERT INTO teams (id, name, routing_policy, rpm_limit, token_budget, budget_inr, blocked_topics)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb);`,
      [
        teamId,
        body.name.trim(),
        body.routing_policy || "cheapest",
        body.rpm_limit ?? 60,
        body.token_budget ?? 1000000,
        body.budget_inr ?? 500,
        JSON.stringify(body.blocked_topics ?? []),
      ]
    );

    await query(
      `INSERT INTO api_keys (id, team_id, key_hash, key_prefix, label, is_active)
       VALUES ($1, $2, $3, $4, 'primary', TRUE);`,
      [keyId, teamId, hashKey(rawKey), rawKey.slice(0, 12)]
    );

    return NextResponse.json(
      { team_id: teamId, api_key: rawKey },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create team" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      id: string;
      routing_policy?: "cheapest" | "fastest" | "best_quality";
      rpm_limit?: number;
      token_budget?: number;
      budget_inr?: number;
      blocked_topics?: string[];
    };

    if (!body.id) {
      return NextResponse.json({ error: "Team id is required" }, { status: 400 });
    }

    await query(
      `UPDATE teams
       SET routing_policy = COALESCE($2, routing_policy),
           rpm_limit = COALESCE($3, rpm_limit),
           token_budget = COALESCE($4, token_budget),
           budget_inr = COALESCE($5, budget_inr),
           blocked_topics = COALESCE($6::jsonb, blocked_topics)
       WHERE id = $1;`,
      [
        body.id,
        body.routing_policy ?? null,
        body.rpm_limit ?? null,
        body.token_budget ?? null,
        body.budget_inr ?? null,
        body.blocked_topics ? JSON.stringify(body.blocked_topics) : null,
      ]
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update team" },
      { status: 500 }
    );
  }
}
