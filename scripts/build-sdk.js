import { spawnSync } from "node:child_process";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

await rm(new URL("../sdk/dist/", import.meta.url), { recursive: true, force: true });
const commonJsSource = new URL("../sdk/index.cts", import.meta.url);
await copyFile(new URL("../sdk/index.ts", import.meta.url), commonJsSource);

try {
  for (const config of ["tsconfig.esm.json", "tsconfig.cjs.json"]) {
    const result = spawnSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", config], {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      stdio: "inherit",
    });
    if (result.status !== 0) throw new Error(`SDK TypeScript build failed for ${config}.`);
  }
} finally {
  await rm(commonJsSource, { force: true });
}

await mkdir(new URL("../sdk/dist/cjs/", import.meta.url), { recursive: true });
console.log("SDK built in sdk/dist/esm and sdk/dist/cjs.");
