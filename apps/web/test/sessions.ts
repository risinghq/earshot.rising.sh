import { env } from "cloudflare:test";
import { sha256Bytes } from "../src/platform/tokens";

const token = (userId: number) => `sess_${userId}_${"s".repeat(40)}`;

/** The request cookie that signs in `userId` once `openSession` stored it. */
export const sessionCookie = (userId: number) =>
  `__Host-session=${token(userId)}`;

/** Stores a session for an existing user, hashed the way sign-in stores it. */
export async function openSession(
  userId: number,
  expiresAt = Math.floor(Date.now() / 1000) + 86400,
) {
  await env.DB.prepare(
    "INSERT INTO sessions (hash, user_id, expires_at) VALUES (?1, ?2, ?3)",
  )
    .bind(await sha256Bytes(token(userId)), userId, expiresAt)
    .run();
  return sessionCookie(userId);
}
