// The signed-in session every feature reads. The session table keeps only the
// SHA-256 of the cookie's value, so a leaked table cannot sign anyone in.
import { and, eq, gt, lte } from "drizzle-orm";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Context } from "hono";
import { clearHostCookie, hostCookie } from "./cookies";
import { database, t, type Db } from "./db";
import { randomToken, sha256Bytes } from "./tokens";
import type { Env } from "../env";

const sessionSeconds = 30 * 86400;

const signedInColumns = {
  id: t.users.id,
  githubId: t.users.githubId,
  name: t.users.name,
  isPublic: t.users.isPublic,
  tier: t.users.tier,
};

export type SignedInUser = Pick<
  typeof t.users.$inferSelect,
  keyof typeof signedInColumns
>;

export async function sessionUser<E extends { Bindings: Env }>(
  context: Context<E>,
) {
  const value = getCookie(context, "session", "host");
  if (value === undefined) return null;
  const now = Math.floor(Date.now() / 1000);
  const user = await database(context.env.DB)
    .select(signedInColumns)
    .from(t.sessions)
    .innerJoin(t.users, eq(t.users.id, t.sessions.userId))
    .where(
      and(
        eq(t.sessions.hash, await sha256Bytes(value)),
        gt(t.sessions.expiresAt, now),
      ),
    )
    .get();
  return user ?? null;
}

/** Stores a new session for `userId` and sets its cookie. */
export async function startSession<E extends { Bindings: Env }>(
  context: Context<E>,
  db: Db,
  userId: number,
  now: number,
) {
  const value = randomToken(32);
  await db.batch([
    db.delete(t.sessions).where(lte(t.sessions.expiresAt, now)),
    db.insert(t.sessions).values({
      hash: await sha256Bytes(value),
      userId,
      expiresAt: now + sessionSeconds,
    }),
  ]);
  setCookie(context, "session", value, {
    ...hostCookie,
    maxAge: sessionSeconds,
  });
}

/** Deletes the visitor's session, if any, and its cookie. */
export async function endSession<E extends { Bindings: Env }>(
  context: Context<E>,
) {
  const value = getCookie(context, "session", "host");
  deleteCookie(context, "session", clearHostCookie);
  if (value === undefined) return;
  await database(context.env.DB)
    .delete(t.sessions)
    .where(eq(t.sessions.hash, await sha256Bytes(value)));
}
