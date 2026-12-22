import type Stripe from "stripe";
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { BoostOrder } from "@/models/BoostOrder";
import { Listing } from "@/models/Listing";
import { AuditLog } from "@/models/AuditLog";
import { boostTiers, getStripeClient, isBoostTier } from "@/lib/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const stripe = getStripeClient();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !webhookSecret) {
    return NextResponse.json(
      { error: "Stripe webhook verification is not configured." },
      { status: 503 }
    );
  }

  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "Missing Stripe-Signature header." }, { status: 400 });
  }

  const rawBody = await request.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (error) {
    console.warn(
      "Rejected unsigned or invalid Stripe webhook:",
      error instanceof Error ? error.message : "signature error"
    );
    return NextResponse.json({ error: "Invalid Stripe webhook signature." }, { status: 400 });
  }

  if (
    event.type !== "payment_intent.succeeded" &&
    event.type !== "payment_intent.payment_failed" &&
    event.type !== "payment_intent.canceled"
  ) {
    return NextResponse.json({ received: true, ignored: true });
  }

  const intent = event.data.object as Stripe.PaymentIntent;
  const orderId = intent.metadata?.boostOrderId?.trim();
  if (!orderId || !mongoose.Types.ObjectId.isValid(orderId)) {
    return NextResponse.json({ received: true, ignored: true });
  }

  try {
    await connectToDatabase();
    const orderObjectId = new mongoose.Types.ObjectId(orderId);

    if (event.type === "payment_intent.succeeded") {
      let receiptUrl: string | null = null;
      try {
        const latestIntent = await stripe.paymentIntents.retrieve(intent.id, {
          expand: ["latest_charge"],
        });
        const charge = latestIntent.latest_charge as Stripe.Charge | string | null;
        if (charge && typeof charge !== "string") {
          receiptUrl = charge.receipt_url ?? null;
        } else if (typeof charge === "string") {
          receiptUrl = (await stripe.charges.retrieve(charge)).receipt_url ?? null;
        }
      } catch (receiptError) {
        console.warn(
          "Stripe receipt could not be expanded; invoice metadata will still be retained.",
          receiptError
        );
      }

      const order = await BoostOrder.findOneAndUpdate(
        {
          _id: orderObjectId,
          paymentIntentId: intent.id,
          status: "pending",
        },
        {
          $set: {
            status: "paid",
            paidAt: new Date(),
            receiptUrl,
            metadata: {
              ...intent.metadata,
              eventId: event.id,
              paymentIntentStatus: intent.status,
            },
          },
        },
        { new: true }
      );

      if (!order) {
        return NextResponse.json({ received: true, deduplicated: true });
      }

      if (!isBoostTier(order.tier)) {
        throw new Error("The paid order contains an unknown boost tier.");
      }

      const listing = await Listing.findById(order.listingId);
      if (!listing || listing.isDemo) {
        throw new Error("Paid order references an unavailable or preview listing.");
      }

      const rawTier = String(order.tier ?? "");
      if (!isBoostTier(rawTier)) {
        throw new Error("Paid order has an invalid boost tier.");
      }
      const tier = boostTiers[rawTier];
      const now = new Date();
      const currentExpiry = listing.boostExpiresAt ? new Date(listing.boostExpiresAt) : null;
      const startsAt =
        currentExpiry && currentExpiry.getTime() > now.getTime() ? currentExpiry : now;
      const boostExpiresAt = new Date(
        startsAt.getTime() + tier.durationDays * 24 * 60 * 60 * 1000
      );

      listing.featured = true;
      listing.boostTier = order.tier;
      listing.boostExpiresAt = boostExpiresAt;
      await listing.save();

      await AuditLog.create({
        userId: order.userId,
        actorLabel: "stripe-webhook",
        action: "payment.boost_activated",
        entity: "boost_order",
        entityId: String(order._id),
        details: {
          listingId: String(listing._id),
          tier: order.tier,
          amountCents: order.amountCents,
          invoiceNumber: order.invoiceNumber,
          eventId: event.id,
          receiptUrl,
        },
      });
    } else {
      const order = await BoostOrder.findOneAndUpdate(
        {
          _id: orderObjectId,
          paymentIntentId: intent.id,
          status: "pending",
        },
        {
          $set: {
            status: "failed",
            metadata: {
              ...intent.metadata,
              eventId: event.id,
              paymentIntentStatus: intent.status,
            },
          },
        },
        { new: true }
      );

      if (order) {
        await AuditLog.create({
          userId: order.userId,
          actorLabel: "stripe-webhook",
          action: "payment.boost_failed",
          entity: "boost_order",
          entityId: String(order._id),
          details: {
            eventId: event.id,
            status: intent.status,
            invoiceNumber: order.invoiceNumber,
          },
        });
      }
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Stripe webhook fulfillment failed:", error);
    return NextResponse.json(
      { error: "Webhook fulfillment failed. Stripe may retry this event." },
      { status: 500 }
    );
  }
}