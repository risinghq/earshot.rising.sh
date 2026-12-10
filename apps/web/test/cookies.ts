// Reads a response's Set-Cookie lines the way a browser stores them, so a test
// asserts a cookie's value and attributes instead of matching header text.

export interface SetCookie {
  value: string;
  // Attribute names are lowercased; a flag such as HttpOnly maps to "".
  attributes: Map<string, string>;
}

function split(part: string): [string, string] {
  const at = part.indexOf("=");
  return at < 0
    ? [part.trim(), ""]
    : [part.slice(0, at).trim(), part.slice(at + 1).trim()];
}

export function setCookies(response: Response): Map<string, SetCookie> {
  const cookies = new Map<string, SetCookie>();
  for (const line of response.headers.getSetCookie()) {
    const [pair = "", ...attributes] = line.split(";");
    const [name, value] = split(pair);
    cookies.set(name, {
      value,
      attributes: new Map(
        attributes.map((attribute) => {
          const [key, setting] = split(attribute);
          return [key.toLowerCase(), setting];
        }),
      ),
    });
  }
  return cookies;
}

export function cookieValue(response: Response, name: string) {
  return setCookies(response).get(name)?.value;
}

// The Cookie header a browser sends back for the named cookie.
export function cookieFrom(response: Response, name: string) {
  return `${name}=${cookieValue(response, name) ?? ""}`;
}
