import mermaid from "mermaid";

// Loaded on demand by the local reader worker. No interaction plugins.
self.drawDiagram = async (text, dark) => {
  if (
    /^\s*---|%%\s*\{|(?:^|;)\s*click\s|@import|url\s*\(|<\s*(?:img|image|script|a)\b/im.test(
      text,
    )
  )
    return null;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "stricter",
    theme: dark ? "dark" : "default",
    maxTextSize: 12000,
    maxEdges: 300,
    suppressErrorRendering: true,
  });
  const { svg } = await mermaid.render("diagram", text);
  // Only accept self-contained static drawings. Never insert SVG into the page.
  if (
    !svg.startsWith("<svg ") ||
    svg.length > 2000000 ||
    /@import|url\s*\(\s*(?!#)|<\s*(?:script|image|foreignObject|a|animate\w*|set|use)\b|\b(?:href|src|on\w+)\s*=/i.test(
      svg,
    )
  )
    return null;
  // A percentage width collapses inside a shrink-to-fit zoom button.
  const root = svg.slice(0, svg.indexOf(">"));
  const size = root
    .match(/ viewBox="[^"]+"/)?.[0]
    .split('"')[1]
    .split(/\s+/)
    .map(Number);
  if (size?.length !== 4 || !size.every(Number.isFinite)) return null;
  const [, , width, height] = size;
  if (width <= 0 || height <= 0 || Math.max(width, height) > 20000) return null;
  return (
    root.replace(/ (?:width|height)="[^"]*"/g, "") +
    ' width="' +
    width +
    '" height="' +
    height +
    '"' +
    svg.slice(root.length)
  );
};
