import { Hono, type Context } from "hono";
import { csrf } from "hono/csrf";
import { signInHref, validName } from "../account/auth";
import { and, count, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { database, t, type Db } from "../platform/db";
import { sessionUser, type SignedInUser } from "../platform/session";
import { randomToken } from "../platform/tokens";
import { memberOnly } from "../account/sign-in";
import type { Env } from "../env";
import { EmptyState } from "../ui/empty";
import { Monogram } from "../ui/person";
import {
  friendsPage,
  linkPage,
  type PageData,
  type PageOptions,
} from "./friends-page";

const pendingLimit = 20;

type FriendsContext = Context<{
  Bindings: Env;
  Variables: { user: SignedInUser };
}>;

async function pageData(context: FriendsContext): Promise<PageData> {
  const user = context.get("user");
  const db = database(context.env.DB);
  const requestsWith = (other: typeof t.friendRequests.fromUser) =>
    db
      .select({ id: t.friendRequests.id, name: t.users.name })
      .from(t.friendRequests)
      .innerJoin(t.users, eq(t.users.id, other))
      .orderBy(t.friendRequests.id);
  // First visit sets the link only if it is still unset, so concurrent
  // visits cannot each mint a different token; the read-back holds the
  // canonical one.
  const [, [stored], friends, incoming, outgoing] = await db.batch([
    db
      .update(t.users)
      .set({ friendLink: randomToken(24) })
      .where(and(eq(t.users.id, user.id), isNull(t.users.friendLink))),
    db
      .select({ link: t.users.friendLink })
      .from(t.users)
      .where(eq(t.users.id, user.id)),
    db
      .select({
        id: t.users.id,
        name: t.users.name,
        isPublic: t.users.isPublic,
      })
      .from(t.friendships)
      .innerJoin(t.users, eq(t.users.id, t.friendships.friendId))
      .where(eq(t.friendships.userId, user.id))
      .orderBy(t.users.name),
    requestsWith(t.friendRequests.fromUser).where(
      eq(t.friendRequests.toUser, user.id),
    ),
    requestsWith(t.friendRequests.toUser).where(
      eq(t.friendRequests.fromUser, user.id),
    ),
  ]);
  const link = stored?.link;
  if (link === null || link === undefined)
    throw new Error("friend link was not stored");
  return { user, link, friends, incoming, outgoing };
}

export function incomingRequests(db: Db, userId: number) {
  return db
    .select({ count: count() })
    .from(t.friendRequests)
    .where(eq(t.friendRequests.toUser, userId));
}

function render(
  context: FriendsContext,
  data: PageData,
  options: PageOptions,
  status: 200 | 400 = 200,
) {
  return context.html(
    friendsPage(data, options, new URL(context.req.url).origin),
    status,
  );
}

async function form(context: FriendsContext, name: string) {
  const body = await context.req.parseBody();
  const value = body[name];
  return typeof value === "string" ? value.trim() : "";
}

function back(context: FriendsContext) {
  const referrer = context.req.header("referer");
  if (referrer === undefined) return "/friends";
  try {
    const url = new URL(referrer);
    return url.origin === new URL(context.req.url).origin
      ? `${url.pathname}${url.search}`
      : "/friends";
  } catch {
    return "/friends";
  }
}

function findRequest(db: Db, id: number) {
  return db
    .select({
      fromUser: t.friendRequests.fromUser,
      toUser: t.friendRequests.toUser,
    })
    .from(t.friendRequests)
    .where(eq(t.friendRequests.id, id))
    .get();
}

// The request from one user to another, if any.
function requestBetween(db: Db, from: number, to: number) {
  return db
    .select({ id: t.friendRequests.id })
    .from(t.friendRequests)
    .where(
      and(eq(t.friendRequests.fromUser, from), eq(t.friendRequests.toUser, to)),
    )
    .get();
}

// Both directions of a pair: a friendship is mutual, and a row exists for each.
const eitherWay = <A extends SQLiteColumn, B extends SQLiteColumn>(
  one: A,
  other: B,
  a: number,
  b: number,
) => or(and(eq(one, a), eq(other, b)), and(eq(one, b), eq(other, a)));

async function makeFriends(db: Db, a: number, b: number, now: number) {
  // Requests between the pair are spent.
  await db.batch([
    db
      .insert(t.friendships)
      .values([
        { userId: a, friendId: b, createdAt: now },
        { userId: b, friendId: a, createdAt: now },
      ])
      .onConflictDoNothing(),
    db
      .delete(t.friendRequests)
      .where(
        eitherWay(t.friendRequests.fromUser, t.friendRequests.toUser, a, b),
      ),
  ]);
}

export async function isFriend(db: Db, user: number, friend: number) {
  const row = await db
    .select({ friendId: t.friendships.friendId })
    .from(t.friendships)
    .where(
      and(eq(t.friendships.userId, user), eq(t.friendships.friendId, friend)),
    )
    .get();
  return row !== undefined;
}

export const friendsApp = new Hono<{
  Bindings: Env;
  Variables: { user: SignedInUser };
}>();

friendsApp.use("*", csrf());

// Registered before the member gate: a signed-out visitor sees whose link it
// is and signs in from the card.
friendsApp.get("/add/:token", addLanding);

friendsApp.use(
  "*",
  memberOnly({
    title: "Friends",
    heading: "Sign in to see your friends",
    body: "Friends fill a group together, and the group's playlist blends what each member plays.",
    nav: "groups",
  }),
);

friendsApp.get("/", async (context) => {
  return render(context, await pageData(context), {});
});

friendsApp.post("/request", async (context) => {
  const user = context.get("user");
  const db = database(context.env.DB);
  const now = Math.floor(Date.now() / 1000);
  const name = await form(context, "name");
  const body = await context.req.parseBody();
  const next =
    typeof body.next === "string" &&
    body.next.startsWith("/") &&
    !body.next.startsWith("//")
      ? body.next
      : "/friends";
  const fail = async (error: string) =>
    render(context, await pageData(context), { error, field: "name" }, 400);
  if (!validName(name))
    return fail(
      "The name needs 1 to 39 lowercase letters, digits or hyphens, with no hyphen at either end.",
    );
  const target = await db
    .select({ id: t.users.id, name: t.users.name })
    .from(t.users)
    .where(sql`${t.users.name} = ${name} COLLATE NOCASE`)
    .get();
  if (target !== undefined && target.id === user.id)
    return fail("That is your own profile.");
  if (target !== undefined) {
    if (await isFriend(db, user.id, target.id))
      return render(context, await pageData(context), {
        notice: `You are already friends with ${target.name}.`,
      });
    if ((await requestBetween(db, target.id, user.id)) !== undefined) {
      await makeFriends(db, user.id, target.id, now);
      return render(context, await pageData(context), {
        notice: `${target.name} had already asked. You are friends now.`,
      });
    }
    // The cap lives inside the insert so two requests cannot both pass a
    // count taken before either wrote. The sender's own row is the one row
    // the insert selects from.
    const sent = await db
      .insert(t.friendRequests)
      .select(
        db
          .select({
            fromUser: t.users.id,
            toUser: sql<number>`${target.id}`.as("to_user"),
            createdAt: sql<number>`${now}`.as("created_at"),
          })
          .from(t.users)
          .where(
            and(
              eq(t.users.id, user.id),
              lt(
                db.$count(
                  t.friendRequests,
                  eq(t.friendRequests.fromUser, user.id),
                ),
                pendingLimit,
              ),
            ),
          ),
      )
      .onConflictDoNothing();
    if (sent.meta.changes === 0) {
      if ((await requestBetween(db, user.id, target.id)) === undefined)
        return render(
          context,
          await pageData(context),
          {
            error: `You have ${pendingLimit} requests waiting. Cancel one before sending another.`,
          },
          400,
        );
    }
  }
  // Missing and hidden profiles get the same answer, so a name cannot be
  // probed for an account.
  return next === "/friends"
    ? render(context, await pageData(context), {
        notice: `Request sent to ${target?.name ?? name}.`,
      })
    : context.redirect(next, 303);
});

friendsApp.post("/requests/accept", async (context) => {
  const user = context.get("user");
  const db = database(context.env.DB);
  const id = Number(await form(context, "id"));
  const request = await findRequest(db, id);
  if (request === undefined || request.toUser !== user.id)
    return render(
      context,
      await pageData(context),
      { error: "That request is not yours to answer." },
      400,
    );
  await makeFriends(
    db,
    user.id,
    request.fromUser,
    Math.floor(Date.now() / 1000),
  );
  return context.redirect(back(context), 303);
});

friendsApp.post("/requests/decline", async (context) => {
  const user = context.get("user");
  const db = database(context.env.DB);
  const id = Number(await form(context, "id"));
  const request = await findRequest(db, id);
  if (request === undefined || request.toUser !== user.id)
    return render(
      context,
      await pageData(context),
      { error: "That request is not yours to answer." },
      400,
    );
  await db.delete(t.friendRequests).where(eq(t.friendRequests.id, id));
  return context.redirect(back(context), 303);
});

friendsApp.post("/requests/cancel", async (context) => {
  const user = context.get("user");
  const db = database(context.env.DB);
  const id = Number(await form(context, "id"));
  const request = await findRequest(db, id);
  if (request === undefined || request.fromUser !== user.id)
    return render(
      context,
      await pageData(context),
      { error: "That request is not yours to cancel." },
      400,
    );
  await db.delete(t.friendRequests).where(eq(t.friendRequests.id, id));
  return context.redirect(back(context), 303);
});

friendsApp.post("/remove", async (context) => {
  const user = context.get("user");
  const db = database(context.env.DB);
  const id = Number(await form(context, "id"));
  if (!(await isFriend(db, user.id, id)))
    return render(
      context,
      await pageData(context),
      { error: "You are not friends." },
      400,
    );
  await db
    .delete(t.friendships)
    .where(
      eitherWay(t.friendships.userId, t.friendships.friendId, user.id, id),
    );
  return context.redirect("/friends", 303);
});

friendsApp.post("/link/reset", async (context) => {
  const user = context.get("user");
  await database(context.env.DB)
    .update(t.users)
    .set({ friendLink: randomToken(24) })
    .where(eq(t.users.id, user.id));
  return context.redirect("/friends", 303);
});

async function linkOwner(context: FriendsContext) {
  const token = context.req.param("token");
  if (token === undefined) return undefined;
  return database(context.env.DB)
    .select({ id: t.users.id, name: t.users.name })
    .from(t.users)
    .where(eq(t.users.friendLink, token))
    .get();
}

function deadLink(context: FriendsContext, user: SignedInUser | null) {
  return context.html(
    linkPage(
      user,
      <EmptyState
        heading="h1"
        title="This friend link does not work"
        body="It was reset or never existed. Ask for a fresh one."
        action={user ? { href: "/friends", label: "Your friends" } : undefined}
      />,
    ),
    404,
  );
}

async function addLanding(context: FriendsContext) {
  const user = await sessionUser(context);
  const owner = await linkOwner(context);
  if (owner === undefined) return deadLink(context, user);
  if (user !== null && owner.id === user.id)
    return context.html(
      linkPage(
        user,
        <EmptyState
          heading="h1"
          title="This is your own friend link"
          body="Share it with someone signed in to Earshot. Opening it lets them add you in one tap."
          action={{ href: "/friends", label: "Your friends" }}
        />,
      ),
    );
  if (
    user !== null &&
    (await isFriend(database(context.env.DB), user.id, owner.id))
  )
    return context.html(
      linkPage(
        user,
        <EmptyState
          heading="h1"
          title={`You and ${owner.name} are already friends`}
          action={{ href: "/friends", label: "Your friends" }}
        />,
      ),
    );
  return context.html(
    linkPage(
      user,
      <section class="landing">
        <Monogram name={owner.name} />
        <p class="kicker">Friend link</p>
        <h1>Add {owner.name} as a friend?</h1>
        <p>
          Then you can be in a group together, and the group’s playlist blends
          what you both play.
        </p>
        {user === null ? (
          <a class="btn is-primary" href={signInHref(context.req.path)}>
            Sign in to add {owner.name}
          </a>
        ) : (
          <form method="post" action={context.req.path}>
            <button class="btn is-primary">Add {owner.name}</button>
          </form>
        )}
      </section>,
    ),
  );
}

friendsApp.post("/add/:token", async (context) => {
  const user = context.get("user");
  const owner = await linkOwner(context);
  if (owner === undefined) return deadLink(context, user);
  if (owner.id !== user.id)
    await makeFriends(
      database(context.env.DB),
      user.id,
      owner.id,
      Math.floor(Date.now() / 1000),
    );
  return context.redirect("/friends", 303);
});
