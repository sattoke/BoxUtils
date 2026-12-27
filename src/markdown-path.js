"use strict";

// Input is an unmodified attribute, never the browser-resolved .href/.src.
function markdownPath(raw) {
  if (
    typeof raw !== "string" ||
    !raw ||
    raw.length > 4096 ||
    raw.trim() !== raw ||
    /[\\\0-\x1f\x7f]/.test(raw)
  )
    return null;
  const hash = raw.indexOf("#");
  const path = hash < 0 ? raw : raw.slice(0, hash);
  if (!path || path.startsWith("/") || path.includes("?")) return null;
  const parts = path.split("/");
  if (!parts.at(-1)) parts.pop();
  if (parts.length > 64) return null;
  const steps = [];
  for (const part of parts) {
    let name;
    try {
      name = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (!name || /[\\/:\0-\x1f\x7f]/.test(name)) return null;
    if (name === ".") continue;
    if (name === ".." && steps.length && steps.at(-1) !== "..") steps.pop();
    else steps.push(name);
  }
  return {
    steps,
    folder:
      path.endsWith("/") ||
      /^(\.|\.\.)$/.test(decodeURIComponent(parts.at(-1))),
    fragment: hash < 0 ? "" : raw.slice(hash),
  };
}
