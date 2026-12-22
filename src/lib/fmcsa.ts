import { connectToDatabase } from "@/db";
import { FmcsaCache, type VerificationStatus } from "@/db/schema";

export type LookupType = "mc" | "dot";
export type CarrierSnapshot = {
  lookupType: LookupType; lookupNumber: string; verificationStatus: VerificationStatus; source: "FMCSA QCMobile" | "unavailable";
  checkedAt: string; carrierName: string | null; legalName: string | null; dotNumber: string | null; mcNumber: string | null;
  operatingStatus: string | null; authorityStatus: string | null; authorityAgeMonths: number | null; safetyRating: string | null;
  powerUnits: number | null; drivers: number | null; insuranceOnFile: boolean | null; bipdInsuranceOnFile: boolean | null;
  outOfService: boolean | null; outOfServiceRate: number | null; notes: string[];
};

export class InvalidCarrierNumberError extends Error {
  constructor(message: string) { super(message); this.name = "InvalidCarrierNumberError"; }
}

export function normalizeCarrierNumber(raw: string, type: LookupType): string {
  const value = raw.trim().toUpperCase().replace(/[\s-]/g, "");
  const withoutPrefix = type === "mc" ? value.replace(/^(MC|MX)/, "") : value.replace(/^(USDOT|DOT)/, "");
  const maxDigits = type === "mc" ? 8 : 9;
  if (!new RegExp(`^\\d{1,${maxDigits}}$`).test(withoutPrefix) || /^0+$/.test(withoutPrefix)) {
    throw new InvalidCarrierNumberError(type === "mc" ? "Enter a valid MC number (1–8 digits)." : "Enter a valid USDOT number (1–9 digits).");
  }
  return String(Number(withoutPrefix));
}

function asText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value).trim() || null;
  return null;
}

function findValue(value: unknown, aliases: string[]): unknown {
  const target = new Set(aliases.map((name) => name.toLowerCase().replace(/[^a-z0-9]/g, "")));
  if (Array.isArray(value)) {
    for (const item of value) { const found = findValue(item, aliases); if (found !== undefined && found !== null) return found; }
    return undefined;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const [key, child] of Object.entries(record)) {
      if (target.has(key.toLowerCase().replace(/[^a-z0-9]/g, "")) && child !== undefined && child !== null) return child;
    }
    for (const child of Object.values(record)) { const found = findValue(child, aliases); if (found !== undefined && found !== null) return found; }
  }
  return undefined;
}

function unwrap(data: unknown): unknown {
  if (!data || typeof data !== "object") return data;
  const record = data as Record<string, unknown>;
  const content = record.content;
  if (Array.isArray(content)) return content[0] ?? null;
  return content ?? data;
}

function toBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  const text = asText(value)?.toLowerCase();
  if (!text) return null;
  if (["y", "yes", "true", "1", "active", "on file", "authorized", "a"].includes(text)) return true;
  if (["n", "no", "false", "0", "inactive", "not on file", "not authorized", "revoked", "out of service"].includes(text)) return false;
  return null;
}

function parseMonths(value: unknown): number | null {
  const raw = asText(value);
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime()) || date.getTime() > Date.now()) return null;
  return Math.max(0, (new Date().getUTCFullYear() - date.getUTCFullYear()) * 12 + new Date().getUTCMonth() - date.getUTCMonth());
}

function parseNumber(value: unknown): number | null {
  const text = asText(value)?.replace(/,/g, "");
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

async function wait(milliseconds: number) { return new Promise((resolve) => setTimeout(resolve, milliseconds)); }

async function fetchJson(url: string): Promise<{ response: Response; data: unknown }> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "WeundyAuthorityMarketplace/1.0" }, signal: AbortSignal.timeout(9000), cache: "no-store" });
      if (response.ok) return { response, data: await response.json() };
      if (response.status < 500 && response.status !== 429 && response.status !== 408) return { response, data: await response.json().catch(() => null) };
      lastError = new Error(`FMCSA returned HTTP ${response.status}`);
    } catch (error) { lastError = error; }
    if (attempt < 2) await wait(250 * 2 ** attempt + Math.floor(Math.random() * 100));
  }
  throw lastError instanceof Error ? lastError : new Error("FMCSA request failed after retries.");
}

