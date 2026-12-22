import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { Listing } from "@/models/Listing";
import { AuditLog } from "@/models/AuditLog";
import { checkRateLimit, requestIdentity } from "@/lib/rate-limit";
import {
  InvalidCarrierNumberError,
  verifyCarrier,
  type LookupType,
  type CarrierSnapshot,
} from "@/lib/fmcsa";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function digits(value: string | null | undefined) {
  return value?.replace(/\D/g, "").replace(/^0+/, "") ?? "";
}

function numberVariants(value: string | null | undefined): string[] {
  const raw = (value ?? "").replace(/\D/g, "");
  const normalized = raw.replace(/^0+/, "");
  return Array.from(new Set([value?.trim(), raw, normalized].filter((v): v is string => Boolean(v))));
}

async function syncSnapshotToListings(snapshot: CarrierSnapshot, identity: string) {
  await connectToDatabase();

  const variants = numberVariants(snapshot.lookupNumber);
  const filter =
    snapshot.lookupType === "mc"
      ? { mcNumber: { $in: variants } }
      : { dotNumber: { $in: variants } };

  const matches = await Listing.find(filter)
    .select("_id mcNumber dotNumber")
    .limit(50)
    .lean();

  for (const listing of matches) {
    let status = snapshot.verificationStatus;
    const mcMismatch = Boolean(
      snapshot.mcNumber &&
        digits(snapshot.mcNumber) &&
        digits(snapshot.mcNumber) !== digits(listing.mcNumber)
    );
    const dotMismatch = Boolean(
      snapshot.dotNumber &&
        digits(snapshot.dotNumber) &&
        digits(snapshot.dotNumber) !== digits(listing.dotNumber)
    );

    const note = [...snapshot.notes];
    if (mcMismatch || dotMismatch) {
      status = "flagged";
      note.push("The carrier response did not match both identifiers stored on this listing.");
    }

    const updateFields: Record<string, unknown> = {
      verificationStatus: status,
      verificationNote: note.join(" ").slice(0, 1000),
    };

    if (snapshot.authorityAgeMonths !== null) {
      updateFields.authorityAgeMonths = snapshot.authorityAgeMonths;
    }
    if (snapshot.safetyRating) {
      updateFields.safetyRating = snapshot.safetyRating;
    }
    if (snapshot.powerUnits !== null) {
      updateFields.powerUnits = snapshot.powerUnits;
    }
    if (snapshot.drivers !== null) {
      updateFields.drivers = snapshot.drivers;
    }
    if (snapshot.bipdInsuranceOnFile !== null) {
      updateFields.insuranceActive = snapshot.bipdInsuranceOnFile;
    }
    if (snapshot.outOfService !== null) {
      updateFields.outOfService = snapshot.outOfService;
    }

    await Listing.updateOne({ _id: listing._id }, { $set: updateFields });

    await AuditLog.create({
      actorLabel: "fmcsa-checker",
      action: "fmcsa.snapshot_refreshed",
      entity: "listing",
      entityId: String(listing._id),
      details: {
        lookupType: snapshot.lookupType,
        lookupNumber: snapshot.lookupNumber,
        verificationStatus: status,
        source: snapshot.source,
      },
      ipAddress: identity,
    });
  }
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const typeParam = (params.get("type") || (params.has("dot") ? "dot" : "mc")).toLowerCase();
  if (typeParam !== "mc" && typeParam !== "dot") {
    return NextResponse.json(
      { error: "Lookup type must be mc or dot.", verificationStatus: "flagged" },
      { status: 400 }
    );
  }

  const type = typeParam as LookupType;
  const number = params.get(type) || params.get("number") || "";
  if (!number.trim()) {
    return NextResponse.json(
      { error: "Provide an MC or USDOT number.", verificationStatus: "pending" },
      { status: 400 }
    );
  }

  try {
    const identity = requestIdentity(request);
    const limit = await checkRateLimit("fmcsa", identity, 30, 5 * 60 * 1000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Lookup limit reached. Wait a few minutes and retry." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        }
      );
    }

    const snapshot = await verifyCarrier(number, type, params.get("refresh") === "1");
    await syncSnapshotToListings(snapshot, identity);
    return NextResponse.json(snapshot, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof InvalidCarrierNumberError) {
      return NextResponse.json(
        { error: error.message, verificationStatus: "flagged" },
        { status: 422 }
      );
    }
    console.error("FMCSA lookup failed:", error);
    return NextResponse.json(
      {
        error: "FMCSA verification storage is temporarily unavailable.",
        verificationStatus: "offline",
      },
      { status: 503 }
    );
  }
}