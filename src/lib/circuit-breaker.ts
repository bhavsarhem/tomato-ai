import { config } from "@/lib/config";
import { getRedis } from "@/lib/redis";

export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

interface CircuitRecord {
  state: CircuitState;
  failures: number[];
  openedAt?: number;
}

const PREFIX = "tomato:cb:";

async function getRecord(provider: string): Promise<CircuitRecord> {
  const redis = getRedis();
  const raw = await redis.get(`${PREFIX}${provider}`);
  if (!raw) {
    return { state: "CLOSED", failures: [] };
  }
  try {
    return JSON.parse(raw) as CircuitRecord;
  } catch {
    return { state: "CLOSED", failures: [] };
  }
}

async function saveRecord(provider: string, record: CircuitRecord): Promise<void> {
  const redis = getRedis();
  await redis.set(
    `${PREFIX}${provider}`,
    JSON.stringify(record),
    "EX",
    Math.max(config.circuitBreaker.windowSeconds * 2, 300)
  );
}

export async function canCallProvider(provider: string): Promise<{
  allowed: boolean;
  state: CircuitState;
}> {
  const record = await getRecord(provider);
  if (record.state === "CLOSED") {
    return { allowed: true, state: "CLOSED" };
  }
  if (record.state === "OPEN") {
    const cooldownMs = config.circuitBreaker.cooldownSeconds * 1000;
    if (record.openedAt && Date.now() - record.openedAt >= cooldownMs) {
      record.state = "HALF_OPEN";
      await saveRecord(provider, record);
      return { allowed: true, state: "HALF_OPEN" };
    }
    return { allowed: false, state: "OPEN" };
  }
  // HALF_OPEN allows controlled probe
  return { allowed: true, state: "HALF_OPEN" };
}

export async function recordProviderSuccess(provider: string): Promise<void> {
  const record = await getRecord(provider);
  if (record.state !== "CLOSED" || record.failures.length > 0) {
    await saveRecord(provider, { state: "CLOSED", failures: [] });
  }
}

export async function recordProviderFailure(provider: string): Promise<CircuitState> {
  const now = Date.now();
  const windowMs = config.circuitBreaker.windowSeconds * 1000;
  const record = await getRecord(provider);

  if (record.state === "HALF_OPEN") {
    record.state = "OPEN";
    record.openedAt = now;
    await saveRecord(provider, record);
    return "OPEN";
  }

  const recentFailures = record.failures.filter((ts) => now - ts <= windowMs);
  recentFailures.push(now);

  if (recentFailures.length >= config.circuitBreaker.failureThreshold) {
    const updated: CircuitRecord = {
      state: "OPEN",
      failures: recentFailures,
      openedAt: now,
    };
    await saveRecord(provider, updated);
    return "OPEN";
  }

  await saveRecord(provider, {
    state: "CLOSED",
    failures: recentFailures,
  });
  return "CLOSED";
}

export async function getCircuitStatusMap(
  providers: string[]
): Promise<Record<string, { state: CircuitState; recentFailures: number }>> {
  const result: Record<string, { state: CircuitState; recentFailures: number }> =
    {};
  const now = Date.now();
  const windowMs = config.circuitBreaker.windowSeconds * 1000;
  for (const p of providers) {
    const rec = await getRecord(p);
    result[p] = {
      state: rec.state,
      recentFailures: rec.failures.filter((ts) => now - ts <= windowMs).length,
    };
  }
  return result;
}
