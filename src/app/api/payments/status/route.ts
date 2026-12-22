import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { BoostOrder } from "@/models/BoostOrder";
import { Listing } from "@/models/Listing";
import { getAuthenticatedUser } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json({ error: "Sign in to view order status." }, { status: 401 });
    }

    const orderId = request.nextUrl.searchParams.get("orderId")?.trim();
    if (!orderId || !mongoose.Types.ObjectId.isValid(orderId)) {
      return NextResponse.json({ error: "A valid orderId is required." }, { status: 400 });
    }

    await connectToDatabase();

    const order = await BoostOrder.findById(orderId).lean();
    if (!order) {
      return NextResponse.json({ error: "Order not found." }, { status: 404 });
    }

    if (String(order.userId) !== String(user.id) && user.role !== "admin") {
      return NextResponse.json({ error: "You cannot view this order." }, { status: 403 });
    }

    const listing = await Listing.findOne({
      _id: order.listingId,
      featured: true,
    })
      .select("boostTier boostExpiresAt")
      .lean();

    const expiresAt = listing?.boostExpiresAt ? new Date(listing.boostExpiresAt) : null;
    const boosted =
      order.status === "paid" &&
      listing?.boostTier === order.tier &&
      Boolean(expiresAt && expiresAt.getTime() > Date.now());

    const orderWithReceipt = order as typeof order & { receiptUrl?: string | null };

    return NextResponse.json(
      {
        orderId: String(order._id),
        invoiceNumber: order.invoiceNumber,
        status: order.status,
        boosted,
        boostExpiresAt: boosted ? expiresAt : null,
        receiptUrl: orderWithReceipt.receiptUrl ?? null,
        amountCents: order.amountCents,
        tier: order.tier,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Boost status lookup failed:", error);
    return NextResponse.json({ error: "Unable to retrieve payment status." }, { status: 503 });
  }
}