import { NextResponse } from "next/server";
import { seedDatabase } from "@/db/seed";

export async function POST() {
  try {
    const keys = await seedDatabase();
    return NextResponse.json({
      ok: true,
      message: "Database migrated and seeded.",
      demo_keys: keys,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Bootstrap failed",
      },
      { status: 500 }
    );
  }
}
