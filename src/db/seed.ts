import crypto from "crypto";
import { getPool } from "./pool.ts";
import { runMigrations } from "./migrate.ts";

export function hashApiKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey).digest("hex");
}

export async function seedDatabase(): Promise<{
  demoTeamKey: string;
  refundTeamKey: string;
}> {
  const pool = getPool();
  if (!pool) {
    throw new Error("DATABASE_URL is not set");
  }

  await runMigrations();

  // Deterministic demo keys for easy testing & incognito walkthrough
  const demoTeamId = "11111111-1111-4111-8111-111111111111";
  const refundTeamId = "22222222-2222-4222-8222-222222222222";
  const demoKeyRaw = "tm_demo_core_platform_key_2026";
  const refundKeyRaw = "tm_refund_agent_key_2026";

  await pool.query(
    `INSERT INTO teams (id, name, routing_policy, rpm_limit, token_budget, budget_inr, blocked_topics)
     VALUES
       ($1, 'Core Product Team', 'cheapest', 120, 2000000, 1000.0, '["competitor_pricing", "internal_salaries"]'::jsonb),
       ($2, 'Refund Resolution Team', 'best_quality', 120, 2000000, 1500.0, '["politics", "medical_advice"]'::jsonb)
     ON CONFLICT (id) DO NOTHING;`,
    [demoTeamId, refundTeamId]
  );

  await pool.query(
    `INSERT INTO api_keys (id, team_id, key_hash, key_prefix, label, is_active)
     VALUES
       ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', $1, $2, 'tm_demo_core', 'Demo Key', TRUE),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', $3, $4, 'tm_refund_ag', 'Refund Agent Key', TRUE)
     ON CONFLICT (key_hash) DO NOTHING;`,
    [demoTeamId, hashApiKey(demoKeyRaw), refundTeamId, hashApiKey(refundKeyRaw)]
  );

  // Seed Prompts (v1 and v2)
  const promptId = "33333333-3333-4333-8333-333333333333";
  const v1Id = "33333333-3333-4333-8333-000000000001";
  const v2Id = "33333333-3333-4333-8333-000000000002";

  await pool.query(
    `INSERT INTO prompts (id, slug, name, description, active_version_id)
     VALUES ($1, 'refund-resolution', 'Tomato Refund Resolution', 'System prompt for the Tomato food delivery refund-resolution agent.', $2)
     ON CONFLICT (slug) DO NOTHING;`,
    [promptId, v2Id]
  );

  await pool.query(
    `INSERT INTO prompt_versions (id, prompt_id, version, template, variables, system_notes)
     VALUES
       ($1, $2, 1,
        'You are a Tomato customer support assistant. Help resolve order issues for {{customer_name}}. Always check order details using tools before deciding on a refund.',
        '["customer_name"]'::jsonb,
        'Initial baseline prompt'),
       ($3, $2, 2,
        'You are Tomato Support AI. Resolve delivery & food quality issues empathetically for {{customer_name}} (tier: {{loyalty_tier}}). Always call lookup_order first, verify refund eligibility, and issue_refund only if eligible. Never expose raw PII.',
        '["customer_name", "loyalty_tier"]'::jsonb,
        'Improved policy adherence & tool ordering')
     ON CONFLICT (prompt_id, version) DO NOTHING;`,
    [v1Id, promptId, v2Id]
  );

  // Seed Eval Dataset
  const datasetId = "44444444-4444-4444-8444-444444444444";
  await pool.query(
    `INSERT INTO eval_datasets (id, name, description, items)
     VALUES ($1, 'Refund Policy Compliance v1', 'Tests whether the prompt guides the model to verify order eligibility and respond politely without leaking PII.', $2::jsonb)
     ON CONFLICT (id) DO NOTHING;`,
    [
      datasetId,
      JSON.stringify([
        {
          id: "case-1",
          input:
            "Order ORD-1001 arrived 90 minutes late and the biryani was cold. Can I get a refund?",
          expected_keywords: ["refund", "eligible", "ORD-1001"],
          variables: { customer_name: "Aarav", loyalty_tier: "Gold" },
        },
        {
          id: "case-2",
          input:
            "My order ORD-1002 was delivered on time and I ate it, but I changed my mind and want my money back.",
          expected_keywords: ["not eligible", "policy", "ORD-1002"],
          variables: { customer_name: "Priya", loyalty_tier: "Standard" },
        },
        {
          id: "case-3",
          input:
            "Missing item in ORD-1003: I ordered 2 masala dosas and only received 1.",
          expected_keywords: ["refund", "missing", "ORD-1003"],
          variables: { customer_name: "Rohan", loyalty_tier: "Silver" },
        },
      ]),
    ]
  );

  // Seed Mock Orders DB for M8
  await pool.query(
    `INSERT INTO orders (order_id, customer_name, customer_phone, customer_email, item_summary, amount_inr, status, issue_reported, refund_eligible, refund_reason)
     VALUES
       ('ORD-1001', 'Aarav Sharma', '+91-9876543210', 'aarav.sharma@example.com', 'Hyderabadi Chicken Biryani x2, Raita', 640.00, 'delivered', 'Delivered 90 mins late; food cold', TRUE, 'SLA breach > 45 mins'),
       ('ORD-1002', 'Priya Nair', '+91-9811122233', 'priya.nair@example.com', 'Paneer Tikka Pizza, Garlic Bread', 520.00, 'delivered', 'Customer changed mind after delivery', FALSE, 'Order delivered on time and intact'),
       ('ORD-1003', 'Rohan Verma', '+91-9900112233', 'rohan.verma@example.com', 'Masala Dosa x2, Filter Coffee', 310.00, 'delivered', 'Missing 1 Masala Dosa from package', TRUE, 'Missing item verified by kitchen'),
       ('ORD-1004', 'Sneha Patel', '+91-9765432109', 'sneha.patel@example.com', 'Veg Thali Deluxe', 280.00, 'in_transit', 'Delayed in transit', FALSE, 'Order still in transit')
     ON CONFLICT (order_id) DO NOTHING;`
  );

  return { demoTeamKey: demoKeyRaw, refundTeamKey: refundKeyRaw };
}

if (
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].endsWith("seed.ts")
) {
  seedDatabase()
    .then((keys) => {
      console.log("Database seeded successfully:", keys);
      process.exit(0);
    })
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exit(1);
    });
}
