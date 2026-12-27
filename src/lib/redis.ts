import Redis from "ioredis";
import { config } from "@/lib/config";

interface MemoryEntry {
  value: string;
  expiresAt?: number;
}

class InMemoryRedisFallback {
  private store = new Map<string, MemoryEntry>();
  private zsets = new Map<string, Array<{ score: number; member: string }>>();
  private streams = new Map<string, Array<{ id: string; fields: string[] }>>();

  private cleanup(key: string) {
    const entry = this.store.get(key);
    if (entry?.expiresAt && Date.now() > entry.expiresAt) {
      this.store.delete(key);
    }
  }

  async get(key: string): Promise<string | null> {
    this.cleanup(key);
    return this.store.get(key)?.value ?? null;
  }

  async set(
    key: string,
    value: string,
    mode?: string,
    duration?: number
  ): Promise<"OK"> {
    const expiresAt =
      mode === "EX" && duration ? Date.now() + duration * 1000 : undefined;
    this.store.set(key, { value, expiresAt });
    return "OK";
  }

  async del(...keys: string[]): Promise<number> {
    let count = 0;
    for (const k of keys) {
      if (this.store.delete(k)) count++;
      if (this.zsets.delete(k)) count++;
    }
    return count;
  }

  async zadd(key: string, score: number, member: string): Promise<number> {
    const list = this.zsets.get(key) ?? [];
    list.push({ score, member });
    this.zsets.set(key, list);
    return 1;
  }

  async zremrangebyscore(
    key: string,
    min: number,
    max: number
  ): Promise<number> {
    const list = this.zsets.get(key) ?? [];
    const filtered = list.filter((i) => i.score < min || i.score > max);
    const removed = list.length - filtered.length;
    this.zsets.set(key, filtered);
    return removed;
  }

  async zcard(key: string): Promise<number> {
    return (this.zsets.get(key) ?? []).length;
  }

  async expire(key: string, _seconds: number): Promise<number> {
    return this.store.has(key) || this.zsets.has(key) ? 1 : 0;
  }

  async xadd(
    streamKey: string,
    _maxLenTag: string,
    _approx: string,
    maxLen: number,
    _id: string,
    ...fields: string[]
  ): Promise<string> {
    const list = this.streams.get(streamKey) ?? [];
    const id = `${Date.now()}-${list.length}`;
    list.push({ id, fields });
    if (list.length > maxLen) {
      list.splice(0, list.length - maxLen);
    }
    this.streams.set(streamKey, list);
    return id;
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __tomatoRedisClient: Redis | undefined;
  // eslint-disable-next-line no-var
  var __tomatoMemoryRedis: InMemoryRedisFallback | undefined;
}

export function getRedis(): Redis | InMemoryRedisFallback {
  if (!config.redisUrl) {
    if (!global.__tomatoMemoryRedis) {
      global.__tomatoMemoryRedis = new InMemoryRedisFallback();
    }
    return global.__tomatoMemoryRedis;
  }
  if (!global.__tomatoRedisClient) {
    global.__tomatoRedisClient = new Redis(config.redisUrl, {
      maxRetriesPerRequest: 2,
      enableReadyCheck: false,
      lazyConnect: true,
    });
    global.__tomatoRedisClient.on("error", (err) => {
      console.error("[Redis] connection error:", err.message);
    });
  }
  return global.__tomatoRedisClient;
}
