import { connectToDatabase } from "@/db";
import { RateLimit } from "@/db/schema";

export async function checkRateLimit(scope: string, identity: string, limit: number, windowMs: number) {
  await connectToDatabase();
  const key = `${scope}:${identity.slice(0, 180)}`;
  const now = new Date();
  const windowCutoff = new Date(now.getTime() - windowMs);
  const existing = await RateLimit.findOne({ key }).lean<{ key: string; count: number; windowStartedAt: Date } | null>();
  let bucket: { count: number; windowStartedAt: Date } | null;
  if (!existing || new Date(existing.windowStartedAt).getTime() <= windowCutoff.getTime()) {
    bucket = await RateLimit.findOneAndUpdate(
      { key },
      { $set: { count: 1, windowStartedAt: now } },
      { upsert: true, new: true }
    )
      .select("count windowStartedAt")
      .lean<{ count: number; windowStartedAt: Date } | null>();
  } else {
    bucket = await RateLimit.findOneAndUpdate({ key }, { $inc: { count: 1 } }, { new: true })
      .select("count windowStartedAt")
      .lean<{ count: number; windowStartedAt: Date } | null>();
  }
  const count = bucket?.count ?? limit + 1;
  const windowStartedAt = bucket?.windowStartedAt ? new Date(bucket.windowStartedAt) : now;
  const allowed = count <= limit;
  const resetAt = windowStartedAt.getTime() + windowMs;
  return {
    allowed,
    remaining: Math.max(0, limit - count),
    retryAfterSeconds: Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)),
  };
}

export function requestIdentity(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "unknown";
}
