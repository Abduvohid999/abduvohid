import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectToDatabase } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

const objectIdSchema = z
  .string()
  .trim()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), {
    message: "Invalid user ID.",
  });

const roleChangeSchema = z.object({
  userId: objectIdSchema,
  role: z.enum(["user", "broker", "reviewer"]),
});

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ["user", "broker", "reviewer", "admin"], default: "user" },
  },
  { timestamps: true }
);

const auditLogSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    actorLabel: { type: String, required: true },
    action: { type: String, required: true },
    entity: { type: String, required: true },
    entityId: { type: String, required: true },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
    ipAddress: { type: String, default: null },
  },
  { timestamps: true }
);

const User = mongoose.models.User || mongoose.model("User", userSchema);
const AuditLog = mongoose.models.AuditLog || mongoose.model("AuditLog", auditLogSchema);

function getClientIp(request: NextRequest): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (!forwarded) return null;
  const first = forwarded.split(",")[0]?.trim();
  return first || null;
}

export async function GET(request: NextRequest) {
  const admin = await getAuthenticatedUser(request);
  if (!admin || admin.role !== "admin") {
    return NextResponse.json({ error: "Administrator access is required." }, { status: 403 });
  }

  try {
    await connectToDatabase();
    const docs = await User.find({}, { email: 1, name: 1, role: 1, createdAt: 1 })
      .sort({ createdAt: 1 })
      .lean();

    const team = docs.map((doc) => ({
      id: String(doc._id),
      email: doc.email,
      name: doc.name,
      role: doc.role,
      createdAt: doc.createdAt,
    }));

    return NextResponse.json({ users: team });
  } catch (error) {
    console.error("Admin user list failed:", error);
    return NextResponse.json({ error: "Unable to retrieve team members." }, { status: 503 });
  }
}

export async function PATCH(request: NextRequest) {
  const admin = await getAuthenticatedUser(request);
  if (!admin || admin.role !== "admin") {
    return NextResponse.json({ error: "Administrator access is required." }, { status: 403 });
  }

  try {
    const rawBody = await request.json();
    const parsed = roleChangeSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid role update." },
        { status: 400 }
      );
    }

    await connectToDatabase();

    const updatedDoc = await User.findByIdAndUpdate(
      parsed.data.userId,
      { $set: { role: parsed.data.role } },
      { new: true, projection: { email: 1, name: 1, role: 1 } }
    ).lean();

    if (!updatedDoc) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    const updated = {
      id: String(updatedDoc._id),
      email: updatedDoc.email,
      name: updatedDoc.name,
      role: updatedDoc.role,
    };

    await AuditLog.create({
      userId: mongoose.Types.ObjectId.isValid(String(admin.id))
        ? new mongoose.Types.ObjectId(String(admin.id))
        : null,
      actorLabel: admin.email,
      action: "admin.user_role_changed",
      entity: "user",
      entityId: updated.id,
      details: { role: updated.role },
      ipAddress: getClientIp(request),
    });

    return NextResponse.json({ user: updated });
  } catch (error) {
    console.error("Admin role update failed:", error);
    return NextResponse.json({ error: "Unable to update user role." }, { status: 503 });
  }
}