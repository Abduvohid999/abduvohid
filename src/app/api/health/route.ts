import mongoose from "mongoose";
import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await connectToDatabase();

    const adminDb = mongoose.connection.db?.admin();
    if (!adminDb) {
      throw new Error("MongoDB database handle is not ready.");
    }

    await adminDb.ping();

    return NextResponse.json(
      {
        ok: true,
        service: "weundy-marketplace",
        database: "connected",
        timestamp: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Health check database connection failed:", error);
    return NextResponse.json(
      {
        ok: false,
        service: "weundy-marketplace",
        database: "unavailable",
        timestamp: new Date().toISOString(),
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}