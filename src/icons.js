"use strict";

// Inline geometry only. An external SVG <use> can block hidden popup startup.
// Coordinates are in a 24-unit square. IDs stored in copy settings are stable.
// Generated from icons/actions/*.svg and dev/icons.js.tmpl by npm run icons.
// prettier-ignore
const iconPaths = Object.freeze({
  settings: "M9.5 2.5h5l.6 2.9 2.1 1.2 2.8-.9 2.2 4-2.2 2v1l2.2 2-2.2 4-2.8-1-2.1 1.2-.6 2.6h-5l-.6-2.6-2.1-1.2-2.8 1-2.2-4 2.2-2v-1l-2.2-2 2.2-4 2.8.9 2.1-1.2ZM8.6 12a3.4 3.4 0 1 0 6.8 0 3.4 3.4 0 1 0-6.8 0",
  folder: "M2.5 19V6a2 2 0 0 1 2-2h5l2.5 3h6q2 0 2 2M2.5 19h17l3-8h-17Z",
  file: "M18 17v2q0 2-2 2H5q-2 0-2-2V5q0-2 2-2h7l5 5h-5V3M9 15l3-3h10m-3-3 3 3-3 3",
  setupTab: "M3 6l2 2 4-5M3 16l2 2 4-5M13 6h8M13 16h8",
  pathCopy: "M6 16H5q-2 0-2-2V5q0-2 2-2h8q2 0 2 2v1M9 9h8l4 4v6q0 2-2 2h-8q-2 0-2-2ZM17 9v4h4",
  conversion: "M3 7h18l-4-4m4 14H3l4 4",
  badge: "M3 5q0-2 2-2h7l9.5 9.5-9 9L3 12ZM7 8.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0",
  diff: "M4 3h11l5 5v13H4ZM15 3v5h5M7.5 9H12M7.5 15H13M10.25 12.25v5.5",
  appearance: "M4 4h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM12 17v4m-5 0h10",
  transfer: "M7 19V3L3 7m4-4 4 4m6-2v16l4-4m-4 4-4-4",
  debug: "M8 9h8q2 0 2 2v4a6 6 0 0 1-12 0v-4q0-2 2-2ZM9 9V7a3 3 0 1 1 6 0v2M8 3l2 2m6-2-2 2M6 11 3 9m3 6H2m5 3-3 3m14-10 3-2m-3 6h4m-5 3 3 3M12 13v7",
  guide: "M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15",
  external: "M9 5H4v15h15v-5M10 14 21 3m-7 0h7v7",
  link: "M9 9 14 4a4.25 4.25 0 0 1 6 6l-3 3M15 15l-5 5a4.25 4.25 0 0 1-6-6l3-3M8.5 15.5l7-7",
  path: "M3 3h9v6H3ZM6 9v9h6m0-4h9v7h-9Z",
  folderLink: "M9 19H3V5h7l2 3h8v2M15 14h-2a3 3 0 0 0 0 6h2m3-6h1a3 3 0 1 1 0 6h-1m-4-3h4",
  markdown: "M3 19V5l5 7 5-7v14M19 6v12m-3-3 3 3 3-3",
  pathLink: "M3 3h8v6H3ZM6 9v9h2m7-4h-2a3 3 0 1 0 0 6h2m3-6h1a3 3 0 1 1 0 6h-1m-4-3h4",
  web: "M2.5 12a9.5 9.5 0 1 0 19 0 9.5 9.5 0 1 0-19 0M12 2.5q-8 9.5 0 19 8-9.5 0-19M3 12h18",
  name: "M4 3h10l6 6v12H4ZM14 3v6h6M8 13h8m-8 4h5",
  fileLink: "M8 20H4V3h9l5 5v2M13 3v5h5M14 14h-1a3 3 0 1 0 0 6h1m4-6h1a3 3 0 1 1 0 6h-1m-4-3h4",
  local: "M3 5h18v11H3ZM2 20h20M9 10h6m-2-2 2 2-2 2",
  dual: "M4 20v-5q0-4 4-4h11m-4-4 4 4-4 4M4 15v-7q0-3 3-3h3M8 2l3 3-3 3",
  up: "M12 21V4L5 11m7-7 7 7",
  down: "M12 3v17l-7-7m7 7 7-7",
  grip: "M9 5h.4m5.2 0h.4M9 12h.4m5.2 0h.4M9 19h.4m5.2 0h.4",
  chevron: "M9 5l7 7-7 7",
  close: "M5 5l14 14M5 19 19 5",
});

function knownIcon(id) {
  return typeof id === "string" && Object.hasOwn(iconPaths, id);
}

function addIcon(element, id, size = 18, append = false) {
  if (!knownIcon(id)) return;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [name, value] of Object.entries({
    "aria-hidden": "true",
    viewBox: "0 0 24 24",
    width: size,
    height: size,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 2,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  }))
    svg.setAttribute(name, value);
  svg.dataset.icon = id;
  svg.classList.add("boxutils-icon");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", iconPaths[id]);
  svg.append(path);
  if (append) element.append(svg);
  else element.prepend(svg);
  return svg;
}
