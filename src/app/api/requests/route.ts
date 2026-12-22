import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectToDatabase } from "@/lib/db";
import { Request } from "@/models/Request";
import { Listing } from "@/models/Listing";
import { AuditLog } from "@/models/AuditLog";
import { getAuthenticatedUser } from "@/lib/auth";
import { checkRateLimit, requestIdentity } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const objectIdSchema = z
  .string()
  .trim()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), {
    message: "Invalid listingId.",
  });

const requestSchema = z.object({
  listingId: objectIdSchema,
  buyerName: z.string().trim().min(2).max(100),
  buyerEmail: z.string().trim().email().max(254),
  offerDollars: z.number().positive().max(20000000),
  message: z.string().trim().max(1000).optional().default(""),
  reserve: z.boolean().optional().default(false),
});

class RequestConflict extends Error {}

function toObjectIdOrNull(value: unknown): mongoose.Types.ObjectId | null {
  const str = String(value ?? "");
  return mongoose.Types.ObjectId.isValid(str) ? new mongoose.Types.ObjectId(str) : null;
}

export async function POST(request: NextRequest) {
  const identity = requestIdentity(request);
  try {
    const limit = await checkRateLimit("buyer-request", identity, 8, 15 * 60 * 1000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Request limit reached. Try again later." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }

    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Offer details are invalid." },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const user = await getAuthenticatedUser(request);

    await connectToDatabase();

    const listingObjectId = new mongoose.Types.ObjectId(input.listingId);
    const listing = await Listing.findById(listingObjectId).lean();
    if (!listing) {
      throw new RequestConflict("This listing is no longer available.");
    }
    if (listing.status !== "available") {
      throw new RequestConflict(
        listing.status === "reserved"
          ? "This listing has an active reservation."
          : "This listing has already been sold."
      );
    }

    let reservedUntil: Date | null = null;
    if (input.reserve) {
      reservedUntil = new Date(Date.now() + 15 * 60 * 1000);
      const locked = await Listing.findOneAndUpdate(
        { _id: listingObjectId, status: "available" },
        { $set: { status: "reserved", reservationExpiresAt: reservedUntil } },
        { new: true }
      ).lean();

      if (!locked) {
        throw new RequestConflict(
          "Another buyer reserved this listing first. Refresh the marketplace to see current availability."
        );
      }
    }

    const userObjectId = user ? toObjectIdOrNull(user.id) : null;
    const buyerEmail = input.buyerEmail.toLowerCase();
    const offerAmountCents = Math.round(input.offerDollars * 100);

    const createdDoc = await Request.create({
      listingId: listingObjectId,
      userId: userObjectId,
      buyerName: input.buyerName,
      buyerEmail,
      offerAmountCents,
      message: input.message,
      reserveRequested: input.reserve,
      status: "pending",
    });

    const createdId = String(createdDoc._id);

    await AuditLog.create({
      userId: userObjectId,
      actorLabel: buyerEmail,
      action: input.reserve ? "request.created_and_reserved" : "request.created",
      entity: "request",
      entityId: createdId,
      details: {
        listingId: String(listingObjectId),
        offerAmountCents,
        reservedUntil: reservedUntil?.toISOString() ?? null,
      },
      ipAddress: identity,
    });

    const created = {
      ...createdDoc.toObject(),
      id: createdId,
      listingId: String(listingObjectId),
      userId: userObjectId ? String(userObjectId) : null,
    };

    return NextResponse.json(
      {
        request: created,
        reservedUntil,
        message: input.reserve
          ? "Offer submitted and listing reserved for 15 minutes."
          : "Offer submitted to the listing team.",
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof RequestConflict) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("Buyer request failed:", error);
    return NextResponse.json({ error: "Unable to submit the offer right now." }, { status: 503 });
  }
}