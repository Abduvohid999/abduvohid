import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { promisify } from "node:util";
import mongoose from "mongoose";
import type { NextRequest } from "next/server";
import { connectToDatabase } from "@/db";
import { User, type UserRole } from "@/db/schema";

const scrypt = promisify(scryptCallback);
const sessionCookieName = "weundy_session";
const sessionSeconds = 60 * 60 * 24 * 7;

type SessionPayload = { sub: string; exp: number };
export type SafeUser = { id: string; email: string; name: string; role: UserRole };

function getSessionSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET must be set to a random value of at least 32 characters before authentication is enabled.");
  }
  return secret;
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const key = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt$${salt}$${key.toString("hex")}`;
}

export async function verifyPassword(password: string, encoded: string) {
  if (/^\$2[aby]\$\d{2}\$/.test(encoded)) return bcrypt.compare(password, encoded.replace(/^\$2y\$/, "$2b$"));
  const [algorithm, salt, savedKey] = encoded.split("$");
  if (algorithm !== "scrypt" || !salt || !savedKey || !/^[a-f0-9]{128}$/i.test(savedKey)) return false;
  const actual = (await scrypt(password, salt, 64)) as Buffer;
  const expected = Buffer.from(savedKey, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function createSessionToken(userId: string) {
  const payload: SessionPayload = { sub: userId, exp: Math.floor(Date.now() / 1000) + sessionSeconds };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", getSessionSecret()).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

function verifySessionToken(token: string | undefined): SessionPayload | null {
  if (!token) return null;
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;
  try {
    const expected = createHmac("sha256", getSessionSecret()).update(encoded).digest();
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SessionPayload;
    if (typeof payload.sub !== "string" || typeof payload.exp !== "number" || payload.exp <= Date.now() / 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function getAuthenticatedUser(request: NextRequest): Promise<SafeUser | null> {
  const payload = verifySessionToken(request.cookies.get(sessionCookieName)?.value);
  if (!payload || !mongoose.Types.ObjectId.isValid(payload.sub)) return null;
  await connectToDatabase();
  const user = await User.findById(payload.sub).select("_id email name role").lean<{ _id: mongoose.Types.ObjectId; email: string; name: string; role: UserRole } | null>();
  if (!user) return null;
  return { id: String(user._id), email: user.email, name: user.name, role: user.role };
}

export async function setSessionCookie(userId: string) {
  const { cookies } = await import("next/headers");
  const cookieStore = await cookies();
  cookieStore.set(sessionCookieName, createSessionToken(userId), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: sessionSeconds,
  });
}

export async function clearSessionCookie() {
  const { cookies } = await import("next/headers");
  const cookieStore = await cookies();
  cookieStore.set(sessionCookieName, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}
