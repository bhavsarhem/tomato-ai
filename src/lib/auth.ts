import crypto from "crypto";
import { query } from "@/db/pool";
import { getRedis } from "@/lib/redis";
import { RoutingPolicy, TeamContext } from "@/lib/types";

export function hashKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey).digest("hex");
}

export async function authenticateApiKey(
  authHeader: string | null
): Promise<TeamContext | null> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const rawKey = authHeader.slice(7).trim();
  if (!rawKey) return null;

  const keyHash = hashKey(rawKey);
  const redis = getRedis();
  const cacheKey = `tomato:auth:${keyHash}`;

  const cached = await redis.get(cacheKey);
  if (cached) {
    try {
      return JSON.parse(cached) as TeamContext;
    } catch {
      // fall through to DB
    }
  }

  const res = await query<{
    team_id: string;
    name: string;
    routing_policy: RoutingPolicy;
    rpm_limit: number;
    token_budget: string;
    tokens_used: string;
    budget_inr: string;
    spend_inr: string;
    blocked_topics: string[];
    key_id: string;
    key_prefix: string;
  }>(
    `SELECT
       t.id AS team_id,
       t.name,
       t.routing_policy,
       t.rpm_limit,
       t.token_budget,
       t.tokens_used,
       t.budget_inr,
       t.spend_inr,
       t.blocked_topics,
       k.id AS key_id,
       k.key_prefix
     FROM api_keys k
     JOIN teams t ON t.id = k.team_id
     WHERE k.key_hash = $1 AND k.is_active = TRUE
     LIMIT 1;`,
    [keyHash]
  );

  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  const ctx: TeamContext = {
    id: row.team_id,
    name: row.name,
    routing_policy: row.routing_policy,
    rpm_limit: row.rpm_limit,
    token_budget: Number(row.token_budget),
    tokens_used: Number(row.tokens_used),
    budget_inr: Number(row.budget_inr),
    spend_inr: Number(row.spend_inr),
    blocked_topics: Array.isArray(row.blocked_topics) ? row.blocked_topics : [],
    key_id: row.key_id,
    key_prefix: row.key_prefix,
  };

  // Short 15-second cache on hot path; invalidated on team policy/budget updates
  await redis.set(cacheKey, JSON.stringify(ctx), "EX", 15);
  return ctx;
}

export async function invalidateTeamAuthCache(): Promise<void> {
  // Auth cache TTL is 15s; direct key invalidation can also be done if keyHash is known.
}

export async function checkRateLimitRpm(
  keyId: string,
  rpmLimit: number
): Promise<{ allowed: boolean; current: number; limit: number }> {
  const redis = getRedis();
  const now = Date.now();
  const windowStart = now - 60_000;
  const zKey = `tomato:rpm:${keyId}`;

  await redis.zremrangebyscore(zKey, 0, windowStart);
  const current = await redis.zcard(zKey);

  if (current >= rpmLimit) {
    return { allowed: false, current, limit: rpmLimit };
  }

  await redis.zadd(zKey, now, `${now}-${Math.random().toString(36).slice(2, 8)}`);
  await redis.expire(zKey, 65);
  return { allowed: true, current: current + 1, limit: rpmLimit };
}

export function checkTeamBudget(team: TeamContext): {
  allowed: boolean;
  reason?: string;
} {
  if (team.tokens_used >= team.token_budget) {
    return {
      allowed: false,
      reason: `Team '${team.name}' has exceeded its token budget (${team.tokens_used}/${team.token_budget}).`,
    };
  }
  if (team.spend_inr >= team.budget_inr) {
    return {
      allowed: false,
      reason: `Team '${team.name}' has exceeded its INR budget (₹${team.spend_inr.toFixed(2)}/₹${team.budget_inr.toFixed(2)}).`,
    };
  }
  return { allowed: true };
}
