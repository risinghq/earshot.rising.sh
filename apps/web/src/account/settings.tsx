import { Hono } from "hono";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { validName } from "./auth";
import { clearHostCookie, hostCookie } from "../platform/cookies";
import { endSession, type SignedInUser } from "../platform/session";
import { randomToken, sha256Bytes } from "../platform/tokens";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { database, t } from "../platform/db";
import { exportPage, exportPageSize } from "../listening/export";
import { sourceRemovalStatements, sourcesOf } from "../listening/totals";
import { connectYouTube, disconnectYouTube } from "../listening/ytmusic";
import type { Env } from "../env";
import { deletionStatements } from "./delete";
import { settingsPage, type PageOptions } from "./settings-page";
import { memberOnly } from "./sign-in";

export type PageData = Awaited<ReturnType<typeof pageData>>;

function newUploadToken() {
  return `msu_${randomToken(32)}`;
}

type SettingsContext = Context<{
  Bindings: Env;
  Variables: { user: SignedInUser };
}>;

async function pageData(context: SettingsContext) {
  const user = context.get("user");
  const db = database(context.env.DB);
  const [sources, tokens, logins] = await db.batch([
    db
      .select({
        id: t.sources.id,
        kind: t.sources.kind,
        account: t.sources.account,
        status: t.sources.status,
        error: t.sources.error,
        maybeMissing: t.sources.maybeMissing,
        hasSecret: sql<boolean>`${t.sources.secret} IS NOT NULL`.mapWith(
          Boolean,
        ),
        tz: t.sources.tz,
      })
      .from(t.sources)
      .where(eq(t.sources.userId, user.id))
      .orderBy(t.sources.kind, t.sources.id),
    db
      .select({
        id: t.tokens.id,
        hint: t.tokens.hint,
        createdAt: t.tokens.createdAt,
        lastUsedAt: t.tokens.lastUsedAt,
        kind: t.sources.kind,
      })
      .from(t.tokens)
      .innerJoin(t.sources, eq(t.sources.id, t.tokens.sourceId))
      .where(and(eq(t.sources.userId, user.id), isNull(t.tokens.revokedAt)))
      .orderBy(t.tokens.id),
    // The GitHub login and Google address that sign this user in, or null.
    db
      .select({
        github: sql<string | null>`CASE WHEN ${t.users.githubId} > 0
          THEN coalesce(${t.users.githubLogin}, 'id ' || ${t.users.githubId}) END`,
        google: t.users.googleEmail,
      })
      .from(t.users)
      .where(eq(t.users.id, user.id)),
  ]);
  return {
    user,
    sources,
    tokens,
    logins: logins[0] ?? { github: null, google: null },
  };
}

function render(
  context: SettingsContext,
  data: PageData,
  options: PageOptions,
  status: 200 | 400 = 200,
) {
  return context.html(
    settingsPage(
      data.user,
      data.sources,
      data.tokens,
      data.logins,
      options,
      new URL(context.req.url).origin,
      context.env.POLAR_CHECKOUT_LINK,
    ),
    status,
  );
}

async function form(context: SettingsContext, name: string) {
  const body = await context.req.parseBody();
  const value = body[name];
  return typeof value === "string" ? value.trim() : "";
}

export const settingsApp = new Hono<{
  Bindings: Env;
  Variables: { user: SignedInUser };
}>();

settingsApp.use("*", csrf());

settingsApp.use(
  "*",
  memberOnly({
    title: "Settings",
    heading: "Sign in to see your settings",
    body: "Settings connect the services your plays come from and hold your profile name.",
  }),
);

settingsApp.get("/", async (context) => {
  const data = await pageData(context);
  const issued = getCookie(context, "issued-token", "host");
  const issuedKind = getCookie(context, "issued-token-kind", "host");
  if (issued !== undefined) {
    deleteCookie(context, "issued-token", clearHostCookie);
    deleteCookie(context, "issued-token-kind", clearHostCookie);
  }
  return render(context, data, {
    issuedToken: issued,
    issuedKind,
  });
});

settingsApp.post("/sign-out", async (context) => {
  await endSession(context);
  return context.redirect("/", 303);
});

settingsApp.post("/profile", async (context) => {
  const user = context.get("user");
  const name = await form(context, "name");
  const isPublic = (await context.req.parseBody()).is_public === "on" ? 1 : 0;
  const data = await pageData(context);
  if (!validName(name))
    return render(
      context,
      data,
      {
        error:
          "The name needs 1 to 39 lowercase letters, digits or hyphens, with no hyphen at either end.",
        field: "name",
      },
      400,
    );
  try {
    await database(context.env.DB)
      .update(t.users)
      .set({ name, isPublic })
      .where(eq(t.users.id, user.id));
  } catch {
    return render(
      context,
      data,
      { error: `The name ${name} is taken.`, field: "name" },
      400,
    );
  }
  return context.redirect("/settings", 303);
});

