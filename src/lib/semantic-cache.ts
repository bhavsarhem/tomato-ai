import crypto from "crypto";
import { query } from "@/db/pool";
import { config } from "@/lib/config";
import {
  ChatCompletionRequest,
  ChatCompletionResponse,
  RoutingPolicy,
} from "@/lib/types";

const EMBED_DIM = 128;

/**
 * Generates an embedding vector. Uses Gemini's free embedding API when
 * GEMINI_API_KEY is configured, and falls back to a deterministic local
 * character-trigram hash embedding so semantic similarity works even offline.
 */
export async function generateEmbedding(text: string): Promise<number[]> {
  if (config.providers.geminiApiKey) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent?key=${config.providers.geminiApiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "models/text-embedding-004",
            content: { parts: [{ text }] },
          }),
          signal: AbortSignal.timeout(4000),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          embedding?: { values?: number[] };
        };
        if (data.embedding?.values && data.embedding.values.length > 0) {
          return data.embedding.values;
        }
      }
    } catch {
      // Fall back to local trigram embedding without blocking request
    }
  }
  return trigramEmbedding(text);
}

export function trigramEmbedding(text: string): number[] {
  const vec = new Array<number>(EMBED_DIM).fill(0);
  const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (!normalized) return vec;

  const padded = ` ${normalized} `;
  for (let i = 0; i <= padded.length - 3; i++) {
    const trigram = padded.slice(i, i + 3);
    const hash = crypto.createHash("md5").update(trigram).digest();
    const idx = hash.readUInt16BE(0) % EMBED_DIM;
    const sign = hash[2] % 2 === 0 ? 1 : -1;
    vec[idx] += sign;
  }

  // L2 normalize
  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  return vec.map((v) => v / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function shouldBypassCache(
  req: ChatCompletionRequest,
  bypassHeader: string | null
): { bypass: boolean; reason?: string } {
  if (bypassHeader?.toLowerCase() === "bypass") {
    return { bypass: true, reason: "explicit_bypass_header" };
  }
  if (req.tools && req.tools.length > 0) {
    return { bypass: true, reason: "tool_calls_present" };
  }
  if (req.temperature !== undefined && req.temperature > 0.3) {
    return { bypass: true, reason: "high_temperature_nondeterministic" };
  }
  if (req.stream) {
    return { bypass: true, reason: "streaming_response" };
  }
  return { bypass: false };
}

function buildPromptText(req: ChatCompletionRequest): string {
  return req.messages
    .map((m) => `${m.role}:${typeof m.content === "string" ? m.content : ""}`)
    .join("\n");
}

function buildContextHash(
  teamId: string,
  model: string,
  policy: RoutingPolicy,
  promptVersion: string,
  responseFormat: string
): string {
  return crypto
    .createHash("sha256")
    .update(`${teamId}|${model}|${policy}|${promptVersion}|${responseFormat}`)
    .digest("hex");
}

export async function lookupSemanticCache(
  teamId: string,
  req: ChatCompletionRequest,
  policy: RoutingPolicy
): Promise<{
  hit: boolean;
  similarity?: number;
  response?: ChatCompletionResponse;
}> {
  const promptText = buildPromptText(req);
  const embedding = await generateEmbedding(promptText);
  const promptVersion = req.prompt_version || "none";
  const responseFormat = req.response_format?.type || "text";
  const contextHash = buildContextHash(
    teamId,
    req.model,
    policy,
    promptVersion,
    responseFormat
  );

  const res = await query<{
    id: string;
    embedding_json: number[];
    response_payload: ChatCompletionResponse;
  }>(
    `SELECT id, embedding_json, response_payload
     FROM semantic_cache
     WHERE team_id = $1
       AND cache_key_hash = $2
       AND expires_at > NOW()
     ORDER BY created_at DESC
     LIMIT 50;`,
    [teamId, contextHash]
  );

  let bestMatch: {
    id: string;
    similarity: number;
    response: ChatCompletionResponse;
  } | null = null;

  for (const row of res.rows) {
    const sim = cosineSimilarity(embedding, row.embedding_json);
    if (sim >= config.cache.similarityThreshold) {
      if (!bestMatch || sim > bestMatch.similarity) {
        bestMatch = {
          id: row.id,
          similarity: sim,
          response: row.response_payload,
        };
      }
    }
  }

  if (!bestMatch) {
    return { hit: false };
  }

  // Increment hit metric asynchronously
  query("UPDATE semantic_cache SET hits = hits + 1 WHERE id = $1;", [
    bestMatch.id,
  ]).catch(() => {});

  return {
    hit: true,
    similarity: Number(bestMatch.similarity.toFixed(4)),
    response: bestMatch.response,
  };
}

export async function storeSemanticCache(
  teamId: string,
  req: ChatCompletionRequest,
  policy: RoutingPolicy,
  response: ChatCompletionResponse
): Promise<void> {
  const promptText = buildPromptText(req);
  const embedding = await generateEmbedding(promptText);
  const promptVersion = req.prompt_version || "none";
  const responseFormat = req.response_format?.type || "text";
  const contextHash = buildContextHash(
    teamId,
    req.model,
    policy,
    promptVersion,
    responseFormat
  );

  const id = crypto.randomUUID();
  const expiresAt = new Date(
    Date.now() + config.cache.ttlSeconds * 1000
  ).toISOString();

  await query(
    `INSERT INTO semantic_cache (
       id, team_id, cache_key_hash, prompt_text, embedding_json,
       model, routing_policy, prompt_version, response_format,
       response_payload, expires_at
     ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10::jsonb, $11);`,
    [
      id,
      teamId,
      contextHash,
      promptText,
      JSON.stringify(embedding),
      req.model,
      policy,
      promptVersion,
      responseFormat,
      JSON.stringify(response),
      expiresAt,
    ]
  );
}
