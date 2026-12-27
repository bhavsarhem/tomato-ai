/**
 * G2 Load Test: 50 concurrent SSE streams against POST /v1/chat/completions
 * Usage: BASE_URL=http://localhost:3000 API_KEY=tm_demo_core_platform_key_2026 npm run load-test
 */

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const API_KEY = process.env.API_KEY || "tm_demo_core_platform_key_2026";
const CONCURRENCY = 50;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.floor((p / 100) * sorted.length)
  );
  return sorted[idx];
}

async function runSingleStream(idx: number) {
  const start = performance.now();
  const res = await fetch(`${BASE_URL}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify({
      model: "auto",
      stream: true,
      max_tokens: 40,
      messages: [
        {
          role: "user",
          content: `Load test request #${idx}: reply with 'OK ${idx}'.`,
        },
      ],
    }),
  });

  const ttfbMs = performance.now() - start;
  if (res.body) {
    const reader = res.body.getReader();
    while (true) {
      const { done } = await reader.read();
      if (done) break;
    }
  }
  const totalMs = performance.now() - start;
  return { status: res.status, ttfbMs, totalMs };
}

async function main() {
  console.log(
    `Running ${CONCURRENCY} concurrent streams against ${BASE_URL}/v1/chat/completions...`
  );
  const results = await Promise.all(
    Array.from({ length: CONCURRENCY }, (_, i) => runSingleStream(i + 1))
  );

  const successes = results.filter((r) => r.status === 200);
  const ttfbs = results.map((r) => r.ttfbMs).sort((a, b) => a - b);
  const totals = results.map((r) => r.totalMs).sort((a, b) => a - b);

  console.log({
    concurrency: CONCURRENCY,
    succeeded: successes.length,
    failed: results.length - successes.length,
    ttfb_p50_ms: Math.round(percentile(ttfbs, 50)),
    ttfb_p95_ms: Math.round(percentile(ttfbs, 95)),
    e2e_p50_ms: Math.round(percentile(totals, 50)),
    e2e_p95_ms: Math.round(percentile(totals, 95)),
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
