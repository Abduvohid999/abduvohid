import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectToDatabase } from "@/lib/db";
import { Request } from "@/models/Request";
import { Listing } from "@/models/Listing";
import { AuditLog } from "@/models/AuditLog";
import { getAuthenticatedUser } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const reviewSchema = z.object({
  status: z.enum(["accepted", "declined"]),
});

class ReviewError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

function getClientIp(request: NextRequest): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (!forwarded) return null;
  const first = forwarded.split(",")[0]?.trim();
  return first || null;
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ requestId: string }> }
) {
  const user = await getAuthenticatedUser(request);
  if (!user || !["broker", "reviewer", "admin"].includes(user.role)) {
    return NextResponse.json(
      { error: "Broker, reviewer, or administrator access is required." },
      { status: 403 }
    );
  }

  const { requestId } = await context.params;
  if (!mongoose.Types.ObjectId.isValid(requestId)) {
    return NextResponse.json({ error: "Invalid request ID." }, { status: 400 });
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = reviewSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Choose accepted or declined." }, { status: 400 });
  }

  try {
    await connectToDatabase();

    const offer = await Request.findById(requestId).lean();
    if (!offer) {
      throw new ReviewError("Offer not found.", 404);
    }
    if (offer.status !== "pending") {
      throw new ReviewError("This offer has already been reviewed.", 409);
    }

    const listing = await Listing.findById(offer.listingId).lean();
    if (!listing) {
      throw new ReviewError("Listing not found.", 404);
    }

    const ownerId = listing.ownerUserId ? String(listing.ownerUserId) : null;
    const mayReview =
      user.role === "admin" ||
      user.role === "reviewer" ||
      (user.role === "broker" && ownerId === String(user.id));

    if (!mayReview) {
      throw new ReviewError(
        "Only the listing owner, a reviewer, or an administrator may review this offer.",
        403
      );
    }

    const updatedDoc = await Request.findOneAndUpdate(
      { _id: offer._id, status: "pending" },
      { $set: { status: parsed.data.status } },
      { new: true }
    ).lean();

    if (!updatedDoc) {
      throw new ReviewError("This offer was updated by another reviewer.", 409);
    }

    const listingUpdate =
      parsed.data.status === "accepted"
        ? { status: "sold", reservationExpiresAt: null }
        : listing.status === "reserved"
          ? { status: "available", reservationExpiresAt: null }
          : null;

    if (listingUpdate) {
      await Listing.updateOne({ _id: listing._id }, { $set: listingUpdate });
    }

    await AuditLog.create({
      userId: mongoose.Types.ObjectId.isValid(String(user.id))
        ? new mongoose.Types.ObjectId(String(user.id))
        : null,
      actorLabel: user.email,
      action: `request.${parsed.data.status}`,
      entity: "request",
      entityId: String(offer._id),
      details: {
        listingId: String(listing._id),
        buyerEmail: offer.buyerEmail,
        offerAmountCents: offer.offerAmountCents,
      },
      ipAddress: getClientIp(request),
    });

    return NextResponse.json({
      request: {
        ...updatedDoc,
        id: String(updatedDoc._id),
        listingId: String(updatedDoc.listingId),
        userId: updatedDoc.userId ? String(updatedDoc.userId) : null,
      },
    });
  } catch (error) {
    if (error instanceof ReviewError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Offer review failed:", error);
    return NextResponse.json({ error: "Unable to review this offer." }, { status: 503 });
  }
}