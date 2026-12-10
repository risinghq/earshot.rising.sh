import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { cutToWidth, displayWidth, renderCard } from "../src/profile/card";
import type { PeriodStats } from "../src/profile/stats";
import { readPage, textAt } from "./html";

const now = Math.floor(Date.now() / 1000);

async function seedUser() {
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO users (id, github_id, name, created_at) VALUES (1, 1, 'alice', ?1)",
    ).bind(now),
    env.DB.prepare(
      "INSERT INTO sources (id, user_id, kind, account, next_pull_at) VALUES (10, 1, 'spotify', 'alice-sp', ?1)",
    ).bind(now),
  ]);
}

async function seedTracks(titles: string[]) {
  const statements: D1PreparedStatement[] = [];
  for (const [index, title] of titles.entries()) {
    const id = index + 1;
    statements.push(
      env.DB.prepare(
        "INSERT INTO artists (id, key, name) VALUES (?1, ?2, ?3)",
      ).bind(id, `artist-${index}`, `Artist ${index}`),
      env.DB.prepare(
        "INSERT INTO tracks (id, key, artist_id, title) VALUES (?1, ?2, ?1, ?3)",
      ).bind(id, `artist-${index}${title}`, title),
    );
    for (let play = 0; play < titles.length - index; play += 1) {
      statements.push(
        env.DB.prepare(
          "INSERT INTO plays (user_id, played_at, source_id, track_id) VALUES (1, ?1, 10, ?2)",
        ).bind(now - index * 100 - play, id),
      );
    }
  }
  await env.DB.batch(statements);
}

async function fetchCard(query = "") {
  return SELF.fetch(`https://music.rising.sh/u/alice.svg${query}`);
}

// What a viewer sees on a card: its background, each line of text, and the
// "title · artist" of each row.
async function readCard(svg: string) {
  let surface: string | null = null;
  await new HTMLRewriter()
    .on("svg > rect", {
      element(rect) {
        surface = rect.getAttribute("fill");
      },
    })
    .transform(new Response(svg))
    .text();
  return {
    surface,
    lines: await textAt(svg, "text"),
    rows: await textAt(svg, 'text[x="46"]'),
  };
}

const cardAt = async (query = "") =>
  readCard(await (await fetchCard(query)).text());

