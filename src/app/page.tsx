import { connectToDatabase } from "@/lib/db";
import { Listing, type ListingDocument } from "@/models/Listing";
import { previewListings } from "@/lib/seed-data";
import Marketplace, { type MarketplaceListing } from "@/app/marketplace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function serializeListing(
  doc: Partial<ListingDocument> & { _id?: unknown; createdAt?: Date | string | null; updatedAt?: Date | string | null }
): MarketplaceListing {
  const id = doc._id ? String(doc._id) : "";
  return {
    id,
    slug: String(doc.slug ?? ""),
    ownerUserId: doc.ownerUserId ? String(doc.ownerUserId) : null,
    companyName: String(doc.companyName ?? "Preview carrier"),
    title: String(doc.title ?? "Preview authority"),
    description: String(doc.description ?? "Illustrative marketplace preview."),
    mcNumber: String(doc.mcNumber ?? "0000000"),
    dotNumber: String(doc.dotNumber ?? "0000000"),
    authorityType: (doc.authorityType as MarketplaceListing["authorityType"]) ?? "Carrier",
    status: (doc.status as MarketplaceListing["status"]) ?? "available",
    verificationStatus: (doc.verificationStatus as MarketplaceListing["verificationStatus"]) ?? "pending",
    verificationNote: String(doc.verificationNote ?? ""),
    authorityAgeMonths: Number(doc.authorityAgeMonths ?? 0),
    authorityGrantedAt: null,
    safetyRating: String(doc.safetyRating ?? "Not rated"),
    powerUnits: Number(doc.powerUnits ?? 0),
    drivers: Number(doc.drivers ?? 0),
    insuranceActive: Boolean(doc.insuranceActive),
    outOfService: Boolean(doc.outOfService),
    state: String(doc.state ?? "US"),
    region: String(doc.region ?? "United States"),
    priceCents: Number(doc.priceCents ?? 0),
    featured: Boolean(doc.featured),
    boostTier: doc.boostTier ?? null,
    boostExpiresAt: doc.boostExpiresAt ? new Date(doc.boostExpiresAt).toISOString() : null,
    reservationExpiresAt: doc.reservationExpiresAt
      ? new Date(doc.reservationExpiresAt).toISOString()
      : null,
    isDemo: Boolean(doc.isDemo),
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
  };
}

function makePreviewInventory(): MarketplaceListing[] {
  const nowIso = new Date().toISOString();
  return previewListings.map((listing, index) => ({
    id: `preview-${index + 1}`,
    slug: listing.slug ?? `preview-${index + 1}`,
    ownerUserId: null,
    companyName: listing.companyName ?? "Preview carrier",
    title: listing.title ?? "Preview authority",
    description: listing.description ?? "Illustrative marketplace preview.",
    mcNumber: listing.mcNumber ?? "0000000",
    dotNumber: listing.dotNumber ?? "0000000",
    authorityType: (listing.authorityType as MarketplaceListing["authorityType"]) ?? "Carrier",
    status: "available",
    verificationStatus: "pending",
    verificationNote: listing.verificationNote ?? "Preview record — live FMCSA review required",
    authorityAgeMonths: listing.authorityAgeMonths ?? 0,
    authorityGrantedAt: null,
    safetyRating: listing.safetyRating ?? "Not rated",
    powerUnits: listing.powerUnits ?? 0,
    drivers: listing.drivers ?? 0,
    insuranceActive: listing.insuranceActive ?? false,
    outOfService: listing.outOfService ?? false,
    state: listing.state ?? "US",
    region: listing.region ?? "United States",
    priceCents: listing.priceCents ?? 0,
    featured: false,
    boostTier: null,
    boostExpiresAt: null,
    reservationExpiresAt: null,
    isDemo: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));
}

export default async function HomePage() {
  let inventory: MarketplaceListing[];
  try {
    await connectToDatabase();
    const docs = await Listing.find({})
      .sort({ featured: -1, createdAt: -1 })
      .limit(60)
      .lean();
    inventory = docs.length
      ? docs.map((doc) => serializeListing(doc as Partial<ListingDocument> & { _id?: unknown }))
      : makePreviewInventory();
  } catch (error) {
    console.error("Marketplace database read failed; showing preview inventory:", error);
    inventory = makePreviewInventory();
  }
  return <Marketplace initialListings={inventory} />;
}