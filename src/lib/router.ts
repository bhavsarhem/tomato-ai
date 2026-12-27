import {
  canCallProvider,
  recordProviderFailure,
  recordProviderSuccess,
} from "@/lib/circuit-breaker";
import {
  getConfiguredProviders,
  invokeProvider,
  ProviderError,
} from "@/lib/providers";
import {
  ChatCompletionRequest,
  ChatCompletionResponse,
  ProviderModelConfig,
  RoutingPolicy,
} from "@/lib/types";

export function rankProviders(
  providers: ProviderModelConfig[],
  policy: RoutingPolicy,
  requestedModel: string
): ProviderModelConfig[] {
  const list = [...providers];

  // If caller explicitly requested a known model (not "auto"), prioritize it first
  const normalized = requestedModel.trim().toLowerCase();
  const isAuto =
    normalized === "auto" ||
    normalized === "" ||
    !list.some((p) => p.model.toLowerCase() === normalized);

  list.sort((a, b) => {
    if (!isAuto) {
      const aMatch = a.model.toLowerCase() === normalized ? 1 : 0;
      const bMatch = b.model.toLowerCase() === normalized ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }

    if (policy === "cheapest") {
      const aCost = a.inputCostUsdPer1M + a.outputCostUsdPer1M;
      const bCost = b.inputCostUsdPer1M + b.outputCostUsdPer1M;
      return aCost - bCost;
    }
    if (policy === "fastest") {
      return a.expectedLatencyMs - b.expectedLatencyMs;
    }
    // best_quality
    return b.qualityRank - a.qualityRank;
  });

  return list;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RoutedCallResult {
  providerCfg: ProviderModelConfig;
  response?: ChatCompletionResponse;
  streamResponse?: Response;
  fallbackOccurred: boolean;
  attempts: Array<{ provider: string; error?: string }>;
}

export async function routeAndExecute(
  req: ChatCompletionRequest,
  policy: RoutingPolicy,
  chaosFailProvider?: string | null
): Promise<RoutedCallResult> {
  const allProviders = getConfiguredProviders();
  if (allProviders.length === 0) {
    throw new ProviderError(
      "No LLM providers configured. Set GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY, or OLLAMA_BASE_URL.",
      503,
      false
    );
  }

  const ordered = rankProviders(allProviders, policy, req.model);
  const attempts: Array<{ provider: string; error?: string }> = [];
  let fallbackOccurred = false;
  let lastError: Error | null = null;

  for (let i = 0; i < ordered.length; i++) {
    const candidate = ordered[i];
    if (i > 0) fallbackOccurred = true;

    // 1. Chaos Testing Header Check (per-request simulated failure)
    if (
      chaosFailProvider &&
      candidate.provider.toLowerCase() === chaosFailProvider.toLowerCase()
    ) {
      const chaosErr = `Simulated chaos failure for provider '${candidate.provider}' via X-Tomato-Chaos`;
      attempts.push({ provider: candidate.provider, error: chaosErr });
      lastError = new ProviderError(chaosErr, 503, true);
      continue;
    }

    // 2. Circuit Breaker Check
    const cb = await canCallProvider(candidate.provider);
    if (!cb.allowed) {
      attempts.push({
        provider: candidate.provider,
        error: `Circuit breaker OPEN for '${candidate.provider}'`,
      });
      continue;
    }

    // 3. Retry with exponential backoff (1 retry on transient 429/5xx)
    const maxRetries = 1;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const result = await invokeProvider(candidate, req);
        await recordProviderSuccess(candidate.provider);
        attempts.push({ provider: candidate.provider });
        return {
          providerCfg: candidate,
          response: result.response,
          streamResponse: result.streamResponse,
          fallbackOccurred,
          attempts,
        };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        const retryable = err instanceof ProviderError ? err.retryable : true;
        if (attempt < maxRetries && retryable) {
          await sleep(150 * Math.pow(2, attempt));
          continue;
        }
        await recordProviderFailure(candidate.provider);
        attempts.push({
          provider: candidate.provider,
          error: lastError.message,
        });
        break;
      }
    }
  }

  throw (
    lastError ||
    new ProviderError(
      "All configured LLM providers failed or have open circuit breakers.",
      502,
      false
    )
  );
}
