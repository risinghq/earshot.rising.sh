import { Hono, type Context } from "hono";
import { csrf } from "hono/csrf";
import {
  and,
  eq,
  inArray,
  max,
  notExists,
  notInArray,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { SignedInUser } from "../platform/session";
import { database, t, type Db } from "../platform/db";
import { incomingRequests, isFriend } from "./friends";
import { groupPlaylist } from "./blend";
import {
  groupPage,
  listPage,
  nameLength,
  type GroupPageData,
} from "./groups-page";
import { memberOnly } from "../account/sign-in";
import type { Env } from "../env";
import { EmptyState } from "../ui/empty";
import { Page } from "../ui/shell";

const memberFields = {
  id: t.users.id,
  name: t.users.name,
  isPublic: t.users.isPublic,
};

export type Member = Pick<
  typeof t.users.$inferSelect,
  keyof typeof memberFields
>;

const groupFields = {
  id: t.friendGroups.id,
  name: t.friendGroups.name,
  creatorId: t.friendGroups.creatorId,
};

export type Group = Pick<
  typeof t.friendGroups.$inferSelect,
  keyof typeof groupFields
>;

export interface GroupCard extends Group {
  names: string[];
}

type GroupsContext = Context<{
  Bindings: Env;
  Variables: { user: SignedInUser };
}>;

// A group the user is not in answers the same as a group that does not exist.
function membership(db: Db, groupId: number, userId: number) {
  return db
    .select(groupFields)
    .from(t.friendGroups)
    .innerJoin(
      t.groupMembers,
      and(
        eq(t.groupMembers.groupId, t.friendGroups.id),
        eq(t.groupMembers.userId, userId),
      ),
    )
    .where(eq(t.friendGroups.id, groupId))
    .get();
}

function missing(context: GroupsContext) {
  const user = context.get("user");
  return context.html(
    Page({
      title: "Group",
      user,
      nav: "groups",
      children: (
        <EmptyState
          heading="h1"
          title="Group not found"
          body="The group does not exist, or you are not a member."
          action={{ href: "/groups", label: "Your groups" }}
        />
      ),
    }),
    404,
  );
}

function readName(body: Record<string, unknown>) {
  const value = body.name;
  return typeof value === "string" ? value.trim() : "";
}

export const groupsApp = new Hono<{
  Bindings: Env;
  Variables: { user: SignedInUser };
}>();

groupsApp.use("*", csrf());

groupsApp.use(
  "*",
  memberOnly({
    title: "Groups",
    heading: "Sign in to see your groups",
    body: "A group blends what its members play into one playlist.",
    nav: "groups",
  }),
);

async function listData(context: GroupsContext) {
  const user = context.get("user");
  const db = database(context.env.DB);
  const mine = alias(t.groupMembers, "mine");
  const [groups, names, friends, [requests]] = await db.batch([
    db
      .select(groupFields)
      .from(t.groupMembers)
      .innerJoin(t.friendGroups, eq(t.friendGroups.id, t.groupMembers.groupId))
      .where(eq(t.groupMembers.userId, user.id))
      .orderBy(t.friendGroups.name),
    db
      .select({ groupId: t.groupMembers.groupId, name: t.users.name })
      .from(mine)
      .innerJoin(t.groupMembers, eq(t.groupMembers.groupId, mine.groupId))
      .innerJoin(t.users, eq(t.users.id, t.groupMembers.userId))
      .where(eq(mine.userId, user.id))
      .orderBy(t.users.name),
    friendsOf(db, user.id),
    incomingRequests(db, user.id),
  ]);
  const byGroup = new Map<number, string[]>();
  for (const row of names)
    byGroup.set(row.groupId, [...(byGroup.get(row.groupId) ?? []), row.name]);
  return {
    groups: groups.map((group) => ({
      ...group,
      names: byGroup.get(group.id) ?? [],
    })),
    friends,
    requests: requests?.count ?? 0,
  };
}

function friendsOf(db: Db, userId: number, also?: SQL) {
  return db
    .select(memberFields)
    .from(t.friendships)
    .innerJoin(t.users, eq(t.users.id, t.friendships.friendId))
    .where(and(eq(t.friendships.userId, userId), also))
    .orderBy(t.users.name);
}

groupsApp.get("/", async (context) => {
  const user = context.get("user");
  return context.html(listPage(user, await listData(context), {}));
});

groupsApp.post("/", async (context) => {
  const user = context.get("user");
  const db = database(context.env.DB);
  const now = Math.floor(Date.now() / 1000);
  const body = await context.req.parseBody();
  const name = readName(body);
  if ([...name].length === 0 || [...name].length > nameLength) {
    return context.html(
      listPage(user, await listData(context), {
        error: "The name needs 1 to 60 characters.",
      }),
      400,
    );
  }
  const raw = body.member;
  const values = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const picks = [...new Set(values.map((value) => Number(value)))];
  if (picks.some((pick) => !Number.isInteger(pick)))
    return context.text("Forbidden", 403);
  if (picks.length > 0) {
    const found = await db.$count(
      t.friendships,
      and(
        eq(t.friendships.userId, user.id),
        inArray(t.friendships.friendId, picks),
      ),
    );
    if (found !== picks.length) return context.text("Forbidden", 403);
  }
  // The batch is one transaction, so the creator's newest group is the one
  // its first statement inserted.
  const newest = db
    .select({ id: max(t.friendGroups.id) })
    .from(t.friendGroups)
    .where(eq(t.friendGroups.creatorId, user.id));
  const [[group]] = await db.batch([
    db
      .insert(t.friendGroups)
      .values({ name, creatorId: user.id, createdAt: now })
      .returning({ id: t.friendGroups.id }),
    db.insert(t.groupMembers).select(
      db
        .select({
          groupId: sql<number>`(${newest})`.as("group_id"),
          userId: t.users.id,
          createdAt: sql<number>`${now}`.as("created_at"),
        })
        .from(t.users)
        .where(inArray(t.users.id, [user.id, ...picks])),
    ),
  ]);
  if (group === undefined) throw new Error("could not create the group");
  return context.redirect(`/groups/${group.id}`, 303);
});

async function groupData(
  context: GroupsContext,
  group: Group,
): Promise<GroupPageData> {
  const user = context.get("user");
  const db = database(context.env.DB);
  const [members, friends] = await db.batch([
    db
      .select(memberFields)
      .from(t.groupMembers)
      .innerJoin(t.users, eq(t.users.id, t.groupMembers.userId))
      .where(eq(t.groupMembers.groupId, group.id))
      .orderBy(t.users.name),
    friendsOf(
      db,
      user.id,
      notInArray(
        t.users.id,
        db
          .select({ userId: t.groupMembers.userId })
          .from(t.groupMembers)
          .where(eq(t.groupMembers.groupId, group.id)),
      ),
    ),
  ]);
  const items = await groupPlaylist(context.env, group.id, members);
  return {
    group,
    members,
    friends,
    items,
    mine: group.creatorId === user.id,
  };
}

function groupOf(context: GroupsContext) {
  const id = Number(context.req.param("id"));
  return membership(database(context.env.DB), id, context.get("user").id);
}

groupsApp.get("/:id", async (context) => {
  const group = await groupOf(context);
  if (group === undefined) return missing(context);
  const data = await groupData(context, group);
  return context.html(groupPage(context.get("user"), data, {}));
});

groupsApp.post("/:id/members", async (context) => {
  const user = context.get("user");
  const db = database(context.env.DB);
  const group = await groupOf(context);
  if (group === undefined) return missing(context);
  const friend = Number((await context.req.parseBody()).user ?? Number.NaN);
  if (!(await isFriend(db, user.id, friend)))
    return context.text("Forbidden", 403);
  await db
    .insert(t.groupMembers)
    .values({
      groupId: group.id,
      userId: friend,
      createdAt: Math.floor(Date.now() / 1000),
    })
    .onConflictDoNothing();
  return context.redirect(`/groups/${group.id}`, 303);
});

groupsApp.post("/:id/rename", async (context) => {
  const user = context.get("user");
  const group = await groupOf(context);
  if (group === undefined) return missing(context);
  if (group.creatorId !== user.id) return context.text("Forbidden", 403);
  const name = readName(await context.req.parseBody());
  if ([...name].length === 0 || [...name].length > nameLength) {
    const data = await groupData(context, group);
    return context.html(
      groupPage(user, data, {
        error: "The name needs 1 to 60 characters.",
      }),
      400,
    );
  }
  await database(context.env.DB)
    .update(t.friendGroups)
    .set({ name })
    .where(eq(t.friendGroups.id, group.id));
  return context.redirect(`/groups/${group.id}`, 303);
});

groupsApp.post("/:id/leave", async (context) => {
  const user = context.get("user");
  const db = database(context.env.DB);
  const group = await groupOf(context);
  if (group === undefined) return missing(context);
  await db.batch([
    db
      .delete(t.groupMembers)
      .where(
        and(
          eq(t.groupMembers.groupId, group.id),
          eq(t.groupMembers.userId, user.id),
        ),
      ),
    // A group with nobody in it is gone.
    db
      .delete(t.friendGroups)
      .where(
        and(
          eq(t.friendGroups.id, group.id),
          notExists(
            db
              .select({ userId: t.groupMembers.userId })
              .from(t.groupMembers)
              .where(eq(t.groupMembers.groupId, group.id)),
          ),
        ),
      ),
  ]);
  return context.redirect("/groups", 303);
});
