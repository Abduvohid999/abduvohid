import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectToDatabase } from "@/lib/db";
import { Listing } from "@/models/Listing";
import { AuditLog } from "@/models/AuditLog";
import { getAuthenticatedUser } from "@/lib/auth";
import { InvalidCarrierNumberError, verifyCarrier } from "@/lib/fmcsa";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const publicationSchema = z.object({
  companyName: z.string().trim().min(2).max(140),
  description: z.string().trim().min(20).max(1500),
  mcNumber: z.string().trim().min(1).max(20),
  dotNumber: z.string().trim().min(1).max(20),
  authorityType: z.enum(["Broker", "Carrier", "Property"]),
  priceDollars: z.number().positive().max(20000000),
  state: z
    .string()
    .trim()
    .length(2)
    .transform((value) => value.toUpperCase()),
  region: z.string().trim().min(2).max(80),
  manualReview: z.boolean().optional().default(false),
});

function escapeRegex(input: string) {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getMongoErrorCode(error: unknown): number | string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const err = error as { code?: number | string; cause?: { code?: number | string } };
  return err.code ?? err.cause?.code;
}

function serializeListing(doc: Record<string, unknown> & { _id: unknown }) {
  const { _id, ...rest } = doc;
  return {
    ...rest,
    id: String(_id),
  };
}

