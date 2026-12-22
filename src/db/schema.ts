import mongoose, { Schema, type InferSchemaType } from "mongoose";

export const USER_ROLES = ["admin", "broker", "reviewer", "user"] as const;
export const AUTHORITY_TYPES = ["Broker", "Carrier", "Property"] as const;
export const LISTING_STATUSES = ["available", "reserved", "sold"] as const;
export const VERIFICATION_STATUSES = ["verified", "pending", "flagged", "offline"] as const;
export const REQUEST_STATUSES = ["pending", "accepted", "declined", "withdrawn"] as const;
export const BOOST_STATUSES = ["pending", "paid", "failed", "canceled", "refunded"] as const;

export type UserRole = (typeof USER_ROLES)[number];
export type AuthorityType = (typeof AUTHORITY_TYPES)[number];
export type ListingStatus = (typeof LISTING_STATUSES)[number];
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export type BoostStatus = (typeof BOOST_STATUSES)[number];

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: USER_ROLES, required: true, default: "user" },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const listingSchema = new Schema(
  {
    slug: { type: String, required: true, unique: true, trim: true },
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    companyName: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    description: { type: String, required: true, default: "" },
    mcNumber: { type: String, required: true, unique: true, trim: true },
    dotNumber: { type: String, required: true, unique: true, trim: true },
    authorityType: { type: String, enum: AUTHORITY_TYPES, required: true, default: "Carrier" },
    status: { type: String, enum: LISTING_STATUSES, required: true, default: "available", index: true },
    verificationStatus: {
      type: String,
      enum: VERIFICATION_STATUSES,
      required: true,
      default: "pending",
    },
    verificationNote: { type: String, required: true, default: "Awaiting a live FMCSA check" },
    authorityAgeMonths: { type: Number, required: true, default: 0 },
    authorityGrantedAt: { type: Date, default: null },
    safetyRating: { type: String, required: true, default: "Not rated" },
    powerUnits: { type: Number, required: true, default: 0 },
    drivers: { type: Number, required: true, default: 0 },
    insuranceActive: { type: Boolean, required: true, default: false },
    outOfService: { type: Boolean, required: true, default: false },
    state: { type: String, required: true, default: "US", trim: true },
    region: { type: String, required: true, default: "United States", trim: true },
    priceCents: { type: Number, required: true, index: true },
    featured: { type: Boolean, required: true, default: false, index: true },
    boostTier: { type: String, default: null },
    boostExpiresAt: { type: Date, default: null },
    reservationExpiresAt: { type: Date, default: null },
    isDemo: { type: Boolean, required: true, default: false },
  },
  { timestamps: true }
);
listingSchema.index({ featured: -1, createdAt: -1 });

const requestSchema = new Schema(
  {
    legacyId: { type: String, unique: true, sparse: true },
    listingId: { type: Schema.Types.ObjectId, ref: "Listing", required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    buyerName: { type: String, required: true, trim: true },
    buyerEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    offerAmountCents: { type: Number, required: true },
    message: { type: String, required: true, default: "" },
    reserveRequested: { type: Boolean, required: true, default: false },
    status: { type: String, enum: REQUEST_STATUSES, required: true, default: "pending" },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

const boostOrderSchema = new Schema(
  {
    listingId: { type: Schema.Types.ObjectId, ref: "Listing", required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    tier: { type: String, required: true },
    amountCents: { type: Number, required: true },
    status: { type: String, enum: BOOST_STATUSES, required: true, default: "pending" },
    paymentIntentId: { type: String, unique: true, sparse: true },
    idempotencyKey: { type: String, required: true, unique: true },
    invoiceNumber: { type: String, required: true, unique: true },
    receiptUrl: { type: String, default: null },
    metadata: { type: Schema.Types.Mixed, required: true, default: {} },
    paidAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

const fmcsaCacheSchema = new Schema(
  {
    lookupKey: { type: String, required: true, unique: true },
    inputType: { type: String, required: true },
    normalizedNumber: { type: String, required: true },
    verificationStatus: { type: String, enum: VERIFICATION_STATUSES, required: true },
    snapshot: { type: Schema.Types.Mixed, required: true, default: {} },
    fetchedAt: { type: Date, required: true, default: () => new Date() },
    expiresAt: { type: Date, required: true, index: true },
    lastError: { type: String, default: null },
  },
  { timestamps: false }
);

const auditLogSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    actorLabel: { type: String, required: true, default: "system" },
    action: { type: String, required: true },
    entity: { type: String, required: true },
    entityId: { type: String, required: true },
    details: { type: Schema.Types.Mixed, required: true, default: {} },
    ipAddress: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
auditLogSchema.index({ entity: 1, entityId: 1 });
auditLogSchema.index({ createdAt: -1 });

const rateLimitSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    windowStartedAt: { type: Date, required: true, default: () => new Date() },
    count: { type: Number, required: true, default: 0 },
  },
  { timestamps: true }
);

export const User = mongoose.models.User || mongoose.model("User", userSchema);
export const Listing = mongoose.models.Listing || mongoose.model("Listing", listingSchema);
export const Request = mongoose.models.Request || mongoose.model("Request", requestSchema);
export const BoostOrder = mongoose.models.BoostOrder || mongoose.model("BoostOrder", boostOrderSchema);
export const FmcsaCache = mongoose.models.FmcsaCache || mongoose.model("FmcsaCache", fmcsaCacheSchema);
export const AuditLog = mongoose.models.AuditLog || mongoose.model("AuditLog", auditLogSchema);
export const RateLimit = mongoose.models.RateLimit || mongoose.model("RateLimit", rateLimitSchema);

export type UserDoc = InferSchemaType<typeof userSchema> & { _id: mongoose.Types.ObjectId };
export type ListingDoc = InferSchemaType<typeof listingSchema> & { _id: mongoose.Types.ObjectId };
export type MarketRequestDoc = InferSchemaType<typeof requestSchema> & { _id: mongoose.Types.ObjectId };
export type BoostOrderDoc = InferSchemaType<typeof boostOrderSchema> & { _id: mongoose.Types.ObjectId };
export type FmcsaCacheDoc = InferSchemaType<typeof fmcsaCacheSchema> & { _id: mongoose.Types.ObjectId };
export type AuditLogDoc = InferSchemaType<typeof auditLogSchema> & { _id: mongoose.Types.ObjectId };
export type RateLimitDoc = InferSchemaType<typeof rateLimitSchema> & { _id: mongoose.Types.ObjectId };