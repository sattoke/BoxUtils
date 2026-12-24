"use strict";

// 共有用のルートと、この端末で使う絶対パスを区別する。
const DRIVE_DEFAULTS = {
  boxdrive_win: "%USERPROFILE%\\Box",
  boxdrive_win_absolute: "",
  boxdrive_mac: "~/Library/CloudStorage/Box-Box",
  boxdrive_mac_old: "~/Box",
};

function isAbsoluteWindowsRoot(root) {
  const path = root.replaceAll("/", "\\");
  if (/%[^%\\]+%/.test(path)) return false;
  const drive = /^[a-z]:\\/i.test(path);
  const unc = /^\\\\[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\\[^\\]+/i.test(path);
  if (!drive && !unc) return false;
  return !(drive ? path.slice(3) : path.slice(2))
    .split("\\")
    .some((part) => /[<>:"|?*\x00-\x1f]|[. ]$/.test(part));
}

function driveRoot(name, roots = {}) {
  if (name === "boxdrive_win_absolute" || name === "boxdrive_win_file_url") {
    const root = roots.boxdrive_win_absolute || roots.boxdrive_win || "";
    return isAbsoluteWindowsRoot(root) ? root : null;
  }
  return roots[name] || DRIVE_DEFAULTS[name];
}

function drivePath(name, roots, parts) {
  const windows = name.startsWith("boxdrive_win");
  const separator = windows ? "\\" : "/";
  const root = driveRoot(name, roots);
  if (!root) return null;
  const base = windows ? root.replaceAll("/", "\\") : root;
  const prefix = base.replace(windows ? /\\+$/ : /\/+$/, "");
  const path = parts.length ? [prefix, ...parts].join(separator) : base;
  if (name !== "boxdrive_win_file_url") return path;

  // ドライブ名・UNC ホストと区切りは維持し、各パス要素を一度だけエンコードする。
  const unc = path.startsWith("\\\\");
  const [head, ...segments] = (unc ? path.slice(2) : path).split("\\");
  return (
    (unc ? "file://" : "file:///") +
    head +
    "/" +
    segments.map(encodeURIComponent).join("/")
  );
}
