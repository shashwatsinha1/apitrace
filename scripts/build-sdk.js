import { spawnSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

await rm(new URL("../dist/", import.meta.url), { recursive: true, force: true });

for (const config of ["tsconfig.esm.json", "tsconfig.cjs.json"]) {
  const result = spawnSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", config], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

await mkdir(new URL("../dist/cjs/", import.meta.url), { recursive: true });
await writeFile(new URL("../dist/cjs/package.json", import.meta.url), '{\n  "type": "commonjs"\n}\n');
console.log("SDK built in dist/esm and dist/cjs.");