settingsApp.post("/sources/remove", async (context) => {
  const user = context.get("user");
  const id = Number(await form(context, "id"));
  const data = await pageData(context);
  const source = data.sources.find((item) => item.id === id);
  if (source === undefined)
    return render(
      context,
      data,
      { error: "That source is not connected." },
      400,
    );
  const db = database(context.env.DB);
  await db.batch(sourceRemovalStatements(db, user.id, id));
  return context.redirect("/settings", 303);
});

const tokenKinds = ["ytmusic", "listenbrainz"] as const;
type TokenKind = (typeof tokenKinds)[number];
const isTokenKind = (kind: string): kind is TokenKind =>
  (tokenKinds as readonly string[]).includes(kind);

settingsApp.post("/tokens", async (context) => {
  const user = context.get("user");
  const now = Math.floor(Date.now() / 1000);
  const db = database(context.env.DB);
  const kind = await form(context, "kind");
  if (!isTokenKind(kind))
    return render(
      context,
      await pageData(context),
      { error: "Unknown token kind." },
      400,
    );
  const [, [source]] = await db.batch([
    db
      .insert(t.sources)
      .values({ userId: user.id, kind })
      .onConflictDoNothing({ target: [t.sources.userId, t.sources.kind] }),
    db
      .select({ id: t.sources.id })
      .from(t.sources)
      .where(and(eq(t.sources.userId, user.id), eq(t.sources.kind, kind))),
  ]);
  if (source === undefined) throw new Error("could not create the source");
  const token = newUploadToken();
  await db.insert(t.tokens).values({
    sourceId: source.id,
    hash: await sha256Bytes(token),
    hint: token.slice(-4),
    createdAt: now,
  });
  // The token is shown once, on the next page load, then deleted.
  const issued = { ...hostCookie, sameSite: "Strict", maxAge: 120 } as const;
  setCookie(context, "issued-token-kind", kind, issued);
  setCookie(context, "issued-token", token, issued);
  return context.redirect("/settings", 303);
});

settingsApp.post("/tokens/revoke", async (context) => {
  const user = context.get("user");
  const id = Number(await form(context, "id"));
  const now = Math.floor(Date.now() / 1000);
  const db = database(context.env.DB);
  await db
    .update(t.tokens)
    .set({ revokedAt: now })
    .where(
      and(
        eq(t.tokens.id, id),
        inArray(t.tokens.sourceId, sourcesOf(db, user.id)),
        isNull(t.tokens.revokedAt),
      ),
    );
  return context.redirect("/settings", 303);
});

settingsApp.post("/ytmusic", async (context) => {
  const user = context.get("user");
  const cookie = await form(context, "cookie");
  const tz = (await form(context, "tz")) || "UTC";
  const result = await connectYouTube(context.env, user.id, cookie, tz);
  if ("error" in result)
    return render(context, await pageData(context), result, 400);
  return render(context, await pageData(context), {
    notice: `YouTube Music connected. ${result.inserted} plays stored.`,
  });
});

settingsApp.post("/ytmusic/disconnect", async (context) => {
  await disconnectYouTube(context.env, context.get("user").id);
  return context.redirect("/settings", 303);
});

settingsApp.get("/export", async (context) => {
  const user = context.get("user");
  const afterParam = context.req.query("after");
  const parts = afterParam?.split(",") ?? [];
  const after: [number, number, string] =
    parts.length >= 3
      ? [Number(parts[0]), Number(parts[1]), parts.slice(2).join(",")]
      : [0, 0, ""];
  if (
    parts.length >= 3 &&
    (!Number.isFinite(after[0]) || !Number.isFinite(after[1]))
  )
    return context.text("Bad after key", 400);
  const rows = await exportPage(database(context.env.DB), user.id, after);
  const body = rows
    .map((row) => {
      const { source_id: _sourceId, ...line } = row;
      return `${JSON.stringify(line)}\n`;
    })
    .join("");
  const last = rows.at(-1);
  const headers: Record<string, string> = {
    "content-type": "application/x-ndjson; charset=utf-8",
    "content-disposition": `attachment; filename="${user.name}-plays.ndjson"`,
  };
  if (last !== undefined && rows.length === exportPageSize) {
    const key = `${last.played_at},${last.source_id},${encodeURIComponent(last.ref)}`;
    headers.link = `</settings/export?after=${key}>; rel="next"`;
  }
  return new Response(body, { headers });
});

settingsApp.post("/delete", async (context) => {
  const user = context.get("user");
  const confirm = await form(context, "confirm");
  const data = await pageData(context);
  if (confirm !== user.name)
    return render(
      context,
      data,
      {
        error: `Type ${user.name} to delete the account.`,
        field: "confirm",
      },
      400,
    );
  const db = database(context.env.DB);
  await db.batch(deletionStatements(db, user.id));
  deleteCookie(context, "session", clearHostCookie);
  return context.redirect("/", 303);
});
