import { describe, expect, it } from "vitest";
import {
  canCallProvider,
  recordProviderFailure,
  recordProviderSuccess,
} from "@/lib/circuit-breaker";
import {
  checkBlockedTopics,
  redactPiiText,
  validateJsonSchemaOutput,
} from "@/lib/guardrails";
import { rankProviders } from "@/lib/router";
import {
  cosineSimilarity,
  shouldBypassCache,
  trigramEmbedding,
} from "@/lib/semantic-cache";
import { ProviderModelConfig } from "@/lib/types";

describe("M5: Guardrails — PII Redaction", () => {
  it("redacts phone numbers, emails, Aadhaar, and PAN", () => {
    const input =
      "Contact Rahul at +91-9876543210 or rahul.k@example.com. Aadhaar: 2345 6789 0123, PAN: ABCDE1234F.";
    const res = redactPiiText(input);
    expect(res.text).not.toContain("9876543210");
    expect(res.text).not.toContain("rahul.k@example.com");
    expect(res.text).not.toContain("2345 6789 0123");
    expect(res.text).not.toContain("ABCDE1234F");
    expect(res.count).toBeGreaterThanOrEqual(4);
    expect(res.types).toEqual(
      expect.arrayContaining(["PHONE", "EMAIL", "AADHAAR", "PAN"])
    );
  });

  it("redacts Hindi Devanagari phone and Aadhaar numbers (Bonus 3)", () => {
    const input = "मेरा आधार नंबर २३४५ ६७८९ ०१२३ और फ़ोन ९८७६५४३२१० है।";
    const res = redactPiiText(input);
    expect(res.text).toContain("[REDACTED_AADHAAR]");
    expect(res.text).toContain("[REDACTED_PHONE]");
  });
});

describe("M5: Guardrails — Blocked Topics & JSON Schema", () => {
  it("blocks requests matching team blocked_topics", () => {
    const res = checkBlockedTopics(
      [{ role: "user", content: "Tell me about competitor pricing tiers" }],
      ["competitor_pricing", "politics"]
    );
    expect(res.blocked).toBe(true);
    expect(res.topic).toBe("competitor_pricing");
  });

  it("validates JSON Schema output and catches invalid structures", () => {
    const schema = {
      type: "object",
      properties: {
        eligible: { type: "boolean" },
        amount: { type: "number" },
      },
      required: ["eligible", "amount"],
    };

    expect(
      validateJsonSchemaOutput('{"eligible": true, "amount": 250}', schema).valid
    ).toBe(true);
    expect(
      validateJsonSchemaOutput('{"eligible": "yes"}', schema).valid
    ).toBe(false);
  });
});

describe("M2: Routing Policies & Circuit Breaker", () => {
  const sampleProviders: ProviderModelConfig[] = [
    {
      provider: "gemini",
      model: "gemini-2.5-flash",
      baseUrl: "",
      apiKey: "k",
      inputCostUsdPer1M: 0.15,
      outputCostUsdPer1M: 0.6,
      expectedLatencyMs: 420,
      qualityRank: 92,
      supportsTools: true,
    },
    {
      provider: "groq-fast",
      model: "llama-3.1-8b-instant",
      baseUrl: "",
      apiKey: "k",
      inputCostUsdPer1M: 0.05,
      outputCostUsdPer1M: 0.08,
      expectedLatencyMs: 160,
      qualityRank: 70,
      supportsTools: true,
    },
  ];

  it("ranks cheapest, fastest, and best_quality correctly for model=auto", () => {
    expect(rankProviders(sampleProviders, "cheapest", "auto")[0].provider).toBe(
      "groq-fast"
    );
    expect(rankProviders(sampleProviders, "fastest", "auto")[0].provider).toBe(
      "groq-fast"
    );
    expect(
      rankProviders(sampleProviders, "best_quality", "auto")[0].provider
    ).toBe("gemini");
  });

  it("routes unknown model names using team policy instead of rejecting", () => {
    const ranked = rankProviders(
      sampleProviders,
      "best_quality",
      "unknown-model-xyz"
    );
    expect(ranked[0].provider).toBe("gemini");
  });

  it("opens circuit breaker after threshold failures and closes on success", async () => {
    const prov = `test-prov-${Date.now()}`;
    expect((await canCallProvider(prov)).allowed).toBe(true);
    await recordProviderFailure(prov);
    await recordProviderFailure(prov);
    const stateAfter3 = await recordProviderFailure(prov);
    expect(stateAfter3).toBe("OPEN");
    expect((await canCallProvider(prov)).allowed).toBe(false);
    await recordProviderSuccess(prov);
    expect((await canCallProvider(prov)).allowed).toBe(true);
  });
});

describe("M4: Semantic Cache Similarity & Bypass Rules", () => {
  it("computes high similarity for semantically close prompts", () => {
    const a = trigramEmbedding("How do I get a refund for a cold biryani?");
    const b = trigramEmbedding("How can I get a refund for cold biryani?");
    const c = trigramEmbedding("Explain quantum chromodynamics equations.");
    expect(cosineSimilarity(a, b)).toBeGreaterThan(0.75);
    expect(cosineSimilarity(a, c)).toBeLessThan(0.4);
  });

  it("bypasses cache when tools or high temperature are present", () => {
    expect(
      shouldBypassCache(
        {
          model: "auto",
          messages: [{ role: "user", content: "hi" }],
          tools: [{ type: "function", function: { name: "lookup_order" } }],
        },
        null
      ).bypass
    ).toBe(true);

    expect(
      shouldBypassCache(
        {
          model: "auto",
          messages: [{ role: "user", content: "hi" }],
          temperature: 0.9,
        },
        null
      ).bypass
    ).toBe(true);
  });
});
