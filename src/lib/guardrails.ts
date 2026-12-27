import Ajv from "ajv";
import addFormats from "ajv-formats";
import { ChatMessage } from "@/lib/types";

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);

const DEVANAGARI_DIGITS: Record<string, string> = {
  "०": "0",
  "१": "1",
  "२": "2",
  "३": "3",
  "४": "4",
  "५": "5",
  "६": "6",
  "७": "7",
  "८": "8",
  "९": "9",
};

function normalizeDevanagariDigits(text: string): string {
  return text.replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS[d] ?? d);
}

export interface RedactionResult {
  text: string;
  count: number;
  types: string[];
}

export function redactPiiText(input: string): RedactionResult {
  if (!input) return { text: input, count: 0, types: [] };

  let text = input;
  let count = 0;
  const types = new Set<string>();

  // Normalize Devanagari digits for Hindi PII detection (Bonus 3)
  const hasDevanagariDigits = /[०-९]/.test(text);
  const working = hasDevanagariDigits ? normalizeDevanagariDigits(text) : text;

  // 1. Email addresses
  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
  text = text.replace(emailRegex, () => {
    count++;
    types.add("EMAIL");
    return "[REDACTED_EMAIL]";
  });

  // 2. PAN identifiers (5 uppercase letters + 4 digits + 1 uppercase letter)
  const panRegex = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g;
  text = text.replace(panRegex, () => {
    count++;
    types.add("PAN");
    return "[REDACTED_PAN]";
  });

  // 3. Aadhaar numbers (12 digits, optionally grouped in 4s with space or hyphen)
  const aadhaarRegex = /\b[2-9][0-9]{3}[\s-]?[0-9]{4}[\s-]?[0-9]{4}\b/g;
  text = text.replace(aadhaarRegex, () => {
    count++;
    types.add("AADHAAR");
    return "[REDACTED_AADHAAR]";
  });

  // 4. Phone numbers (Indian +91 / 10-digit mobile / international)
  const phoneRegex =
    /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3,5}\)?[\s-]?)?\b[6-9]\d{9}\b|\+\d{1,3}[\s-]?\d{4,5}[\s-]?\d{4,6}/g;
  text = text.replace(phoneRegex, () => {
    count++;
    types.add("PHONE");
    return "[REDACTED_PHONE]";
  });

  // 5. Bonus: Hindi PII context (Devanagari digits or Hindi labels like आधार/पैन/फ़ोन/मोबाइल)
  if (hasDevanagariDigits) {
    const hindiAadhaar = /[2-9०-९]{4}[\s-]?[०-९]{4}[\s-]?[०-९]{4}/g;
    text = text.replace(hindiAadhaar, () => {
      count++;
      types.add("HINDI_AADHAAR");
      return "[REDACTED_AADHAAR]";
    });
    const hindiPhone = /[6-9६-९][०-९]{9}/g;
    text = text.replace(hindiPhone, () => {
      count++;
      types.add("HINDI_PHONE");
      return "[REDACTED_PHONE]";
    });
    void working;
  }

  return { text, count, types: Array.from(types) };
}

export function redactMessages(messages: ChatMessage[]): {
  messages: ChatMessage[];
  redactedCount: number;
  types: string[];
} {
  let totalCount = 0;
  const allTypes = new Set<string>();

  const sanitized = messages.map((msg) => {
    if (typeof msg.content !== "string") return msg;
    const res = redactPiiText(msg.content);
    totalCount += res.count;
    for (const t of res.types) allTypes.add(t);
    return { ...msg, content: res.text };
  });

  return {
    messages: sanitized,
    redactedCount: totalCount,
    types: Array.from(allTypes),
  };
}

export function checkBlockedTopics(
  messages: ChatMessage[],
  blockedTopics: string[]
): { blocked: boolean; topic?: string } {
  if (!blockedTopics || blockedTopics.length === 0) {
    return { blocked: false };
  }
  const combined = messages
    .map((m) => (typeof m.content === "string" ? m.content : ""))
    .join(" ")
    .toLowerCase();

  for (const rawTopic of blockedTopics) {
    const topic = rawTopic.trim().toLowerCase();
    if (!topic) continue;
    const normalizedTopic = topic.replace(/[_-]+/g, " ");
    if (combined.includes(topic) || combined.includes(normalizedTopic)) {
      return { blocked: true, topic: rawTopic };
    }
  }
  return { blocked: false };
}

export function validateJsonSchemaOutput(
  content: string | null,
  schema: Record<string, unknown>
): { valid: boolean; errors?: string } {
  if (!content) {
    return { valid: false, errors: "Empty response content; expected JSON." };
  }

  let parsed: unknown;
  try {
    // Strip markdown fences if model wrapped JSON in ```json ... ```
    const cleaned = content
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    parsed = JSON.parse(cleaned);
  } catch (err) {
    return {
      valid: false,
      errors: `Invalid JSON syntax: ${err instanceof Error ? err.message : "parse error"}`,
    };
  }

  const validate = ajv.compile(schema);
  const ok = validate(parsed);
  if (!ok) {
    return {
      valid: false,
      errors: ajv.errorsText(validate.errors),
    };
  }
  return { valid: true };
}