export async function GET(request: NextRequest) {
  try {
    await connectToDatabase();

    const params = request.nextUrl.searchParams;
    const filter: Record<string, unknown> = {};

    const search = params.get("q")?.trim();
    const authorityType = params.get("type");
    const status = params.get("status");
    const verification = params.get("verification");
    const safety = params.get("safety");
    const insurance = params.get("insurance");
    const minPrice = Number(params.get("minPrice"));
    const maxPrice = Number(params.get("maxPrice"));
    const minAge = Number(params.get("minAge"));
    const featured = params.get("featured") === "true" || params.get("top") === "true";

    const andFilters: Record<string, unknown>[] = [];

    if (search) {
      const textRegex = new RegExp(escapeRegex(search), "i");
      const digitsOnly = search.replace(/\D/g, "");
      const orClauses: Record<string, unknown>[] = [
        { companyName: textRegex },
        { title: textRegex },
      ];
      if (digitsOnly) {
        const numRegex = new RegExp(escapeRegex(digitsOnly), "i");
        orClauses.push({ mcNumber: numRegex }, { dotNumber: numRegex });
      }
      andFilters.push({ $or: orClauses });
    }

    if (authorityType && ["Broker", "Carrier", "Property"].includes(authorityType)) {
      filter.authorityType = authorityType;
    }
    if (status && ["available", "reserved", "sold"].includes(status)) {
      filter.status = status;
    }
    if (verification && ["verified", "pending", "flagged", "offline"].includes(verification)) {
      filter.verificationStatus = verification;
    }

    if (safety && safety !== "all") {
      if (safety === "not-rated") {
        andFilters.push({
          $or: [
            { safetyRating: /not rated/i },
            { verificationStatus: "pending" },
          ],
        });
      } else {
        filter.safetyRating = new RegExp(escapeRegex(safety), "i");
      }
    }

    if (insurance === "on-file") {
      filter.insuranceActive = true;
    } else if (insurance === "not-on-file") {
      filter.insuranceActive = false;
      filter.verificationStatus = "verified";
    } else if (insurance === "unknown") {
      filter.verificationStatus = { $in: ["pending", "flagged", "offline"] };
    }

    if (Number.isFinite(minPrice) && minPrice > 0) {
      filter.priceCents = {
        ...(typeof filter.priceCents === "object" && filter.priceCents !== null
          ? filter.priceCents
          : {}),
        $gte: Math.round(minPrice * 100),
      };
    }
    if (Number.isFinite(maxPrice) && maxPrice > 0) {
      filter.priceCents = {
        ...(typeof filter.priceCents === "object" && filter.priceCents !== null
          ? filter.priceCents
          : {}),
        $lte: Math.round(maxPrice * 100),
      };
    }

    if (Number.isFinite(minAge) && minAge > 0) {
      filter.authorityAgeMonths = { $gte: minAge * 12 };
    }
    if (featured) {
      filter.featured = true;
    }

    if (andFilters.length > 0) {
      filter.$and = andFilters;
    }

    const now = new Date();
    await Listing.updateMany(
      { status: "reserved", reservationExpiresAt: { $lte: now } },
      { $set: { status: "available", reservationExpiresAt: null } }
    );
    await Listing.updateMany(
      { featured: true, boostExpiresAt: { $lte: now } },
      { $set: { featured: false, boostTier: null, boostExpiresAt: null } }
    );

    const docs = await Listing.find(filter)
      .sort({ featured: -1, createdAt: -1 })
      .limit(60)
      .lean();

    const results = docs.map((doc) =>
      serializeListing(doc as unknown as Record<string, unknown> & { _id: unknown })
    );

    return NextResponse.json({ listings: results });
  } catch (error) {
    console.error("Listing search failed:", error);
    return NextResponse.json(
      { error: "Marketplace inventory is temporarily unavailable." },
      { status: 503 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json(
        { error: "Sign in with a broker or admin account to publish an authority." },
        { status: 401 }
      );
    }
    if (user.role !== "broker" && user.role !== "admin" && user.role !== "reviewer") {
      return NextResponse.json(
        {
          error:
            "Your account does not have permission to publish listings. Ask an administrator for broker access.",
        },
        { status: 403 }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }

    const parsed = publicationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Listing details are invalid." },
        { status: 400 }
      );
    }

    const input = parsed.data;

    let mcSnapshot;
    let dotSnapshot;
    try {
      [mcSnapshot, dotSnapshot] = await Promise.all([
        verifyCarrier(input.mcNumber, "mc"),
        verifyCarrier(input.dotNumber, "dot"),
      ]);
    } catch (error) {
      if (error instanceof InvalidCarrierNumberError) {
        return NextResponse.json({ error: error.message }, { status: 422 });
      }
      throw error;
    }

    const numeric = (value: string | null | undefined) =>
      value?.replace(/\D/g, "").replace(/^0+/, "") ?? "";
    const pairMismatch = Boolean(
      (mcSnapshot.dotNumber &&
        numeric(mcSnapshot.dotNumber) &&
        numeric(mcSnapshot.dotNumber) !== numeric(dotSnapshot.lookupNumber)) ||
        (dotSnapshot.mcNumber &&
          numeric(dotSnapshot.mcNumber) &&
          numeric(dotSnapshot.mcNumber) !== numeric(mcSnapshot.lookupNumber))
    );

    const requiresManualReview =
      mcSnapshot.verificationStatus !== "verified" ||
      dotSnapshot.verificationStatus !== "verified" ||
      pairMismatch;

    if (
      requiresManualReview &&
      !(input.manualReview && (user.role === "admin" || user.role === "reviewer"))
    ) {
      return NextResponse.json(
        {
          error:
            "Live verification is incomplete or flagged. Publishing is blocked; a reviewer or admin must explicitly submit it for manual review.",
          mcStatus: mcSnapshot.verificationStatus,
          dotStatus: dotSnapshot.verificationStatus,
        },
        { status: 422 }
      );
    }

    await connectToDatabase();

    const displayName = input.companyName
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase();
    const slug = `${displayName || "authority"}-${Math.floor(Date.now() / 1000)}`;
    const carrierData = dotSnapshot.carrierName ? dotSnapshot : mcSnapshot;
    const verified = !requiresManualReview;

    const ownerObjectId = mongoose.Types.ObjectId.isValid(String(user.id))
      ? new mongoose.Types.ObjectId(String(user.id))
      : null;

    const created = await Listing.create({
      slug,
      ownerUserId: ownerObjectId,
      companyName: input.companyName,
      title: `${input.companyName} · MC ${mcSnapshot.lookupNumber}`,
      description: input.description,
      mcNumber: mcSnapshot.lookupNumber,
      dotNumber: dotSnapshot.lookupNumber,
      authorityType: input.authorityType,
      status: "available",
      verificationStatus: verified ? "verified" : "pending",
      verificationNote: verified
        ? "Live FMCSA indicators matched."
        : "Submitted for reviewer/admin verification.",
      authorityAgeMonths: carrierData.authorityAgeMonths ?? 0,
      safetyRating: carrierData.safetyRating ?? "Not yet reported",
      powerUnits: carrierData.powerUnits ?? 0,
      drivers: carrierData.drivers ?? 0,
      insuranceActive: carrierData.bipdInsuranceOnFile === true,
      outOfService: carrierData.outOfService === true,
      state: input.state,
      region: input.region,
      priceCents: Math.round(input.priceDollars * 100),
      featured: false,
      isDemo: false,
    });

    const listing = serializeListing(
      created.toObject() as unknown as Record<string, unknown> & { _id: unknown }
    );

    await AuditLog.create({
      userId: ownerObjectId,
      actorLabel: user.email,
      action: "listing.created",
      entity: "listing",
      entityId: listing.id,
      details: {
        mcStatus: mcSnapshot.verificationStatus,
        dotStatus: dotSnapshot.verificationStatus,
        manualReview: requiresManualReview,
      },
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    });

    return NextResponse.json({ listing }, { status: 201 });
  } catch (error) {
    if (getMongoErrorCode(error) === 11000) {
      return NextResponse.json(
        { error: "That MC or USDOT number is already listed." },
        { status: 409 }
      );
    }
    console.error("Listing publication failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to publish listing." },
      { status: 503 }
    );
  }
}