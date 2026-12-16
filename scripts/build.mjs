/** Build dist/ for LearnHarness: main.js (browser ESM), backend.cjs (Node CJS), styles.css. */
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, "dist");

// Never build into a symlink or over plugin data (dist/ and data/ are siblings in an installed plugin).
try {
  if (fs.lstatSync(output).isSymbolicLink()) throw new Error("Refusing to build into a linked dist/.");
  if (fs.existsSync(path.join(output, "data"))) throw new Error("Refusing to build over dist/data/. Move it out of dist/ first.");
} catch (error) { if (error.code !== "ENOENT") throw error; }
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

const common = { bundle: true, target: "es2022", minify: true, legalComments: "eof", logLevel: "warning", absWorkingDir: root };
await build({ ...common, entryPoints: { main: "src/frontend/main.ts" }, outdir: output, format: "esm", platform: "browser" });
await build({ ...common, entryPoints: ["src/backend/backend.ts"], outfile: path.join(output, "backend.cjs"), format: "cjs", platform: "node", target: "node20" });
fs.copyFileSync(path.join(root, "src/frontend/styles.css"), path.join(output, "styles.css"));
for (const file of ["manifest.json", "README.md", "LICENSE"]) {
  if (fs.existsSync(path.join(root, file))) fs.copyFileSync(path.join(root, file), path.join(output, file));
}

const size = file => fs.statSync(path.join(output, file)).size;
console.log(`Built ${output}`);
console.log(`main.js ${size("main.js")} B · backend.cjs ${size("backend.cjs")} B · styles.css ${size("styles.css")} B`);
