import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/db/pool";

export async function GET() {
  try {
    const promptsRes = await query(
      `SELECT p.*,
              COALESCE(
                json_agg(
                  json_build_object(
                    'id', v.id,
                    'version', v.version,
                    'template', v.template,
                    'variables', v.variables,
                    'system_notes', v.system_notes,
                    'created_at', v.created_at
                  )
                  ORDER BY v.version DESC
                ) FILTER (WHERE v.id IS NOT NULL),
                '[]'::json
              ) AS versions
       FROM prompts p
       LEFT JOIN prompt_versions v ON v.prompt_id = p.id
       GROUP BY p.id
       ORDER BY p.created_at ASC;`
    );
    return NextResponse.json({ prompts: promptsRes.rows });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load prompts" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      prompt_id?: string;
      slug?: string;
      name?: string;
      description?: string;
      template: string;
      variables?: string[];
      system_notes?: string;
    };

    if (!body.template?.trim()) {
      return NextResponse.json({ error: "template is required" }, { status: 400 });
    }

    let promptId = body.prompt_id;
    let nextVersion = 1;

    if (!promptId) {
      if (!body.slug || !body.name) {
        return NextResponse.json(
          { error: "slug and name are required for a new prompt" },
          { status: 400 }
        );
      }
      promptId = crypto.randomUUID();
      await query(
        `INSERT INTO prompts (id, slug, name, description)
         VALUES ($1, $2, $3, $4);`,
        [promptId, body.slug.trim(), body.name.trim(), body.description || ""]
      );
    } else {
      const maxRes = await query<{ max_ver: number | null }>(
        `SELECT MAX(version) AS max_ver FROM prompt_versions WHERE prompt_id = $1;`,
        [promptId]
      );
      nextVersion = (maxRes.rows[0]?.max_ver ?? 0) + 1;
    }

    const versionId = crypto.randomUUID();
    const extractedVars =
      body.variables ??
      Array.from(
        new Set(
          Array.from(body.template.matchAll(/\{\{(\w+)\}\}/g)).map((m) => m[1])
        )
      );

    await query(
      `INSERT INTO prompt_versions (id, prompt_id, version, template, variables, system_notes)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6);`,
      [
        versionId,
        promptId,
        nextVersion,
        body.template,
        JSON.stringify(extractedVars),
        body.system_notes || "",
      ]
    );

    if (nextVersion === 1) {
      await query(`UPDATE prompts SET active_version_id = $1 WHERE id = $2;`, [
        versionId,
        promptId,
      ]);
    }

    return NextResponse.json(
      { prompt_id: promptId, version_id: versionId, version: nextVersion },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save prompt" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      prompt_id: string;
      version_id: string;
    };
    if (!body.prompt_id || !body.version_id) {
      return NextResponse.json(
        { error: "prompt_id and version_id are required" },
        { status: 400 }
      );
    }

    await query(
      `UPDATE prompts SET active_version_id = $1 WHERE id = $2;`,
      [body.version_id, body.prompt_id]
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to promote prompt" },
      { status: 500 }
    );
  }
}
