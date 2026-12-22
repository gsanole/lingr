// Records media/demo.gif (T-7): an agent edits a file open in VS Code, and Lingr shows the
// incoming lines, the lines it removed, and an older commit ghost. Run with
// `npm run demo:record` on Linux, which needs Xvfb (xvfb-run) and ffmpeg with x11grab.
//
// The demo repository has two commits by Dana, dated a day and an hour ago. VS Code opens
// it with its own settings, so the recording is the same on every machine. The scenario
// (scenario.ts) runs inside VS Code; the two sides signal each other through files.
import { execFile, spawn } from "node:child_process";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { runTests } from "@vscode/test-electron";
import { COMMITTED, FIRST, SIGNAL } from "./demo-files";

const run = promisify(execFile);
const WIDTH = 1280;
const HEIGHT = 720;
const HOUR = 3600;

const SETTINGS = {
  "workbench.colorTheme": "Default Dark Modern",
  "workbench.startupEditor": "none",
  "workbench.tips.enabled": false,
  "workbench.activityBar.location": "hidden",
  "workbench.layoutControl.enabled": false,
  "workbench.secondarySideBar.defaultVisibility": "hidden",
  "window.commandCenter": false,
  "window.newWindowDimensions": "fullscreen",
  "chat.disableAIFeatures": true,
  "chat.commandCenter.enabled": false,
  "editor.fontSize": 17,
  "editor.lineHeight": 26,
  "editor.minimap.enabled": false,
  "editor.stickyScroll.enabled": false,
  "editor.renderWhitespace": "none",
  "breadcrumbs.enabled": false,
  // VS Code's own change markers in the gutter would sit beside Lingr's.
  "scm.diffDecorations": "none",
  "extensions.ignoreRecommendations": true,
  "telemetry.telemetryLevel": "off",
  "update.mode": "none",
};

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

async function waitFor(path: string): Promise<void> {
  while (!(await exists(path))) await new Promise((done) => setTimeout(done, 100));
}

/** A repository with `payments.py` committed twice by Dana. */
async function demoRepository(dir: string): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const git = (args: string[], when?: number) =>
    run("git", args, {
      cwd: dir,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Dana",
        GIT_AUTHOR_EMAIL: "dana@example.com",
        GIT_COMMITTER_NAME: "Dana",
        GIT_COMMITTER_EMAIL: "dana@example.com",
        ...(when === undefined
          ? {}
          : { GIT_AUTHOR_DATE: `@${String(when)}`, GIT_COMMITTER_DATE: `@${String(when)}` }),
      },
    });
  await git(["init", "--quiet", "--initial-branch=main"]);
  // Lingr's store is ignored already, so Lingr has no first-run notice to show.
  await writeFile(join(dir, ".gitignore"), ".lingr/\n");
  await writeFile(join(dir, "payments.py"), FIRST);
  await git(["add", "."]);
  await git(["commit", "--quiet", "--no-verify", "-m", "Add charge"], now - 26 * HOUR);
  await writeFile(join(dir, "payments.py"), COMMITTED);
  await git(["commit", "--quiet", "--no-verify", "-am", "Drop debug logging"], now - HOUR);
}

/** Records the display until `done` appears, into `out` (lossless, for the GIF pass). */
async function record(signals: string, out: string): Promise<void> {
  await waitFor(join(signals, SIGNAL.ready));
  const ffmpeg = spawn(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-y",
      "-f",
      "x11grab",
      "-video_size",
      `${String(WIDTH)}x${String(HEIGHT)}`,
      "-draw_mouse",
      "0",
      "-framerate",
      "15",
      "-i",
      process.env.DISPLAY ?? ":99",
      "-c:v",
      "ffv1",
      out,
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  const closed = new Promise<void>((done, fail) => {
    ffmpeg.on("error", fail);
    ffmpeg.on("close", () => {
      done();
    });
  });
  await new Promise((done) => setTimeout(done, 1000));
  await writeFile(join(signals, SIGNAL.go), "");
  await waitFor(join(signals, SIGNAL.done));
  ffmpeg.stdin.end("q");
  await closed;
}

/** Turns the recording into a GIF with a palette made for it. */
async function toGif(video: string, gif: string): Promise<void> {
  const filters = "fps=10,scale=960:-1:flags=lanczos";
  const palette = `${video}.png`;
  await run("ffmpeg", [
    "-loglevel",
    "error",
    "-y",
    "-i",
    video,
    "-vf",
    `${filters},palettegen=stats_mode=diff`,
    palette,
  ]);
  await run("ffmpeg", [
    "-loglevel",
    "error",
    "-y",
    "-i",
    video,
    "-i",
    palette,
    "-lavfi",
    `${filters} [x]; [x][1:v] paletteuse=dither=none:diff_mode=rectangle`,
    gif,
  ]);
}

async function main(): Promise<void> {
  const root = resolve(__dirname, "../../..");
  const work = await mkdtemp(join(tmpdir(), "lingr-demo-"));
  const repo = join(work, "shop");
  const signals = join(work, "signals");
  const userData = join(work, "user-data");
  await Promise.all([
    mkdir(repo),
    mkdir(signals),
    mkdir(join(userData, "User"), { recursive: true }),
  ]);
  await writeFile(join(userData, "User", "settings.json"), JSON.stringify(SETTINGS, null, 2));
  await demoRepository(repo);
  const video = join(work, "demo.mkv");
  try {
    await Promise.all([
      runTests({
        version: process.env.VSCODE_VERSION ?? "stable",
        extensionDevelopmentPath: root,
        extensionTestsPath: resolve(__dirname, "scenario.js"),
        extensionTestsEnv: { LINGR_DEMO_SIGNALS: signals },
        launchArgs: [
          repo,
          // No installed extensions, so VS Code shows no notice about disabling them.
          `--extensions-dir=${join(work, "extensions")}`,
          "--disable-workspace-trust",
          `--user-data-dir=${userData}`,
        ],
      }),
      record(signals, video),
    ]);
    await toGif(video, join(root, "media", "demo.gif"));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
