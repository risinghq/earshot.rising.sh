// Outbound requests in the Worker tests. A test answers the services it
// expects with network.use(); any other request fails the test, so none
// reaches the real Deezer, Apple or GitHub.
import { setupNetwork } from "@msw/cloudflare";
import { http, HttpResponse } from "msw";

export const network = setupNetwork();

// msw's own unhandled-request error leaves the fetch pending in workerd until
// the caller's timeout, so the fallback answers 502 at once and setup.ts fails
// the test with the recorded requests.
export const unanswered: string[] = [];
export const answerUnexpected = http.all("*", ({ request }) => {
  unanswered.push(`${request.method} ${request.url}`);
  return new HttpResponse(null, { status: 502 });
});

export const deezerTrack = (id: number, title = "x") => ({
  id,
  title,
  link: `https://www.deezer.com/track/${id}`,
  preview: `https://cdn.example/${id}.mp3`,
  artist: { name: "Artist" },
  album: { cover_medium: `https://cdn.example/${id}.jpg` },
});

// Deezer answers every track id with a clip named after it.
export const deezerTracks = () =>
  http.get("https://api.deezer.com/track/:id", ({ params }) =>
    HttpResponse.json(deezerTrack(Number(params.id))),
  );
