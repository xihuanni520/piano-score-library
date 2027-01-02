import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(appDir, "..");
const distDir = path.join(appDir, "web-dist");

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

const filesToCopy = [
  "index.html",
  "hand_animation.js",
  "midi_bluetooth.js",
  "manifest.webmanifest",
  "sw.js",
];

for (const f of filesToCopy) {
  const src = path.join(repoRoot, f);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(distDir, f));
  }
}

for (const d of ["songs", "icons"]) {
  const src = path.join(repoRoot, d);
  if (fs.existsSync(src)) {
    fs.cpSync(src, path.join(distDir, d), { recursive: true });
  }
}

const songFiles = fs.readdirSync(path.join(distDir, "songs"));
console.log(`[prepare-web] Staged web-dist cleanly (${songFiles.length} files in songs/).`);
