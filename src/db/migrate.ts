import { getPool } from "./pool.ts";

const MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS teams (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  routing_policy TEXT NOT NULL DEFAULT 'cheapest',
  rpm_limit INT NOT NULL DEFAULT 60,
  token_budget BIGINT NOT NULL DEFAULT 1000000,
  tokens_used BIGINT NOT NULL DEFAULT 0,
  budget_inr NUMERIC(12, 4) NOT NULL DEFAULT 500.0,
  spend_inr NUMERIC(12, 6) NOT NULL DEFAULT 0.0,
  blocked_topics JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_keys (
  id UUID PRIMARY KEY,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  key_hash TEXT UNIQUE NOT NULL,
  key_prefix TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT 'default',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);

CREATE TABLE IF NOT EXISTS prompts (
  id UUID PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  active_version_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS prompt_versions (
  id UUID PRIMARY KEY,
  prompt_id UUID NOT NULL REFERENCES prompts(id) ON DELETE CASCADE,
  version INT NOT NULL,
  template TEXT NOT NULL,
  variables JSONB NOT NULL DEFAULT '[]'::jsonb,
  system_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(prompt_id, version)
);

CREATE TABLE IF NOT EXISTS eval_datasets (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS eval_runs (
  id UUID PRIMARY KEY,
  dataset_id UUID NOT NULL REFERENCES eval_datasets(id) ON DELETE CASCADE,
  prompt_a_version_id UUID,
  prompt_b_version_id UUID,
  models JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending',
  results JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS semantic_cache (
  id UUID PRIMARY KEY,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  cache_key_hash TEXT NOT NULL,
  prompt_text TEXT NOT NULL,
  embedding_json JSONB NOT NULL,
  model TEXT NOT NULL,
  routing_policy TEXT NOT NULL,
  prompt_version TEXT NOT NULL DEFAULT 'none',
  response_format TEXT NOT NULL DEFAULT 'text',
  response_payload JSONB NOT NULL,
  hits INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_semantic_cache_team ON semantic_cache(team_id, expires_at);

CREATE TABLE IF NOT EXISTS traces (
  id UUID PRIMARY KEY,
  request_id TEXT NOT NULL,
  team_id UUID REFERENCES teams(id) ON DELETE SET NULL,
  team_name TEXT,
  route TEXT NOT NULL,
  requested_model TEXT,
  selected_provider TEXT,
  selected_model TEXT,
  prompt_version TEXT,
  prompt_tokens INT NOT NULL DEFAULT 0,
  completion_tokens INT NOT NULL DEFAULT 0,
  total_tokens INT NOT NULL DEFAULT 0,
  cost_inr NUMERIC(12, 6) NOT NULL DEFAULT 0,
  latency_ms INT NOT NULL DEFAULT 0,
  gateway_overhead_ms INT NOT NULL DEFAULT 0,
  cache_hit BOOLEAN NOT NULL DEFAULT FALSE,
  fallback_occurred BOOLEAN NOT NULL DEFAULT FALSE,
  status_code INT NOT NULL DEFAULT 200,
  error_message TEXT,
  pii_redacted_count INT NOT NULL DEFAULT 0,
  schema_repaired BOOLEAN NOT NULL DEFAULT FALSE,
  request_preview TEXT,
  response_preview TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_traces_created_at ON traces(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_traces_team_id ON traces(team_id);

CREATE TABLE IF NOT EXISTS orders (
  order_id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  item_summary TEXT NOT NULL,
  amount_inr NUMERIC(10, 2) NOT NULL,
  status TEXT NOT NULL,
  issue_reported TEXT,
  refund_eligible BOOLEAN NOT NULL DEFAULT TRUE,
  refund_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

export async function runMigrations(): Promise<void> {
  const pool = getPool();
  if (!pool) {
    throw new Error("DATABASE_URL is not set");
  }
  // Try enabling pgvector if available; do not fail if extension isn't installed
  try {
    await pool.query("CREATE EXTENSION IF NOT EXISTS vector;");
  } catch {
    // Fallback to JSONB embeddings is already built into semantic_cache
  }
  await pool.query(MIGRATION_SQL);
}

if (
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].endsWith("migrate.ts")
) {
  runMigrations()
    .then(() => {
      console.log("Migrations completed successfully.");
      process.exit(0);
    })
    .catch((err) => {
      console.error("Migration failed:", err);
      process.exit(1);
    });
}