function makeOfflineSnapshot(type: LookupType, number: string, note: string): CarrierSnapshot {
  return { lookupType: type, lookupNumber: number, verificationStatus: "offline", source: "unavailable", checkedAt: new Date().toISOString(), carrierName: null, legalName: null, dotNumber: type === "dot" ? number : null, mcNumber: type === "mc" ? number : null, operatingStatus: null, authorityStatus: null, authorityAgeMonths: null, safetyRating: null, powerUnits: null, drivers: null, insuranceOnFile: null, bipdInsuranceOnFile: null, outOfService: null, outOfServiceRate: null, notes: [note] };
}

function buildSnapshot(type: LookupType, number: string, carrier: unknown, authority: unknown, oos: unknown): CarrierSnapshot {
  const merged = { carrier, authority, oos };
  const legalName = asText(findValue(merged, ["legalName", "legalBusinessName", "companyName"]));
  const carrierName = asText(findValue(merged, ["dbaName", "doingBusinessAs", "carrierName"])) || legalName;
  const dotNumber = asText(findValue(merged, ["dotNumber", "usdotNumber", "dot"]));
  const mcNumber = asText(findValue(merged, ["docketNumber", "mcNumber", "mc"]));
  const operatingStatus = asText(findValue(merged, ["usdotStatus", "operatingStatus", "status"]));
  const authorityStatus = asText(findValue(merged, ["allowedToOperate", "commonAuthorityStatus", "brokerAuthorityStatus", "authorityStatus"]));
  const bipdInsuranceOnFile = toBoolean(findValue(merged, ["bipdInsuranceOnFile", "bipdInsurance", "insuranceOnFile"]));
  const insuranceIndicator = toBoolean(findValue(merged, ["insuranceOnFile", "bipdInsuranceOnFile", "bipdInsurance"]));
  const outOfService = toBoolean(findValue(merged, ["outOfService", "oosStatus", "isOutOfService"]));
  const safetyRating = asText(findValue(merged, ["safetyRating", "rating"]));
  const authorityDate = findValue(merged, ["originalAuthGrantDate", "authorityGrantDate", "grantDate", "originalGrantDate", "addDate", "firstDate"]);
  const isOperating = toBoolean(operatingStatus) ?? /\bactive\b/i.test(operatingStatus ?? "");
  const isAuthorized = toBoolean(authorityStatus) ?? /\b(active|authorized|granted|approved)\b/i.test(authorityStatus ?? "");
  const ratingIsUnsafe = /unsatisfactory|unfit|revoked/i.test(safetyRating ?? "");
  const identityFound = Boolean(legalName || carrierName || dotNumber || mcNumber);
  const notes: string[] = [];
  let verificationStatus: VerificationStatus = "pending";
  if (!identityFound) { verificationStatus = "flagged"; notes.push("FMCSA returned no matching carrier record for this number."); }
  else if (isOperating === false || isAuthorized === false || outOfService === true || ratingIsUnsafe) {
    verificationStatus = "flagged";
    if (isOperating === false) notes.push("USDOT operating status is not active.");
    if (isAuthorized === false) notes.push("Operating authority is not active or is not authorized.");
    if (outOfService === true) notes.push("An out-of-service indicator was returned.");
    if (ratingIsUnsafe) notes.push("Safety rating requires immediate manual review.");
  } else if (isOperating === true && isAuthorized === true && bipdInsuranceOnFile !== false) {
    verificationStatus = "verified";
    notes.push("Carrier identity and active authority indicators matched the FMCSA response.");
  } else { notes.push("A matching record was returned, but one or more authority indicators need follow-up."); }
  return { lookupType: type, lookupNumber: number, verificationStatus, source: "FMCSA QCMobile", checkedAt: new Date().toISOString(), carrierName, legalName, dotNumber, mcNumber, operatingStatus, authorityStatus, authorityAgeMonths: parseMonths(authorityDate), safetyRating, powerUnits: parseNumber(findValue(merged, ["powerUnits", "totalPowerUnits", "powerUnitCount"])), drivers: parseNumber(findValue(merged, ["totalDrivers", "drivers", "driverCount"])), insuranceOnFile: insuranceIndicator, bipdInsuranceOnFile, outOfService, outOfServiceRate: parseNumber(findValue(merged, ["vehicleOosRate", "driverOosRate", "oosRate"])), notes };
}

