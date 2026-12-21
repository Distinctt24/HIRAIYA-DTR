import fs from "node:fs";
import path from "node:path";

/**
 * Loads `apps/web/.env.local` explicitly for standalone TypeScript CLI scripts
 * (which do not run inside Next.js's automatic env loader).
 *
 * Rules:
 * - Never overwrites variables already set in `process.env`.
 * - Never prints or logs secret values.
 * - Never falls back to production env files.
 */
export function loadWebEnvLocal(cwd = process.cwd()): {
  envFilePath: string;
  loaded: boolean;
  loadedKeysCount: number;
} {
  const candidates = [
    path.resolve(cwd, ".env.local"),
    path.resolve(cwd, "apps", "web", ".env.local"),
  ];

  const envFilePath = candidates.find((p) => fs.existsSync(p));
  if (!envFilePath) {
    return { envFilePath: candidates[0]!, loaded: false, loadedKeysCount: 0 };
  }

  const content = fs.readFileSync(envFilePath, "utf8");
  let loadedKeysCount = 0;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;

    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined) {
      process.env[key] = value;
      loadedKeysCount += 1;
    }
  }

  return { envFilePath, loaded: true, loadedKeysCount };
}
