import { execFile } from "node:child_process";
import { access, readFile, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";

// T-7 pre-release: what the Marketplace and Open VSX listings show, and what the .vsix holds.

const run = promisify(execFile);

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

/** A text file with its line endings as LF, as Windows checkouts may turn them into CRLF. */
const readText = async (path: string): Promise<string> =>
  (await readFile(path, "utf8")).replaceAll("\r\n", "\n");

interface Manifest {
  name: string;
  displayName: string;
  description: string;
  version: string;
  publisher: string;
  icon?: string;
  categories: string[];
  keywords?: string[];
  galleryBanner?: { color?: string; theme?: string };
  contributes: {
    commands: { title: string; category?: string }[];
    configuration: { properties: Record<string, unknown> };
  };
}

const manifest = async (): Promise<Manifest> =>
  JSON.parse(await readFile("package.json", "utf8")) as Manifest;

/** Width and height of a PNG, from its IHDR chunk. */
async function pngSize(path: string): Promise<{ width: number; height: number }> {
  const bytes = await readFile(path);
  expect(bytes.subarray(1, 4).toString("latin1")).toBe("PNG");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** The Marketplace's categories: it rejects an extension listing any other. */
const MARKETPLACE_CATEGORIES = [
  "Azure",
  "Data Science",
  "Debuggers",
  "Education",
  "Extension Packs",
  "Formatters",
  "Keymaps",
  "Language Packs",
  "Linters",
  "Machine Learning",
  "Notebooks",
  "Other",
  "Programming Languages",
  "SCM Providers",
  "Snippets",
  "Testing",
  "Themes",
  "Visualization",
  "AI",
  "Chat",
];

describe("T-7 Pre-release listing and package", () => {
  test("T-7: the manifest is ready for the 0.9.1 pre-release listing", async () => {
    const pkg = await manifest();
    expect(pkg.version).toBe("0.9.1");
    expect(pkg.publisher).toBe("gsanole");
    expect(pkg.displayName).toBe("Lingr");
    expect(pkg.description.length).toBeGreaterThan(40);
    expect(pkg.description.length).toBeLessThanOrEqual(200);
    expect(pkg.categories.length).toBeGreaterThan(0);
    for (const category of pkg.categories) expect(MARKETPLACE_CATEGORIES).toContain(category);
    expect(pkg.keywords?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(pkg.keywords?.length ?? 0).toBeLessThanOrEqual(30);
    expect(pkg.galleryBanner?.color).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(["dark", "light"]).toContain(pkg.galleryBanner?.theme);
    // The stores show a square PNG icon of at least 128 pixels.
    expect(pkg.icon).toBe("media/icon.png");
    const { width, height } = await pngSize(pkg.icon ?? "");
    expect(width).toBe(height);
    expect(width).toBeGreaterThanOrEqual(128);
  });

  test("T-7: the README shows ghosts appearing, states the privacy promise, and lists every command and setting", async () => {
    const pkg = await manifest();
    const readme = await readText("README.md");
    expect(readme.toLowerCase()).toContain("your code never leaves your machine");
    // The demo GIF, linked relatively so vsce points the stores at the repository's copy.
    expect(readme).toMatch(/!\[[^\]]+\]\(media\/demo\.gif\)/);
    const gif = await readFile("media/demo.gif");
    expect(gif.subarray(0, 6).toString("latin1")).toMatch(/^GIF8[79]a$/);
    expect((await stat("media/demo.gif")).size).toBeLessThan(5 * 1024 * 1024);
    // The stores reject SVG images and images served over plain http.
    expect(readme).not.toMatch(/!\[[^\]]*\]\([^)]*\.svg\)/i);
    expect(readme).not.toMatch(/!\[[^\]]*\]\(http:/i);
    for (const { title, category } of pkg.contributes.commands) {
      expect(readme).toContain(`${category ?? "Lingr"}: ${title}`);
    }
    for (const key of Object.keys(pkg.contributes.configuration.properties)) {
      expect(readme).toContain(`\`${key}\``);
    }
    expect(readme).toMatch(/git 2\.20/);
  });

  test("T-7: the CHANGELOG describes the version being released", async () => {
    const pkg = await manifest();
    const changelog = await readText("CHANGELOG.md");
    const heading = new RegExp(`^## \\[${pkg.version.replaceAll(".", "\\.")}\\]`, "m");
    expect(changelog).toMatch(heading);
    // The newest version comes first.
    expect(changelog.match(/^## \[[^\]]+\]/m)?.[0]).toBe(`## [${pkg.version}]`);
  });

  test(
    "T-7: the .vsix holds only the bundle, the manifest, the icon and the docs",
    { timeout: 60_000 },
    async () => {
      // vsce lists only files that exist: CI runs these tests before the bundle is built.
      if (!(await exists("dist/extension.js"))) await run(process.execPath, ["esbuild.mjs"]);
      const { stdout } = await run(
        process.platform === "win32" ? "npx.cmd" : "npx",
        ["vsce", "ls", "--no-dependencies"],
        { shell: process.platform === "win32" },
      );
      const files = stdout.split(/\r?\n/).filter(Boolean).sort();
      expect(files).toEqual([
        "CHANGELOG.md",
        "LICENSE",
        "README.md",
        "dist/extension.js",
        "media/icon.png",
        "package.json",
      ]);
      // CI packages each commit the way a release does, so a listing vsce rejects fails early.
      const ci = await readText(".github/workflows/ci.yml");
      expect(ci).toMatch(/vsce package --no-dependencies --pre-release --out lingr\.vsix/);
      const release = await readText(".github/workflows/release.yml");
      expect(release).toMatch(/vsce package --no-dependencies/);
    },
  );
});
