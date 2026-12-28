import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

/** A text file with its line endings as LF, as Windows checkouts may turn them into CRLF. */
const readText = async (path: string): Promise<string> =>
  (await readFile(path, "utf8")).replaceAll("\r\n", "\n");

interface Manifest {
  engines: { vscode: string };
  activationEvents?: string[];
  enabledApiProposals?: string[];
  extensionDependencies?: string[];
  extensionPack?: string[];
  license?: string;
  repository?: { url?: string };
  devDependencies: Record<string, string>;
  contributes: Record<string, unknown>;
}

const manifest = async (): Promise<Manifest> =>
  JSON.parse(await readFile("package.json", "utf8")) as Manifest;

async function sources(): Promise<{ path: string; text: string }[]> {
  const files = (await readdir("src", { recursive: true })).filter((f) => f.endsWith(".ts"));
  return Promise.all(
    files.map(async (f) => ({
      path: f.split("\\").join("/"),
      text: await readFile(join("src", f), "utf8"),
    })),
  );
}

describe("NFR-C Compatibility", () => {
  test("C-1: uses only the stable, public VS Code API, no proposed APIs", async () => {
    const pkg = await manifest();
    expect(pkg.enabledApiProposals).toBeUndefined();
    // The API types are those of the oldest supported engine, so newer API fails type checks.
    expect(pkg.engines.vscode).toBe(`^${pkg.devDependencies["@types/vscode"] ?? ""}`);
    for (const { text } of await sources())
      expect(text).not.toMatch(/vscode\.proposed|enableProposedApi/);
  });

  test("C-2: each release publishes the same build to the Marketplace and Open VSX", async () => {
    const release = await readText(".github/workflows/release.yml");
    // The release runs the full CI first, packages once, and publishes that one file twice.
    expect(release).toMatch(/needs: ci/);
    expect(release.match(/vsce package/g)).toHaveLength(1);
    expect(release).toMatch(/vsce package .*--out lingr\.vsix/);
    expect(release).toMatch(/vsce publish .*--packagePath lingr\.vsix/);
    expect(release).toMatch(/ovsx publish lingr\.vsix/);
  });

  test("C-2: a release without a Marketplace token still publishes to Open VSX and keeps the .vsix", async () => {
    const release = await readText(".github/workflows/release.yml");
    // The token is optional: without it the Marketplace step is skipped (the human uploads
    // the kept .vsix by hand) and Open VSX still gets the same file.
    expect(release).toMatch(/HAS_VSCE_PAT: \$\{\{ secrets\.VSCE_PAT != '' \}\}/);
    expect(release).toMatch(/if: env\.HAS_VSCE_PAT == 'true'\n\s+run: npx vsce publish/);
    const kept = release.indexOf("actions/upload-artifact");
    expect(kept).toBeGreaterThan(release.indexOf("vsce package"));
    expect(kept).toBeLessThan(release.indexOf("vsce publish"));
  });

  test("C-2: a release run keeps one .vsix to download, named lingr-vsix", async () => {
    // The release runs CI too, so CI's own package check must not also be called lingr-vsix.
    const release = await readText(".github/workflows/release.yml");
    const ci = await readText(".github/workflows/ci.yml");
    expect(release.match(/name: lingr-vsix$/gm)).toHaveLength(1);
    expect(ci).not.toMatch(/name: lingr-vsix$/m);
  });

  test("C-3: CI tests Windows, macOS and Linux", async () => {
    const ci = await readText(".github/workflows/ci.yml");
    expect(ci).toMatch(/os: \[ubuntu-latest, macos-latest, windows-latest\]/);
    expect(ci).toMatch(/run: npm run test:integration/);
  });

  test("C-4: installs and runs from Open VSX in VS Code forks", async () => {
    const pkg = await manifest();
    // Nothing a fork may lack: no required extension, no Microsoft-only extension looked up.
    expect(pkg.extensionDependencies ?? []).toEqual([]);
    expect(pkg.extensionPack ?? []).toEqual([]);
    for (const { text } of await sources()) {
      expect(text).not.toMatch(/getExtension(<[^>]*>)?\("(ms-|github\.|vscode\.(?!git"))/);
    }
    // Open VSX requires a license and a repository.
    expect(pkg.license).toBe("MIT");
    expect(pkg.repository?.url).toMatch(/^https:\/\/github\.com\//);
  });

  test("C-6: works for any text file, with no language-specific logic", async () => {
    const pkg = await manifest();
    expect((pkg.activationEvents ?? []).filter((e) => e.startsWith("onLanguage"))).toEqual([]);
    expect(pkg.contributes.languages).toBeUndefined();
    for (const { path, text } of await sources()) {
      // No language named in code: no languageId compared with a literal.
      expect(text, path).not.toMatch(
        /languageId\s*[!=]==?\s*["'`]|["'`]\s*[!=]==?\s*\S*languageId/,
      );
      expect(text, path).not.toMatch(/\blanguage:\s*"/);
      // The Lingr view only copies the language of its file, for highlighting (AC-9.1).
      if (path !== "vscode/lingrView.ts") expect(text, path).not.toMatch(/languageId/);
    }
  });
});
