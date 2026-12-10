import * as v from "valibot";
import { eq, sql } from "drizzle-orm";
import { database, t, type SourceRow } from "../platform/db";
import { readJson } from "../platform/fetch-json";
import { markDuplicates } from "./duplicates";
import { storeListens } from "./matching";
import { idlePullDelay } from "./pull";
import {
  apiBase,
  openTokens,
  refreshedTokens,
  type SpotifyFetcher,
} from "./spotify";
import type { Env } from "../env";

// A pull that stored plays checks again sooner than the idle back-off.
const playsFoundDelay = 20 * 60;

const TrackSchema = v.object({
  id: v.string(),
  name: v.string(),
  type: v.optional(v.string()),
  artists: v.array(v.object({ name: v.string() })),
  external_ids: v.optional(v.object({ isrc: v.optional(v.string()) })),
});

const PlaySchema = v.object({
  played_at: v.string(),
  track: TrackSchema,
});

export const RecentlyPlayedSchema = v.object({
  items: v.array(PlaySchema),
});

export type RecentlyPlayed = v.InferOutput<typeof PlaySchema>;

interface SpotifyPlay {
  at: number;
  track: RecentlyPlayed["track"];
}

function retryAfterSeconds(response: Response) {
  const raw = response.headers.get("retry-after");
  const value = raw === null ? NaN : Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.ceil(value) : 60;
}

export function playInputs(
  plays: SpotifyPlay[],
  userId: number,
  sourceId: number,
) {
  return plays.map((play) => ({
    kind: "spotify",
    sourceKey: play.track.id,
    artist: play.track.artists[0]?.name ?? "",
    title: play.track.name,
    isrc: play.track.external_ids?.isrc,
    listenedAt: play.at,
    userId,
    sourceId,
  }));
}

export async function pullSpotify(
  env: Env,
  source: SourceRow,
  fetcher: SpotifyFetcher = fetch,
  now = Math.floor(Date.now() / 1000),
) {
  if (!source.secret)
    throw new Error("Spotify source has no token; reconnect it in settings");
  const db = database(env.DB);
  const stored = await openTokens(env, source.secret);
  const tokens = await refreshedTokens(env, db, source, stored, now, fetcher);
  if (tokens === null) return { inserted: 0, cursor: source.cursor };

  const url = new URL(`${apiBase}/v1/me/player/recently-played`);
  url.searchParams.set("limit", "50");
  if (source.cursor !== null)
    url.searchParams.set("after", String(source.cursor * 1000));
  const response = await fetcher(url.toString(), {
    headers: { authorization: `Bearer ${tokens.a}` },
  });
  if (response.status === 429) {
    await db
      .update(t.sources)
      .set({ nextPullAt: now + retryAfterSeconds(response) })
      .where(eq(t.sources.id, source.id));
    return { inserted: 0, cursor: source.cursor };
  }
  if (!response.ok) throw new Error(`Spotify returned ${response.status}`);
  const recent = await readJson(response, RecentlyPlayedSchema);
  if (recent === null) throw new Error("Spotify returned an invalid response");

  const plays: SpotifyPlay[] = [];
  for (const item of recent.items) {
    if (item.track.type === "episode") continue;
    const at = Date.parse(item.played_at);
    if (Number.isNaN(at)) continue;
    plays.push({ at: Math.floor(at / 1000), track: item.track });
  }

  const inserted = await storeListens(
    db,
    playInputs(plays, source.userId, source.id),
    "spotify",
  );
  if (plays.length > 0)
    await markDuplicates(
      db,
      source.userId,
      Math.min(...plays.map((play) => play.at)),
      Math.max(...plays.map((play) => play.at)),
    );

  const cursor =
    plays.length === 0
      ? source.cursor
      : Math.max(source.cursor ?? 0, ...plays.map((play) => play.at));
  const idlePulls = inserted > 0 ? 0 : source.idlePulls + 1;
  const delay = inserted > 0 ? playsFoundDelay : idlePullDelay(idlePulls);
  await db
    .update(t.sources)
    .set({
      cursor,
      idlePulls,
      nextPullAt: now + delay,
      status: "active",
      error: null,
      lastOkAt: now,
      playCount: sql`${t.sources.playCount} + ${inserted}`,
    })
    .where(eq(t.sources.id, source.id));
  return { inserted, cursor };
}
