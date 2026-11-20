import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
const repo = process.argv[2];
if (!repo || !existsSync(join(repo, "banklink/website/package.json")))
  throw new Error("Pass the Aurvex checkout path.");
const target = resolve(repo, "banklink/website/src/components/examples/lending");
mkdirSync(target, { recursive: true });
for (const file of ["LendscopeApp.tsx", "model.ts", "lendscope.css"])
  copyFileSync(resolve("shared", file), join(target, file));
console.log("Synchronized the Lendscope interface and model.");
