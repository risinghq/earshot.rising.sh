import { browserUserAgent, type YouTubeFetcher } from "./youtube";

// A browser keeps a Google session alive by posting to RotateCookies every few
// minutes and keeping the short-lived __Secure-*PSIDTS and SIDCC cookies it
// gets back. A pasted cookie that never does this is signed out within days
// (2026-11-26: dead ten hours after it was set). The body and headers are the
// ones youtube.com's RotateCookiesPage frame sends. youtube.com holds its own
// copy of the session cookies, so they rotate on accounts.youtube.com;
// accounts.google.com answers them with 401.
const rotateOrigin = "https://accounts.youtube.com";
const rotateUrl = `${rotateOrigin}/RotateCookies`;
const rotateReferer = `${rotateOrigin}/RotateCookiesPage?origin=https://www.youtube.com&yt_pid=1`;
const rotateBody = '[000,"-0000000000000000000"]';

const sessionCookieName =
  /^(__Secure-[13]P(SID|APISID|SIDTS|SIDCC)|S?SID|HSID|SSID|S?APISID|SIDCC|LOGIN_INFO)$/;

type CookieJar = Map<string, string>;

function splitPair(text: string) {
  const at = text.indexOf("=");
  if (at < 1) return undefined;
  return { name: text.slice(0, at).trim(), value: text.slice(at + 1).trim() };
}

export function parseCookie(cookie: string): CookieJar {
  const jar: CookieJar = new Map();
  for (const part of cookie.split(";")) {
    const pair = splitPair(part);
    if (pair) jar.set(pair.name, pair.value);
  }
  return jar;
}

function formatCookie(jar: CookieJar) {
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

function expires(attributes: string[], now: number) {
  return attributes.some((attribute) => {
    const pair = splitPair(attribute.toLowerCase());
    if (pair?.name === "max-age") return Number(pair.value) <= 0;
    if (pair?.name === "expires") return Date.parse(pair.value) < now;
    return false;
  });
}

// A deletion is ignored: dropping a session cookie would sign the stored copy
// out for good, while a stale value only fails the next rotation.
function sessionUpdate(setCookie: string, now: number) {
  const [first, ...attributes] = setCookie.split(";");
  const pair = splitPair(first);
  if (!pair || !sessionCookieName.test(pair.name)) return undefined;
  if (pair.value === "" || expires(attributes, now)) return undefined;
  return pair;
}

export function applySetCookies(
  cookie: string,
  setCookies: string[],
  now = Date.now(),
) {
  const jar = parseCookie(cookie);
  for (const setCookie of setCookies) {
    const update = sessionUpdate(setCookie, now);
    if (update) jar.set(update.name, update.value);
  }
  return formatCookie(jar);
}

// Google answers a rotation it considers too early with no new cookies, so an
// unchanged cookie is a normal answer. A failed request keeps the cookie too:
// the history fetch that follows reports a dead session.
export async function rotateCookie(
  cookie: string,
  fetcher: YouTubeFetcher = fetch,
) {
  const response = await fetcher(rotateUrl, {
    method: "POST",
    body: rotateBody,
    headers: {
      cookie,
      "content-type": "application/json",
      origin: rotateOrigin,
      referer: rotateReferer,
      "user-agent": browserUserAgent,
    },
  }).catch(() => undefined);
  await response?.body?.cancel();
  if (!response?.ok) return cookie;
  return applySetCookies(cookie, response.headers.getSetCookie());
}
