import "dotenv/config";
import { createHash, randomBytes, scrypt as scryptCallback } from "node:crypto";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, or } from "drizzle-orm";
import { Pool } from "pg";
import * as schema from "../src/db/schema.ts";
import { previewListings } from "../src/lib/seed-data.ts";

const scrypt = promisify(scryptCallback);
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required. Add it to .env before running the seed script.");
const pool = new Pool({ connectionString });
const db = drizzle(pool, { schema });
const importedListingIds = new Map();

function rowsFrom(value, key) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value[key])) return value[key];
  if (Array.isArray(value.items)) return value.items;
  if (Array.isArray(value.data)) return value.data;
  return [];
}

function stringValue(record, ...keys) {
  for (const key of keys) {
    const value = record?.[key];
    if (value !== null && value !== undefined && String(value).trim()) return String(value).trim();
  }
  return "";
}

function cleanNumber(value, maxDigits) {
  const digits = String(value ?? "").toUpperCase().replace(/^(USDOT|DOT|MC|MX)\s*[-:#]?\s*/i, "").replace(/\D/g, "");
  if (!digits || digits.length > maxDigits || /^0+$/.test(digits)) return "";
  return String(Number(digits));
}

function safeSlug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100) || "legacy-authority";
}

function moneyCents(record) {
  const cents = Number(record.priceCents ?? record.price_cents ?? record.askingPriceCents ?? record.asking_price_cents);
  if (Number.isFinite(cents) && cents > 0) return Math.round(cents);
  const dollars = Number(record.price ?? record.askingPrice ?? record.asking_price ?? record.amount);
  return Number.isFinite(dollars) && dollars > 0 ? Math.round(dollars * 100) : 0;
}

