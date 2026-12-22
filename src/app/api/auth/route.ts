import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectToDatabase } from "@/lib/db";
import { User } from "@/models/User";
import { AuditLog } from "@/models/AuditLog";
import {
  clearSessionCookie,
  getAuthenticatedUser,
  hashPassword,
  setSessionCookie,
  verifyPassword,
} from "@/lib/auth";
import { checkRateLimit, requestIdentity } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const credentialsSchema = z.object({
  action: z.enum(["register", "login", "bootstrap"]),
  name: z.string().trim().min(2).max(100).optional(),
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(128),
  brokerInviteCode: z.string().max(200).optional(),
});

function safeUser(user: { id: string; email: string; name: string; role: string }) {
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

function toObjectIdOrNull(value: unknown): mongoose.Types.ObjectId | null {
  const str = String(value ?? "");
  return mongoose.Types.ObjectId.isValid(str) ? new mongoose.Types.ObjectId(str) : null;
}

function getMongoErrorCode(error: unknown): number | string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const err = error as { code?: number | string; cause?: { code?: number | string } };
  return err.code ?? err.cause?.code;
}

export async function GET(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser(request);
    return NextResponse.json({ user });
  } catch (error) {
    console.error("Session lookup failed:", error);
    return NextResponse.json(
      { user: null, error: "Authentication storage is temporarily unavailable." },
      { status: 503 }
    );
  }
}

export async function POST(request: NextRequest) {
  const identity = requestIdentity(request);
  try {
    const limit = await checkRateLimit("auth", identity, 10, 15 * 60 * 1000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many authentication attempts. Please wait and try again." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }

    const parsed = credentialsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid authentication details." },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const email = input.email.toLowerCase();

    await connectToDatabase();

    if (input.action === "register") {
      if (!input.name) {
        return NextResponse.json({ error: "Name is required to create an account." }, { status: 400 });
      }
      const configuredInvite = process.env.BROKER_SIGNUP_CODE;
      if (input.brokerInviteCode && (!configuredInvite || input.brokerInviteCode !== configuredInvite)) {
        return NextResponse.json({ error: "The broker invitation code is invalid." }, { status: 403 });
      }

      const role = input.brokerInviteCode && configuredInvite ? "broker" : "user";
      const passwordHash = await hashPassword(input.password);

      const createdDoc = await User.create({
        email,
        name: input.name,
        passwordHash,
        role,
      });

      const created = {
        id: String(createdDoc._id),
        email: createdDoc.email,
        name: createdDoc.name,
        role: createdDoc.role,
      };

      await AuditLog.create({
        userId: createdDoc._id,
        actorLabel: created.email,
        action: "account.registered",
        entity: "user",
        entityId: created.id,
        details: { role: created.role },
        ipAddress: identity,
      });

      await setSessionCookie(created.id);
      return NextResponse.json({ user: safeUser(created) }, { status: 201 });
    }

    if (input.action === "bootstrap") {
      const configuredEmail = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
      const configuredPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD;
      if (!configuredEmail || !configuredPassword || configuredPassword.length < 12) {
        return NextResponse.json(
          {
            error:
              "Admin bootstrap is not configured. Set BOOTSTRAP_ADMIN_EMAIL and a BOOTSTRAP_ADMIN_PASSWORD of at least 12 characters, then restart the server.",
          },
          { status: 503 }
        );
      }
      if (email !== configuredEmail || input.password !== configuredPassword) {
        return NextResponse.json(
          { error: "The bootstrap credentials do not match the configured one-time administrator credentials." },
          { status: 401 }
        );
      }
      if (!input.name) {
        return NextResponse.json({ error: "Name is required for the first administrator." }, { status: 400 });
      }

      const existingAdmin = await User.findOne({ role: "admin" }).select("_id").lean();
      if (existingAdmin) {
        return NextResponse.json(
          { error: "An administrator already exists. Bootstrap is permanently closed." },
          { status: 409 }
        );
      }

      const passwordHash = await hashPassword(configuredPassword);

      // Unique partial index tavsiya etiladi: { role: 1 }, { unique: true, partialFilterExpression: { role: "admin" } }
      const adminDoc = await User.findOneAndUpdate(
        { email: configuredEmail },
        {
          $setOnInsert: {
            email: configuredEmail,
            name: input.name,
            passwordHash,
            role: "admin",
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      if (adminDoc.role !== "admin") {
        adminDoc.name = input.name;
        adminDoc.passwordHash = passwordHash;
        adminDoc.role = "admin";
        await adminDoc.save();
      }

      const adminId = String(adminDoc._id);
      await AuditLog.create({
        userId: adminDoc._id,
        actorLabel: adminDoc.email,
        action: "admin.bootstrapped",
        entity: "user",
        entityId: adminId,
        details: { source: "environment bootstrap" },
        ipAddress: identity,
      });

      await setSessionCookie(adminId);
      return NextResponse.json(
        { user: safeUser({ id: adminId, email: adminDoc.email, name: adminDoc.name, role: adminDoc.role }) },
        { status: 201 }
      );
    }

    const existing = await User.findOne({ email }).lean();
    if (!existing || !(await verifyPassword(input.password, existing.passwordHash))) {
      return NextResponse.json({ error: "Email or password is incorrect." }, { status: 401 });
    }

    const upgradedHash = /^\$2[aby]\$/.test(existing.passwordHash)
      ? await hashPassword(input.password)
      : existing.passwordHash;

    await User.updateOne(
      { _id: existing._id },
      { $set: { lastLoginAt: new Date(), passwordHash: upgradedHash } }
    );

    const existingId = String(existing._id);
    await AuditLog.create({
      userId: existing._id,
      actorLabel: existing.email,
      action: "account.login",
      entity: "user",
      entityId: existingId,
      details: {},
      ipAddress: identity,
    });

    await setSessionCookie(existingId);
    return NextResponse.json({
      user: safeUser({ id: existingId, email: existing.email, name: existing.name, role: existing.role }),
    });
  } catch (error) {
    if (getMongoErrorCode(error) === 11000) {
      return NextResponse.json({ error: "An account with this email already exists." }, { status: 409 });
    }
    console.error("Authentication request failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Authentication service unavailable." },
      { status: 503 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser(request);
    if (user) {
      await connectToDatabase();
      await AuditLog.create({
        userId: toObjectIdOrNull(user.id),
        actorLabel: user.email,
        action: "account.logout",
        entity: "user",
        entityId: String(user.id),
        details: {},
      });
    }
    await clearSessionCookie();
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Sign out failed:", error);
    return NextResponse.json({ error: "Unable to sign out right now." }, { status: 503 });
  }
}