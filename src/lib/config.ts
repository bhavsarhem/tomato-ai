export const config = {
  databaseUrl: process.env.DATABASE_URL || "",
  redisUrl: process.env.REDIS_URL || "",
  enableEvalHooks:
    process.env.TOMATO_ENABLE_EVAL_HOOKS === "true" ||
    process.env.TOMATO_ENABLE_EVAL_HOOKS === "1",
  adminToken: process.env.TOMATO_ADMIN_TOKEN || "",

  providers: {
    groqApiKey: process.env.GROQ_API_KEY || "",
    geminiApiKey: process.env.GEMINI_API_KEY || "",
    openrouterApiKey: process.env.OPENROUTER_API_KEY || "",
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || "",
    ollamaModel: process.env.OLLAMA_MODEL || "llama3.2",
  },

  cache: {
    similarityThreshold: parseFloat(
      process.env.SEMANTIC_CACHE_THRESHOLD || "0.92"
    ),
    ttlSeconds: parseInt(
      process.env.SEMANTIC_CACHE_TTL_SECONDS || "3600",
      10
    ),
  },

  circuitBreaker: {
    failureThreshold: parseInt(
      process.env.CIRCUIT_BREAKER_FAILURE_THRESHOLD || "3",
      10
    ),
    windowSeconds: parseInt(
      process.env.CIRCUIT_BREAKER_WINDOW_SECONDS || "60",
      10
    ),
    cooldownSeconds: parseInt(
      process.env.CIRCUIT_BREAKER_COOLDOWN_SECONDS || "30",
      10
    ),
  },

  usdToInrRate: parseFloat(process.env.USD_TO_INR_RATE || "85.0"),
};