async function readOptionalJson(path, key) {
  try {
    const raw = await readFile(path, "utf8");
    return rowsFrom(JSON.parse(raw), key);
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw new Error(`Unable to read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function hashLegacyPlaintext(password) {
  const salt = randomBytes(16).toString("hex");
  const derived = await scrypt(password, salt, 64);
  return `scrypt$${salt}$${Buffer.from(derived).toString("hex")}`;
}

try {
  const legacyUsers = await readOptionalJson("data/users.json", "users");
  let importedUsers = 0;
  for (const record of legacyUsers) {
    const email = stringValue(record, "email", "username").toLowerCase();
    const name = stringValue(record, "name", "fullName", "full_name") || email.split("@")[0] || "Legacy user";
    if (!email.includes("@")) continue;
    let passwordHash = stringValue(record, "passwordHash", "password_hash", "hash");
    if (!/^scrypt\$[a-f0-9]+\$[a-f0-9]{128}$/i.test(passwordHash) && !/^\$2[aby]\$\d{2}\$/.test(passwordHash)) {
      const oldPassword = stringValue(record, "password");
      if (process.env.LEGACY_USERS_CONTAIN_PLAINTEXT_PASSWORDS === "true" && oldPassword.length >= 12) {
        passwordHash = await hashLegacyPlaintext(oldPassword);
      } else {
        console.warn(`Skipped legacy user ${email}: supported password hash required (or explicitly enable LEGACY_USERS_CONTAIN_PLAINTEXT_PASSWORDS for one-time conversion).`);
        continue;
      }
    }
    const requestedRole = stringValue(record, "role").toLowerCase();
    const role = ["broker", "reviewer", "user"].includes(requestedRole) ? requestedRole : requestedRole === "admin" && process.env.ALLOW_LEGACY_ADMIN_IMPORT === "true" ? "admin" : "user";
    const result = await db.insert(schema.users).values({ email, name, passwordHash, role }).onConflictDoNothing({ target: schema.users.email }).returning({ id: schema.users.id });
    if (result.length) importedUsers += 1;
  }

  const legacyListings = await readOptionalJson("data/listings.json", "listings");
  let importedListings = 0;
  for (const record of legacyListings) {
    const companyName = stringValue(record, "companyName", "company_name", "name", "legalName", "legal_name") || "Legacy carrier";
    const mcNumber = cleanNumber(stringValue(record, "mcNumber", "mc_number", "mc", "docketNumber", "docket_number"), 8);
    const dotNumber = cleanNumber(stringValue(record, "dotNumber", "dot_number", "usdot", "usdOTNumber", "dot"), 9);
    const priceCents = moneyCents(record);
    if (!mcNumber || !dotNumber || !priceCents) {
      console.warn(`Skipped legacy listing ${companyName}: a valid MC, USDOT, and positive asking price are required.`);
      continue;
    }
    const rawId = stringValue(record, "_id", "id");
    const slug = safeSlug(stringValue(record, "slug") || `${companyName}-${mcNumber}`);
    const rawType = stringValue(record, "authorityType", "authority_type", "type").toLowerCase();
    const authorityType = rawType.includes("broker") ? "Broker" : rawType.includes("property") ? "Property" : "Carrier";
    const numericAge = Number(record.authorityAgeMonths ?? record.authority_age_months ?? (Number(record.authorityAgeYears ?? record.authority_age_years) * 12) ?? 0);
    const stateValue = stringValue(record, "state", "stateCode").toUpperCase();
    const legacyStatus = stringValue(record, "status").toLowerCase();
    const status = ["available", "reserved", "sold"].includes(legacyStatus) ? legacyStatus : "available";
    const reservationExpiresAt = status === "reserved" ? new Date(Date.now() + 15 * 60 * 1000) : null;
    const listingValues = {
      slug,
      ownerUserId: null,
      companyName,
      title: stringValue(record, "title") || `${companyName} · MC ${mcNumber}`,
      description: stringValue(record, "description", "details") || "Imported legacy authority listing. Confirm every carrier and transfer detail directly before a transaction.",
      mcNumber,
      dotNumber,
      authorityType,
      status,
      verificationStatus: "pending",
      verificationNote: "Imported legacy record — live FMCSA review required before any transaction",
      authorityAgeMonths: Number.isFinite(numericAge) ? Math.max(0, Math.round(numericAge)) : 0,
      safetyRating: "Not yet verified",
      powerUnits: 0,
      drivers: 0,
      insuranceActive: false,
      outOfService: false,
      state: /^[A-Z]{2}$/.test(stateValue) ? stateValue : "US",
      region: stringValue(record, "region", "city", "location") || "United States",
      priceCents,
      featured: false,
      boostTier: null,
      boostExpiresAt: null,
      reservationExpiresAt,
      isDemo: false,
      updatedAt: new Date(),
    };
    const [existing] = await db.select({ id: schema.listings.id, slug: schema.listings.slug })
      .from(schema.listings)
      .where(or(eq(schema.listings.slug, slug), eq(schema.listings.mcNumber, mcNumber), eq(schema.listings.dotNumber, dotNumber)))
      .limit(1);
    let listingId;
    if (existing) {
      const [updated] = await db.update(schema.listings).set(listingValues).where(eq(schema.listings.id, existing.id)).returning({ id: schema.listings.id });
      listingId = updated.id;
    } else {
      const [created] = await db.insert(schema.listings).values(listingValues).returning({ id: schema.listings.id });
      listingId = created.id;
    }
    if (rawId) importedListingIds.set(rawId, listingId);
    importedListingIds.set(slug, listingId);
    importedListingIds.set(mcNumber, listingId);
    importedListingIds.set(dotNumber, listingId);
    importedListings += 1;
  }

  const legacyRequests = await readOptionalJson("data/requests.json", "requests");
  let importedRequests = 0;
  const allListings = await db.select({ id: schema.listings.id, slug: schema.listings.slug, mcNumber: schema.listings.mcNumber, dotNumber: schema.listings.dotNumber }).from(schema.listings);
  const listingIndex = new Map();
  for (const listing of allListings) {
    listingIndex.set(listing.id, listing.id);
    listingIndex.set(listing.slug, listing.id);
    listingIndex.set(listing.mcNumber, listing.id);
    listingIndex.set(listing.dotNumber, listing.id);
  }
  const allUsers = await db.select({ id: schema.users.id, email: schema.users.email }).from(schema.users);
  const userIndex = new Map(allUsers.map((user) => [user.email.toLowerCase(), user.id]));
  for (const record of legacyRequests) {
    const legacyId = `legacy:${stringValue(record, "_id", "id") || createHash("sha256").update(JSON.stringify(record)).digest("hex")}`;
    const reference = stringValue(record, "listingId", "listing_id", "listing", "authorityId", "authority_id");
    const mcNumber = cleanNumber(stringValue(record, "mcNumber", "mc_number", "mc"), 8);
    const dotNumber = cleanNumber(stringValue(record, "dotNumber", "dot_number", "usdot", "dot"), 9);
    const listingId = importedListingIds.get(reference) || listingIndex.get(reference) || listingIndex.get(mcNumber) || listingIndex.get(dotNumber);
    const buyerEmail = stringValue(record, "buyerEmail", "buyer_email", "email").toLowerCase();
    const buyerName = stringValue(record, "buyerName", "buyer_name", "name") || (buyerEmail ? buyerEmail.split("@")[0] : "Legacy buyer");
    const rawAmountCents = Number(record.offerAmountCents ?? record.offer_amount_cents ?? record.amountCents);
    const offerAmountCents = Number.isFinite(rawAmountCents) && rawAmountCents > 0 ? Math.round(rawAmountCents) : moneyCents({ price: record.offer ?? record.amount ?? record.price });
    if (!listingId || !buyerEmail.includes("@") || !offerAmountCents) {
      console.warn(`Skipped legacy request ${legacyId}: matching listing, buyer email, and positive offer required.`);
      continue;
    }
    const requestedStatus = stringValue(record, "status").toLowerCase();
    const status = ["pending", "accepted", "declined", "withdrawn"].includes(requestedStatus) ? requestedStatus : "pending";
    const [created] = await db.insert(schema.requests).values({
      legacyId,
      listingId,
      userId: userIndex.get(buyerEmail) ?? null,
      buyerName,
      buyerEmail,
      offerAmountCents,
      message: stringValue(record, "message", "note"),
      reserveRequested: false,
      status,
    }).onConflictDoNothing({ target: schema.requests.legacyId }).returning({ id: schema.requests.id });
    if (created) importedRequests += 1;
  }

  for (const listing of previewListings) {
    await db.insert(schema.listings).values(listing).onConflictDoUpdate({
      target: schema.listings.slug,
      set: {
        companyName: listing.companyName,
        title: listing.title,
        description: listing.description,
        mcNumber: listing.mcNumber,
        dotNumber: listing.dotNumber,
        authorityType: listing.authorityType,
        status: "available",
        verificationStatus: "pending",
        verificationNote: listing.verificationNote,
        authorityAgeMonths: listing.authorityAgeMonths,
        safetyRating: listing.safetyRating,
        powerUnits: listing.powerUnits,
        drivers: listing.drivers,
        insuranceActive: listing.insuranceActive,
        outOfService: listing.outOfService,
        state: listing.state,
        region: listing.region,
        priceCents: listing.priceCents,
        featured: false,
        boostTier: null,
        boostExpiresAt: null,
        reservationExpiresAt: null,
        isDemo: true,
        updatedAt: new Date(),
      },
    });
  }

  console.info(`Legacy JSON import complete: ${importedUsers} new users, ${importedListings} listings, ${importedRequests} requests. Seeded ${previewListings.length} illustrative preview listings.`);
  if (process.env.ALLOW_LEGACY_ADMIN_IMPORT !== "true") console.info("Legacy admin roles are not imported by default; bootstrap the first administrator through /api/auth using the configured BOOTSTRAP_ADMIN_* variables.");
} finally {
  await pool.end();
}
