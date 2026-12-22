import mongoose from "mongoose";

const mongoUri = process.env.MONGODB_URI || process.env.DATABASE_URL;
if (!mongoUri) {
  throw new Error("MONGODB_URI (or DATABASE_URL) is required");
}

type MongooseCache = {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
};

const globalForMongoose = globalThis as typeof globalThis & {
  __weundyMongooseCache?: MongooseCache;
};

const cached: MongooseCache = globalForMongoose.__weundyMongooseCache ?? {
  conn: null,
  promise: null,
};

if (!globalForMongoose.__weundyMongooseCache) {
  globalForMongoose.__weundyMongooseCache = cached;
}

export async function connectToDatabase(): Promise<typeof mongoose> {
  if (cached.conn) return cached.conn;

  if (!cached.promise) {
    cached.promise = mongoose.connect(mongoUri!, {
      bufferCommands: false,
      maxPoolSize: 20,
      serverSelectionTimeoutMS: 10_000,
    });
  }

  try {
    cached.conn = await cached.promise;
  } catch (error) {
    cached.promise = null;
    throw error;
  }

  return cached.conn;
}

export const db = mongoose;