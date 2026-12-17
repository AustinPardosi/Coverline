/**
 * Where sign-in sends the user: `next` (the page the proxy sent them away from) when it is a path inside
 * `home`, their own area; otherwise `home`. So a link never redirects off the site or into another role's area.
 */
export function returnTo(home: string, next: unknown): string {
  if (typeof next !== "string" || next.includes("..") || next.includes("\\")) return home;
  return next === home || next.startsWith(`${home}/`) || next.startsWith(`${home}?`) ? next : home;
}
