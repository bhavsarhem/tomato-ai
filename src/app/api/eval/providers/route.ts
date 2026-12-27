import { NextResponse } from "next/server";
import { config } from "@/lib/config";
import { getActiveProviderNames } from "@/lib/providers";

export async function GET() {
  if (!config.enableEvalHooks) {
    return NextResponse.json(
      { error: "Evaluation hooks are disabled (set TOMATO_ENABLE_EVAL_HOOKS=true)." },
      { status: 404 }
    );
  }

  // Exact required response shape from Section 5.4
  return NextResponse.json({
    providers: getActiveProviderNames(),
  });
}
