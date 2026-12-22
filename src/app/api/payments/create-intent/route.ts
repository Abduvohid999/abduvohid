import crypto from "node:crypto";
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectToDatabase } from "@/lib/db";
import { Listing } from "@/models/Listing";
import { BoostOrder } from "@/models/BoostOrder";
import { getAuthenticatedUser } from "@/lib/auth";
import { boostTiers, getStripeClient, isBoostTier, makeInvoiceNumber } from "@/lib/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const objectIdSchema = z
  .string()
  .trim()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), {
    message: "Invalid listingId.",
  });

const intentSchema = z.object({
  listingId: objectIdSchema,
  tier: z.string(),
  idempotencyKey: z.string().uuid().optional(),
});

function getMongoErrorCode(error: unknown): number | string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const err = error as { code?: number | string; cause?: { code?: number | string } };
  return err.code ?? err.cause?.code;
}

export async function POST(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json({ error: "Sign in to purchase a listing boost." }, { status: 401 });
    }
    if (user.role !== "broker" && user.role !== "admin") {
      return NextResponse.json(
        { error: "A broker or admin account is required to boost a listing." },
        { status: 403 }
      );
    }

    const stripe = getStripeClient();
    if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) {
      return NextResponse.json(
        {
          state: "pending",
          code: "PAYMENTS_UNCONFIGURED",
          error:
            "Sandbox checkout is not configured. Add Stripe test keys and a webhook signing secret; no order was charged or marked paid.",
        },
        { status: 503 }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }

    const parsed = intentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid checkout details." },
        { status: 400 }
      );
    }

    if (!isBoostTier(parsed.data.tier)) {
      return NextResponse.json({ error: "Select a valid boost tier." }, { status: 400 });
    }

    const { listingId, tier } = parsed.data;
    const idempotencyKey =
      request.headers.get("idempotency-key") || parsed.data.idempotencyKey || crypto.randomUUID();

    if (!z.string().uuid().safeParse(idempotencyKey).success) {
      return NextResponse.json({ error: "Idempotency-Key must be a UUID." }, { status: 400 });
    }

    await connectToDatabase();

    const tierData = boostTiers[tier];
    const listing = await Listing.findById(listingId).lean();
    if (!listing || listing.isDemo) {
      return NextResponse.json(
        { error: "Preview listings cannot be purchased or boosted." },
        { status: 404 }
      );
    }
    if (listing.status === "sold") {
      return NextResponse.json({ error: "Sold listings cannot be boosted." }, { status: 409 });
    }
    if (tier === "verifiedHero" && listing.verificationStatus !== "verified") {
      return NextResponse.json(
        { error: "Verified Hero requires a live FMCSA-verified listing." },
        { status: 422 }
      );
    }

    const listingObjectId = new mongoose.Types.ObjectId(listingId);
    const userObjectId = new mongoose.Types.ObjectId(String(user.id));

    let order = await BoostOrder.findOne({ idempotencyKey });

    if (order) {
      if (
        String(order.userId) !== String(user.id) ||
        String(order.listingId) !== String(listing._id) ||
        order.tier !== tier
      ) {
        return NextResponse.json(
          { error: "This idempotency key is already attached to a different checkout." },
          { status: 409 }
        );
      }

      if (order.paymentIntentId) {
        const existingIntent = await stripe.paymentIntents.retrieve(order.paymentIntentId);
        return NextResponse.json({
          clientSecret: existingIntent.client_secret,
          orderId: String(order._id),
          invoiceNumber: order.invoiceNumber,
          amountCents: order.amountCents,
          tier: order.tier,
          mode: "stripe",
        });
      }
    } else {
      try {
        order = await BoostOrder.create({
          listingId: listingObjectId,
          userId: userObjectId,
          tier,
          amountCents: tierData.priceCents,
          idempotencyKey,
          invoiceNumber: makeInvoiceNumber(),
          metadata: { tierName: tierData.name, durationDays: tierData.durationDays },
        });
      } catch (error) {
        if (getMongoErrorCode(error) !== 11000) throw error;
        order = await BoostOrder.findOne({ idempotencyKey });
        if (!order) throw error;
      }
    }

    if (!order) {
      return NextResponse.json({ error: "Unable to initialize the boost order." }, { status: 503 });
    }

    const orderIdStr = String(order._id);
    const listingIdStr = String(listing._id);
    const userIdStr = String(user.id);

    const intent = await stripe.paymentIntents.create(
      {
        amount: tierData.priceCents,
        currency: "usd",
        automatic_payment_methods: { enabled: true },
        metadata: {
          boostOrderId: orderIdStr,
          listingId: listingIdStr,
          tier,
          invoiceNumber: order.invoiceNumber,
          userId: userIdStr,
        },
        description: `${tierData.name} — ${listing.companyName}`,
      },
      { idempotencyKey }
    );

    order.paymentIntentId = intent.id;
    order.metadata = {
      tierName: tierData.name,
      durationDays: tierData.durationDays,
      paymentIntentStatus: intent.status,
    };
    await order.save();

    return NextResponse.json({
      clientSecret: intent.client_secret,
      orderId: orderIdStr,
      invoiceNumber: order.invoiceNumber,
      amountCents: order.amountCents,
      tier: tierData.name,
      mode: "stripe",
    });
  } catch (error) {
    console.error("Payment intent creation failed:", error);
    return NextResponse.json(
      { error: "Unable to initialize secure checkout. No payment was confirmed." },
      { status: 503 }
    );
  }
}