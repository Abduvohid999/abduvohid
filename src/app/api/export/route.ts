import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { BoostOrder } from "@/models/BoostOrder";
import { Listing } from "@/models/Listing";
import { getAuthenticatedUser } from "@/lib/auth";
import { createInventoryWorkbook, createInvoiceWorkbook } from "@/lib/export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function fileResponse(bytes: Uint8Array, filename: string) {
  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${safeFilename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}

function serializeDoc<T extends { _id: unknown }>(doc: T) {
  return {
    ...doc,
    id: String(doc._id),
  };
}

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    await connectToDatabase();

    if (params.get("type") === "invoice") {
      const user = await getAuthenticatedUser(request);
      if (!user) {
        return NextResponse.json({ error: "Sign in to export an invoice." }, { status: 401 });
      }

      const orderId = params.get("orderId")?.trim();
      if (!orderId || !mongoose.Types.ObjectId.isValid(orderId)) {
        return NextResponse.json({ error: "A valid orderId is required." }, { status: 400 });
      }

      const orderDoc = await BoostOrder.findById(orderId).lean();
      if (!orderDoc) {
        return NextResponse.json({ error: "Invoice not found." }, { status: 404 });
      }

      if (String(orderDoc.userId) !== String(user.id) && user.role !== "admin") {
        return NextResponse.json({ error: "You cannot export this invoice." }, { status: 403 });
      }

      const listingDoc = await Listing.findById(orderDoc.listingId).lean();
      if (!listingDoc) {
        return NextResponse.json({ error: "The invoice listing no longer exists." }, { status: 404 });
      }

      const order = {
        ...serializeDoc(orderDoc),
        userId: String(orderDoc.userId),
        listingId: String(orderDoc.listingId),
      };
      const listing = serializeDoc(listingDoc);

      const buffer = new Uint8Array(
        await createInvoiceWorkbook(order as never, listing as never).xlsx.writeBuffer()
      );
      return fileResponse(buffer, `${orderDoc.invoiceNumber || "invoice"}.xlsx`);
    }

    const rawIds = params.get("ids")?.split(",") ?? [];
    const validIds = rawIds
      .map((value) => value.trim())
      .filter((value) => mongoose.Types.ObjectId.isValid(value))
      .slice(0, 60)
      .map((value) => new mongoose.Types.ObjectId(value));

    const docs = validIds.length
      ? await Listing.find({ _id: { $in: validIds } }).lean()
      : await Listing.find({}).sort({ createdAt: -1 }).limit(250).lean();

    const items = docs.map((doc) => serializeDoc(doc));
    const buffer = new Uint8Array(
      await createInventoryWorkbook(items as never).xlsx.writeBuffer()
    );
    return fileResponse(buffer, `weundy-inventory-${new Date().toISOString().slice(0, 10)}.xlsx`);
  } catch (error) {
    console.error("Workbook export failed:", error);
    return NextResponse.json({ error: "Unable to prepare the Excel export." }, { status: 503 });
  }
}