import { config } from "@/lib/config";
import {
  ChatCompletionRequest,
  ChatCompletionResponse,
  ProviderModelConfig,
  TokenUsage,
} from "@/lib/types";

export function getConfiguredProviders(): ProviderModelConfig[] {
  const list: ProviderModelConfig[] = [];

  if (config.providers.groqApiKey) {
    list.push({
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      baseUrl: "https://api.groq.com/openai/v1/chat/completions",
      apiKey: config.providers.groqApiKey,
      inputCostUsdPer1M: 0.59,
      outputCostUsdPer1M: 0.79,
      expectedLatencyMs: 320,
      qualityRank: 85,
      supportsTools: true,
    });
    list.push({
      provider: "groq-fast",
      model: "llama-3.1-8b-instant",
      baseUrl: "https://api.groq.com/openai/v1/chat/completions",
      apiKey: config.providers.groqApiKey,
      inputCostUsdPer1M: 0.05,
      outputCostUsdPer1M: 0.08,
      expectedLatencyMs: 160,
      qualityRank: 70,
      supportsTools: true,
    });
  }

  if (config.providers.geminiApiKey) {
    list.push({
      provider: "gemini",
      model: "gemini-2.5-flash",
      baseUrl:
        "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      apiKey: config.providers.geminiApiKey,
      inputCostUsdPer1M: 0.15,
      outputCostUsdPer1M: 0.6,
      expectedLatencyMs: 420,
      qualityRank: 92,
      supportsTools: true,
    });
  }

  if (config.providers.openrouterApiKey) {
    list.push({
      provider: "openrouter",
      model: "meta-llama/llama-3.3-70b-instruct:free",
      baseUrl: "https://openrouter.ai/api/v1/chat/completions",
      apiKey: config.providers.openrouterApiKey,
      inputCostUsdPer1M: 0.1,
      outputCostUsdPer1M: 0.1,
      expectedLatencyMs: 650,
      qualityRank: 84,
      supportsTools: true,
    });
  }

  if (config.providers.ollamaBaseUrl) {
    const cleanBase = config.providers.ollamaBaseUrl.replace(/\/+$/, "");
    list.push({
      provider: "ollama",
      model: config.providers.ollamaModel || "llama3.2",
      baseUrl: `${cleanBase}/v1/chat/completions`,
      apiKey: "ollama",
      inputCostUsdPer1M: 0.0,
      outputCostUsdPer1M: 0.0,
      expectedLatencyMs: 800,
      qualityRank: 75,
      supportsTools: true,
    });
  }

  return list;
}

/**
 * Returns unique logical provider names accepted by X-Tomato-Chaos and /api/eval/providers.
 * Note: "groq" and "groq-fast" both map to provider "groq" or their exact listed name.
 * Here we normalize to unique provider names, or keep exact names so chaos header matches 1:1.
 */
export function getActiveProviderNames(): string[] {
  const configured = getConfiguredProviders();
  if (configured.length === 0) {
    // Fallback list when keys aren't set yet (e.g. build time)
    return ["groq", "gemini"];
  }
  return Array.from(new Set(configured.map((p) => p.provider)));
}

export function computeCostInr(
  providerCfg: ProviderModelConfig,
  usage?: TokenUsage
): number {
  if (!usage) return 0;
  const inputUsd =
    (usage.prompt_tokens / 1_000_000) * providerCfg.inputCostUsdPer1M;
  const outputUsd =
    (usage.completion_tokens / 1_000_000) * providerCfg.outputCostUsdPer1M;
  return Number(((inputUsd + outputUsd) * config.usdToInrRate).toFixed(6));
}

export class ProviderError extends Error {
  status: number;
  retryable: boolean;

  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

export async function invokeProvider(
  providerCfg: ProviderModelConfig,
  req: ChatCompletionRequest,
  timeoutMs = 25000
): Promise<{
  response?: ChatCompletionResponse;
  streamResponse?: Response;
}> {
  const payload: Record<string, unknown> = {
    model: providerCfg.model,
    messages: req.messages,
    stream: Boolean(req.stream),
  };

  if (req.temperature !== undefined) payload.temperature = req.temperature;
  if (req.max_tokens !== undefined) payload.max_tokens = req.max_tokens;
  if (req.tools && req.tools.length > 0) payload.tools = req.tools;
  if (req.tool_choice !== undefined) payload.tool_choice = req.tool_choice;
  if (req.response_format !== undefined) {
    payload.response_format = req.response_format;
  }
  if (req.stream) {
    payload.stream_options = { include_usage: true };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${providerCfg.apiKey}`,
  };

  let res: Response;
  try {
    res = await fetch(providerCfg.baseUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Provider network/timeout error";
    throw new ProviderError(msg, 504, true);
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    const retryable = res.status === 429 || res.status >= 500;
    throw new ProviderError(
      `Provider ${providerCfg.provider} returned ${res.status}: ${errText.slice(0, 300)}`,
      res.status,
      retryable
    );
  }

  if (req.stream) {
    return { streamResponse: res };
  }

  const data = (await res.json()) as ChatCompletionResponse;
  return { response: data };
}
