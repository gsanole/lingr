import { readdir, readFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { join } from "node:path";
import * as esbuild from "esbuild";
import { beforeAll, describe, expect, test } from "vitest";

/** Network modules (S-1): none may reach the bundle, directly or through a dependency. */
const NETWORK = new Set(["http", "https", "http2", "net", "tls", "dgram", "dns", "inspector"]);
const NETWORK_PACKAGES = /^(undici|node-fetch|axios|got|ws|request|superagent|cross-fetch)(\/|$)/;

/** Node modules the bundle may use: files, paths, processes for git, hashing and compression. */
const ALLOWED = new Set([
  "vscode",
  "assert",
  "child_process",
  "crypto",
  "events",
  "fs",
  "fs/promises",
  "os",
  "path",
  "stream",
  "util",
  "zlib",
]);

/** Telemetry, analytics and crash reporting packages and APIs (S-7). */
const TELEMETRY_PACKAGES =
  /^(@vscode\/extension-telemetry|vscode-extension-telemetry|applicationinsights|@sentry\/|posthog|mixpanel|@segment\/|analytics-node|bugsnag|@bugsnag\/|rollbar|@datadog\/)/;
const TELEMETRY_API =
  /createTelemetryLogger|telemetryLevel|isTelemetryEnabled|onDidChangeTelemetryEnabled/;

const bare = (path: string): string => path.replace(/^node:/, "");

let externals: string[] = [];
let bundle = "";

beforeAll(async () => {
  const result = await esbuild.build({
    entryPoints: ["src/vscode/extension.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    external: ["vscode"],
    write: false,
    metafile: true,
    logLevel: "silent",
  });
  externals = [
    ...new Set(
      Object.values(result.metafile.inputs).flatMap((input) =>
        input.imports.filter((i) => i.external === true).map((i) => bare(i.path)),
      ),
    ),
  ].sort();
  bundle = result.outputFiles.map((file) => file.text).join("\n");
});

async function sources(dir: string): Promise<string[]> {
  const files = await readdir(dir, { recursive: true });
  return Promise.all(
    files.filter((f) => f.endsWith(".ts")).map((f) => readFile(join(dir, f), "utf8")),
  );
}

describe("S-1, S-7 No network, no telemetry", () => {
  test("S-1: the extension bundle, dependencies included, imports no network module", () => {
    expect(externals.length).toBeGreaterThan(0);
    const network = externals.filter((path) => NETWORK.has(path) || NETWORK_PACKAGES.test(path));
    expect(network).toEqual([]);
    // Every module the bundle loads at runtime is one reviewed here.
    const unknown = externals.filter((path) => !ALLOWED.has(path));
    expect(unknown).toEqual([]);
    expect(externals.every((path) => path === "vscode" || builtinModules.includes(path))).toBe(
      true,
    );
  });

  test("S-1: the extension bundle uses no network global", () => {
    expect(bundle).not.toMatch(/\bfetch\s*\(/);
    expect(bundle).not.toMatch(/\bXMLHttpRequest\b/);
    expect(bundle).not.toMatch(/\bWebSocket\b/);
    expect(bundle).not.toMatch(/\bEventSource\b/);
  });

  test("S-7: there is no telemetry, analytics or crash reporting of any kind", async () => {
    const pkg = JSON.parse(await readFile("package.json", "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    // The only runtime dependency is the diff library (build spec).
    expect(Object.keys(pkg.dependencies ?? {})).toEqual(["diff"]);
    const all = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
    expect(all.filter((name) => TELEMETRY_PACKAGES.test(name))).toEqual([]);
    for (const source of await sources("src")) expect(source).not.toMatch(TELEMETRY_API);
    expect(bundle).not.toMatch(TELEMETRY_API);
  });
});
