export function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/** `bytes` random bytes in base64url, safe in a URL path or a cookie. */
export const randomToken = (bytes: number) =>
  base64url(crypto.getRandomValues(new Uint8Array(bytes)));

export async function sha256Bytes(value: string) {
  return new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );
}