describe("card", () => {
  it("renders each theme", async () => {
    await seedUser();
    expect((await cardAt("?theme=light")).surface).toBe("oklch(100% 0 0)");
    expect((await cardAt("?theme=dark")).surface).toBe("oklch(23% 0.009 75)");
  });

  it("serves the headers the public surface requires", async () => {
    await seedUser();
    for (const url of [
      "https://music.rising.sh/u/alice.svg",
      "https://music.rising.sh/u/alice.json",
    ]) {
      const response = await SELF.fetch(url);
      expect(response.headers.get("Content-Security-Policy")).toBe(
        "default-src 'none'; style-src 'unsafe-inline'",
      );
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(response.headers.get("Cache-Control")).toBe("public, max-age=900");
    }
    const card = await fetchCard();
    expect(card.headers.get("Content-Type")).toBe("image/svg+xml");
    const json = await SELF.fetch("https://music.rising.sh/u/alice.json");
    expect(json.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("answers 400 for each invalid parameter", async () => {
    await seedUser();
    for (const query of [
      "?period=day",
      "?period=",
      "?n=0",
      "?n=11",
      "?n=05",
      "?n=0005",
      "?n=two",
      "?n=1.5",
      "?n=",
      "?theme=sepia",
      "?theme=",
    ]) {
      expect((await fetchCard(query)).status, query).toBe(400);
    }
  });

  it("bounds n to 1..10 rows with a default of 5", async () => {
    await seedUser();
    await seedTracks(["One", "Two", "Three", "Four", "Five", "Six", "Seven"]);
    const titles = async (query: string) =>
      (await cardAt(query)).rows.map((row) => row.split(" · ")[0]);
    expect(await titles("")).toEqual(["One", "Two", "Three", "Four", "Five"]);
    expect(await titles("?n=1")).toEqual(["One"]);
    expect(await titles("?n=10")).toHaveLength(7);
  });

  it("answers 404 for a hidden or unknown user", async () => {
    await seedUser();
    await env.DB.prepare(
      "INSERT INTO users (github_id, name, is_public, created_at) VALUES (2, 'hidden', 0, ?1)",
    )
      .bind(now)
      .run();
    expect(
      (await SELF.fetch("https://music.rising.sh/u/hidden.svg")).status,
    ).toBe(404);
    expect(
      (await SELF.fetch("https://music.rising.sh/u/unknown.svg")).status,
    ).toBe(404);
  });

  it("reads one stored snapshot on the profile, the JSON and the card", async () => {
    await seedUser();
    await seedTracks(["One", "Two", "Three"]);
    const json = await (
      await SELF.fetch("https://music.rising.sh/u/alice.json?period=month")
    ).json<any>();
    expect(json.plays).toBe(6);
    expect(await env.CACHE.get("snap:1:month", "json")).toEqual(json);
    const track = await env.DB.prepare("SELECT id FROM tracks LIMIT 1").first<{
      id: number;
    }>();
    await env.DB.prepare(
      "INSERT INTO plays (user_id, played_at, source_id, track_id) VALUES (1, ?1, 10, ?2)",
    )
      .bind(now - 30, track?.id)
      .run();
    const card = await cardAt("?period=month");
    const profileHtml = await (
      await SELF.fetch("https://earshot.rising.sh/u/alice?period=month")
    ).text();
    const profile = await readPage(profileHtml, "https://earshot.rising.sh");
    const updated = new Date(json.updated_at * 1000)
      .toISOString()
      .slice(0, 16)
      .replace("T", " ");
    expect(card.lines).toContain(
      `${json.plays} plays · ${json.unique_tracks} tracks · ${json.unique_artists} artists · last 30 days`,
    );
    expect(card.lines.at(-1)).toBe(`Updated ${updated} UTC`);
    expect(await textAt(profileHtml, "dd")).toContain(
      json.plays.toLocaleString("en-US"),
    );
    // The profile writes the same instant for a reader: "24 Nov 2026, 16:32".
    const readable = new Date(json.updated_at * 1000).toLocaleString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    });
    expect(await textAt(profileHtml, ".updated")).toEqual([
      `Updated ${readable} UTC`,
    ]);
    // A shared profile link previews as this same card.
    expect(profile.meta.get("og:image")).toBe(
      "https://earshot.rising.sh/u/alice.svg",
    );
    const secondCard = await cardAt("?period=month&n=2");
    expect(secondCard.lines.at(-1)).toBe(`Updated ${updated} UTC`);
  });
});

describe("card text", () => {
  const snapshot = {
    schema: 1,
    user: { name: "alice" },
    period: "week",
    from: now - 7 * 86400,
    to: now,
    plays: 3,
    unique_tracks: 1,
    unique_artists: 1,
    top_tracks: [
      {
        title: "A<&\"' title",
        artist: "An<&\"' artist",
        plays: 3,
        image: null,
      },
    ],
    top_artists: [{ artist: "An<&\"' artist", plays: 3, image: null }],
    daily: [{ day: "2026-11-12", plays: 3 }],
    updated_at: now,
  } satisfies PeriodStats;

  it("shows markup in artist and title as text", async () => {
    const track = { title: `<b>A</b> & "it's"`, artist: "<i>B</i>" };
    const card = await readCard(
      renderCard(
        { ...snapshot, top_tracks: [{ ...track, plays: 3, image: null }] },
        5,
        "light",
      ),
    );
    expect(card.rows).toEqual([`${track.title} · ${track.artist}`]);
  });

  it("cuts text by display width with wide characters counting two", async () => {
    expect(displayWidth("ラーメン")).toBe(8);
    expect(displayWidth("🚀")).toBe(2);
    expect(displayWidth("🫠")).toBe(2);
    expect(displayWidth("❤️")).toBe(2);
    expect(displayWidth("\u{3040}")).toBe(1);
    expect(displayWidth("\u{302e}")).toBe(0);
    expect(displayWidth("\u{e0101}")).toBe(0);
    expect(
      displayWidth("🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}"),
    ).toBe(2);
    expect(displayWidth("\u{17d8}")).toBe(3);
    expect(cutToWidth("ラーメンラーメン", 10)).toBe("ラーメン…");
    expect(cutToWidth("あいうえおかき", 10)).toBe("あいうえ…");
    expect(cutToWidth("plain title", 20)).toBe("plain title");
    const card = await readCard(
      renderCard(
        {
          ...snapshot,
          top_tracks: [
            {
              title: "あいうえおかきくけこさしすせそ",
              artist: "artist",
              plays: 1,
              image: null,
            },
          ],
        },
        5,
        "light",
      ),
    );
    expect(card.rows).toEqual(["あいうえおかきくけこさし… · artist"]);
  });
});
