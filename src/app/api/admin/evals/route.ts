import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/db/pool";
import {
  computeCostInr,
  getConfiguredProviders,
  invokeProvider,
} from "@/lib/providers";

interface DatasetItem {
  id: string;
  input: string;
  expected_keywords?: string[];
  variables?: Record<string, string>;
}

function interpolateTemplate(
  template: string,
  vars?: Record<string, string>
): string {
  if (!vars) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? `{{${k}}}`);
}

function scoreOutput(output: string, expectedKeywords?: string[]): number {
  if (!expectedKeywords || expectedKeywords.length === 0) {
    return output.trim().length > 10 ? 1 : 0;
  }
  const lower = output.toLowerCase();
  const matched = expectedKeywords.filter((kw) =>
    lower.includes(kw.toLowerCase())
  ).length;
  return matched / expectedKeywords.length;
}

export async function GET() {
  try {
    const [datasetsRes, runsRes] = await Promise.all([
      query(`SELECT * FROM eval_datasets ORDER BY created_at DESC;`),
      query(
        `SELECT r.*, d.name AS dataset_name
         FROM eval_runs r
         JOIN eval_datasets d ON d.id = r.dataset_id
         ORDER BY r.created_at DESC
         LIMIT 20;`
      ),
    ]);
    return NextResponse.json({
      datasets: datasetsRes.rows,
      runs: runsRes.rows,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load evals" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      dataset_id: string;
      prompt_a_version_id: string;
      prompt_b_version_id: string;
    };

    if (
      !body.dataset_id ||
      !body.prompt_a_version_id ||
      !body.prompt_b_version_id
    ) {
      return NextResponse.json(
        {
          error:
            "dataset_id, prompt_a_version_id, and prompt_b_version_id are required",
        },
        { status: 400 }
      );
    }

    const [dsRes, verRes] = await Promise.all([
      query<{ items: DatasetItem[] }>(
        `SELECT items FROM eval_datasets WHERE id = $1;`,
        [body.dataset_id]
      ),
      query<{ id: string; version: number; template: string }>(
        `SELECT id, version, template FROM prompt_versions WHERE id = ANY($1::uuid[]);`,
        [[body.prompt_a_version_id, body.prompt_b_version_id]]
      ),
    ]);

    if (dsRes.rows.length === 0) {
      return NextResponse.json({ error: "Dataset not found" }, { status: 404 });
    }

    const versions = verRes.rows;
    const providers = getConfiguredProviders();
    // Deduplicate by provider so we compare across at least 2 distinct models
    const selectedModels = providers.slice(0, 2);
    if (selectedModels.length === 0) {
      return NextResponse.json(
        { error: "No LLM providers configured for evaluation run." },
        { status: 503 }
      );
    }

    const runId = crypto.randomUUID();
    const items = dsRes.rows[0].items || [];
    const results: Array<Record<string, unknown>> = [];

    for (const ver of versions) {
      for (const prov of selectedModels) {
        for (const item of items) {
          const systemPrompt = interpolateTemplate(ver.template, item.variables);
          const start = Date.now();
          let output = "";
          let accuracy = 0;
          let costInr = 0;
          let error: string | null = null;

          try {
            const res = await invokeProvider(prov, {
              model: prov.model,
              temperature: 0.1,
              messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: item.input },
              ],
            });
            output = res.response?.choices?.[0]?.message?.content || "";
            accuracy = scoreOutput(output, item.expected_keywords);
            costInr = computeCostInr(prov, res.response?.usage);
          } catch (err) {
            error = err instanceof Error ? err.message : "Eval call failed";
          }

          results.push({
            version_id: ver.id,
            version: ver.version,
            provider: prov.provider,
            model: prov.model,
            case_id: item.id,
            accuracy: Number(accuracy.toFixed(2)),
            latency_ms: Date.now() - start,
            cost_inr: costInr,
            output_preview: output.slice(0, 200),
            error,
          });
        }
      }
    }

    // Aggregate summary per (version, model)
    const summaryMap = new Map<
      string,
      {
        version_id: string;
        version: number;
        provider: string;
        model: string;
        avg_accuracy: number;
        avg_latency_ms: number;
        total_cost_inr: number;
        count: number;
      }
    >();

    for (const r of results) {
      const key = `${r.version_id}:${r.model}`;
      const cur = summaryMap.get(key) || {
        version_id: String(r.version_id),
        version: Number(r.version),
        provider: String(r.provider),
        model: String(r.model),
        avg_accuracy: 0,
        avg_latency_ms: 0,
        total_cost_inr: 0,
        count: 0,
      };
      cur.avg_accuracy += Number(r.accuracy);
      cur.avg_latency_ms += Number(r.latency_ms);
      cur.total_cost_inr += Number(r.cost_inr);
      cur.count += 1;
      summaryMap.set(key, cur);
    }

    const summary = Array.from(summaryMap.values()).map((s) => ({
      ...s,
      avg_accuracy: Number((s.avg_accuracy / s.count).toFixed(2)),
      avg_latency_ms: Math.round(s.avg_latency_ms / s.count),
      total_cost_inr: Number(s.total_cost_inr.toFixed(6)),
    }));

    await query(
      `INSERT INTO eval_runs (id, dataset_id, prompt_a_version_id, prompt_b_version_id, models, status, results, summary, completed_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, 'completed', $6::jsonb, $7::jsonb, NOW());`,
      [
        runId,
        body.dataset_id,
        body.prompt_a_version_id,
        body.prompt_b_version_id,
        JSON.stringify(selectedModels.map((m) => `${m.provider}:${m.model}`)),
        JSON.stringify(results),
        JSON.stringify(summary),
      ]
    );

    return NextResponse.json({ run_id: runId, summary, results }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Eval run failed" },
      { status: 500 }
    );
  }
}