async function fetchCarrier(type: LookupType, number: string): Promise<CarrierSnapshot> {
  const webKey = process.env.FMCSA_WEB_KEY || process.env.FMCSA_API_KEY;
  if (!webKey) return makeOfflineSnapshot(type, number, "FMCSA WebKey is not configured. Set FMCSA_WEB_KEY to enable live verification.");
  const root = "https://mobile.fmcsa.dot.gov/qc/services";
  const path = type === "dot" ? `/carriers/${number}` : `/carriers/docket-number/${number}`;
  const query = `webKey=${encodeURIComponent(webKey)}`;
  const primary = await fetchJson(`${root}${path}?${query}`);
  if (primary.response.status === 404) { const snapshot = makeOfflineSnapshot(type, number, "FMCSA returned no matching carrier record."); snapshot.verificationStatus = "flagged"; snapshot.source = "FMCSA QCMobile"; return snapshot; }
  if (!primary.response.ok) throw new Error(`FMCSA lookup returned HTTP ${primary.response.status}.`);
  const carrier = unwrap(primary.data);
  const [authorityResult, oosResult] = await Promise.allSettled([fetchJson(`${root}${path}/authority?${query}`), fetchJson(`${root}${path}/oos?${query}`)]);
  const authority = authorityResult.status === "fulfilled" && authorityResult.value.response.ok ? unwrap(authorityResult.value.data) : null;
  const oos = oosResult.status === "fulfilled" && oosResult.value.response.ok ? unwrap(oosResult.value.data) : null;
  return buildSnapshot(type, number, carrier, authority, oos);
}

function ttlFor(status: VerificationStatus) {
  if (status === "verified" || status === "flagged") return 12 * 60 * 60 * 1000;
  if (status === "pending") return 15 * 60 * 1000;
  return 2 * 60 * 1000;
}

export async function verifyCarrier(rawNumber: string, type: LookupType, forceRefresh = false): Promise<CarrierSnapshot> {
  const number = normalizeCarrierNumber(rawNumber, type);
  const lookupKey = `${type}:${number}`;
  await connectToDatabase();
  if (!forceRefresh) {
    const cached = await FmcsaCache.findOne({ lookupKey }).lean<{ expiresAt: Date; snapshot: CarrierSnapshot } | null>();
    if (cached && new Date(cached.expiresAt).getTime() > Date.now()) return cached.snapshot;
  }
  let snapshot: CarrierSnapshot;
  try { snapshot = await fetchCarrier(type, number); }
  catch (error) { snapshot = makeOfflineSnapshot(type, number, error instanceof Error ? error.message : "FMCSA is temporarily unavailable."); }
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlFor(snapshot.verificationStatus));
  const lastError = snapshot.source === "unavailable" ? snapshot.notes[0] ?? null : null;
  await FmcsaCache.findOneAndUpdate({ lookupKey }, { $set: { lookupKey, inputType: type, normalizedNumber: number, verificationStatus: snapshot.verificationStatus, snapshot, fetchedAt: now, expiresAt, lastError } }, { upsert: true });
  return snapshot;
}
