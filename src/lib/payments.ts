import Stripe from "stripe";

export const boostTiers = {
  spotlight: { key: "spotlight", name: "Spotlight 24h", priceCents: 3900, durationDays: 1, description: "A bright, short-run placement for a timely deal." },
  topRow: { key: "topRow", name: "Top Row 7d", priceCents: 12900, durationDays: 7, description: "Pin your authority at the front of the marketplace for a week." },
  verifiedHero: { key: "verifiedHero", name: "Verified Hero 30d", priceCents: 34900, durationDays: 30, description: "A month of premium placement for live-verified authority." },
} as const;

export type BoostTierKey = keyof typeof boostTiers;

export function isBoostTier(value: string): value is BoostTierKey {
  return Object.prototype.hasOwnProperty.call(boostTiers, value);
}

export function getStripeClient() {
  const secret = process.env.STRIPE_SECRET_KEY;
  return secret ? new Stripe(secret) : null;
}

export function makeInvoiceNumber() {
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
  return `WYD-${date}-${suffix}`;
}
