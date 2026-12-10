import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Context } from "hono";
import * as v from "valibot";
import { eq } from "drizzle-orm";
import { clearHostCookie, hostCookie } from "../platform/cookies";
import { database, t, type Db, type SourceRow } from "../platform/db";
import { readJson } from "../platform/fetch-json";
import { openSecret, sealSecret } from "../platform/secret";
import { sessionUser } from "../platform/session";
import { randomToken } from "../platform/tokens";
import type { Env } from "../env";

const accountsBase = "https://accounts.spotify.com";
export const apiBase = "https://api.spotify.com";
const scope = "user-read-recently-played";
const stateSeconds = 600;

// Refresh a few minutes early so a token never expires mid-pull.
const expiryMargin = 300;

export type SpotifyFetcher = typeof fetch;

interface StoredTokens {
  r: string;
  a?: string;
  e?: number;
}

export async function sealTokens(env: Env, tokens: StoredTokens) {
  return sealSecret(env, JSON.stringify(tokens));
}

export async function openTokens(env: Env, secret: ArrayBuffer | Uint8Array) {
  return JSON.parse(await openSecret(env, secret)) as StoredTokens;
}

function credentials(context: Context<{ Bindings: Env }>) {
  const id = context.env.SPOTIFY_CLIENT_ID;
  const secret = context.env.SPOTIFY_CLIENT_SECRET;
  if (!id || !secret)
    return context.text("Spotify sign-in is not configured", 503);
  return { id, secret };
}

export async function beginSpotify(context: Context<{ Bindings: Env }>) {
  if ((await sessionUser(context)) === null) return context.redirect("/", 303);
  const keys = credentials(context);
  if (keys instanceof Response) return keys;
  const state = randomToken(16);
  const target = new URL(`${accountsBase}/authorize`);
  target.searchParams.set("response_type", "code");
  target.searchParams.set("client_id", keys.id);
  target.searchParams.set(
    "redirect_uri",
    `${new URL(context.req.url).origin}/auth/spotify/callback`,
  );
  target.searchParams.set("scope", scope);
  target.searchParams.set("state", state);
  setCookie(context, "spotify-state", state, {
    ...hostCookie,
    maxAge: stateSeconds,
  });
  return context.redirect(target.toString(), 302);
}

// A failed exchange carries only `error`, so every field is optional and the
// callers check for the access token.
const TokenResponse = v.object({
  access_token: v.optional(v.string()),
  expires_in: v.optional(v.number()),
  refresh_token: v.optional(v.string()),
  error: v.optional(v.string()),
});
const Profile = v.object({ id: v.string() });

async function tokenRequest(
  env: Env,
  body: URLSearchParams,
  fetcher: SpotifyFetcher,
) {
  const keys = `${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`;
  const response = await fetcher(`${accountsBase}/api/token`, {
    method: "POST",
    headers: {
      authorization: `Basic ${btoa(keys)}`,
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
    },
    body: body.toString(),
  });
  return {
    status: response.status,
    body: (await readJson(response, TokenResponse)) ?? {},
  };
}

export async function spotifyCallback(
  context: Context<{ Bindings: Env }>,
  fetcher: SpotifyFetcher = fetch,
) {
  const user = await sessionUser(context);
  if (user === null) return context.redirect("/", 303);
  const keys = credentials(context);
  if (keys instanceof Response) return keys;
  const code = context.req.query("code");
  const state = context.req.query("state");
  const expected = getCookie(context, "spotify-state", "host");
  deleteCookie(context, "spotify-state", clearHostCookie);
  if (!code || !state || expected === undefined || state !== expected)
    return context.text("The sign-in state does not match. Start again.", 400);

  const origin = new URL(context.req.url).origin;
  // Spotify's error bodies carry no token, so they are safe to log; the
  // reason only reaches the Worker log, never the page.
  const failed = (
    step: string,
    status: number,
    detail?: unknown,
    message = "Spotify sign-in failed. Start again.",
  ) => {
    console.error("spotify callback failed", { step, status, detail });
    return context.text(message, status === 403 ? 403 : 502);
  };
  const exchange = await tokenRequest(
    context.env,
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: `${origin}/auth/spotify/callback`,
    }),
    fetcher,
  );
  if (exchange.status !== 200 || typeof exchange.body.access_token !== "string")
    return failed("token", exchange.status, exchange.body.error);
  const token = exchange.body;

  const me = await fetcher(`${apiBase}/v1/me`, {
    headers: { authorization: `Bearer ${token.access_token}` },
  });
  // A development-mode app answers 403 for any account the owner has not
  // added under User Management in the Spotify dashboard.
  if (me.status === 403)
    return failed(
      "me",
      403,
      await me.text(),
      "This Spotify account is not on Earshot's allowed list yet. Ask the site owner to add it, then connect again.",
    );
  if (!me.ok) return failed("me", me.status, await me.text());
  const profile = await readJson(me, Profile);
  if (profile === null) return failed("me", me.status, "no id");

  const now = Math.floor(Date.now() / 1000);
  const secret = await sealTokens(context.env, {
    r: token.refresh_token ?? "",
    a: token.access_token,
    e: now + (token.expires_in ?? 3600),
  });
  if (secret === undefined) return failed("seal", 0);
  await database(context.env.DB)
    .insert(t.sources)
    .values({
      userId: user.id,
      kind: "spotify",
      account: profile.id,
      secret,
      nextPullAt: now,
    })
    .onConflictDoUpdate({
      target: [t.sources.userId, t.sources.kind],
      set: {
        account: profile.id,
        secret,
        nextPullAt: now,
        status: "active",
        error: null,
        idlePulls: 0,
      },
    });
  return context.redirect("/settings", 303);
}

export async function refreshedTokens(
  env: Env,
  db: Db,
  source: SourceRow,
  tokens: StoredTokens,
  now: number,
  fetcher: SpotifyFetcher,
) {
  if (tokens.a && tokens.e && tokens.e > now + expiryMargin) return tokens;
  const response = await tokenRequest(
    env,
    new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.r,
    }),
    fetcher,
  );
  if (response.body.error === "invalid_grant") {
    await db
      .update(t.sources)
      .set({
        status: "error",
        nextPullAt: null,
        error:
          "Spotify access was revoked. Remove the source and connect Spotify again.",
      })
      .where(eq(t.sources.id, source.id));
    return null;
  }
  if (response.status !== 200 || typeof response.body.access_token !== "string")
    throw new Error(`Spotify token refresh returned ${response.status}`);
  const next: StoredTokens = {
    r: response.body.refresh_token ?? tokens.r,
    a: response.body.access_token,
    e: now + (response.body.expires_in ?? 3600),
  };
  if (next.r !== tokens.r || next.a !== tokens.a) {
    await db
      .update(t.sources)
      .set({ secret: await sealTokens(env, next) })
      .where(eq(t.sources.id, source.id));
  }
  return next;
}
