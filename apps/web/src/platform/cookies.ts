// Every cookie the Worker sets carries the __Host- prefix, so the browser holds
// it for this origin alone: secure, path /, no Domain.
export const hostCookie = {
  prefix: "host",
  httpOnly: true,
  secure: true,
  sameSite: "Lax",
  path: "/",
} as const;

// deleteCookie must repeat the prefix's attributes, or the browser keeps it.
export const clearHostCookie = {
  prefix: "host",
  secure: true,
  path: "/",
} as const;
