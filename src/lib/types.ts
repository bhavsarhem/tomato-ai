export type RoutingPolicy = "cheapest" | "fastest" | "best_quality";

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  name?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

export interface ResponseFormat {
  type: "text" | "json_object" | "json_schema";
  json_schema?: {
    name?: string;
    strict?: boolean;
    schema: Record<string, unknown>;
  };
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
  stream?: boolean;
  tools?: ToolDefinition[];
  tool_choice?: string | Record<string, unknown>;
  response_format?: ResponseFormat;
  // Optional Tomato extension fields
  prompt_version?: string;
}

export interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface ChatCompletionResponse {
  id: string;
  object: "chat.completion";
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: ChatMessage;
    finish_reason: string | null;
  }>;
  usage?: TokenUsage;
}

export interface TeamContext {
  id: string;
  name: string;
  routing_policy: RoutingPolicy;
  rpm_limit: number;
  token_budget: number;
  tokens_used: number;
  budget_inr: number;
  spend_inr: number;
  blocked_topics: string[];
  key_id: string;
  key_prefix: string;
}

export interface ProviderModelConfig {
  provider: string;
  model: string;
  baseUrl: string;
  apiKey: string;
  inputCostUsdPer1M: number;
  outputCostUsdPer1M: number;
  expectedLatencyMs: number;
  qualityRank: number; // higher = better quality
  supportsTools: boolean;
}

export interface TraceEvent {
  id: string;
  request_id: string;
  team_id: string | null;
  team_name: string | null;
  route: string;
  requested_model: string;
  selected_provider: string | null;
  selected_model: string | null;
  prompt_version: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_inr: number;
  latency_ms: number;
  gateway_overhead_ms: number;
  cache_hit: boolean;
  fallback_occurred: boolean;
  status_code: number;
  error_message: string | null;
  pii_redacted_count: number;
  schema_repaired: boolean;
  request_preview: string;
  response_preview: string;
  metadata: Record<string, unknown>;
}
