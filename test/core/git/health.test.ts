import { describe, expect, test } from "vitest";
import { gitFailureMessage, GitHealth } from "../../../src/core/git/health";
import type { Git } from "../../../src/core/git/runner";

/** A git whose every command fails while `broken.now` is set. */
function fakeGit() {
  const broken = { now: false, error: new Error("fatal: not a git repository") };
  const calls: string[][] = [];
  const git: Git = (args) => {
    calls.push([...args]);
    if (broken.now) return Promise.reject(broken.error);
    if (args[0] === "show") return Promise.reject(new Error("fatal: path not in HEAD"));
    return Promise.resolve("ok\n");
  };
  return { git, broken, calls };
}

function health(now: () => number = () => 0) {
  const fake = fakeGit();
  const failures: unknown[] = [];
  let recoveries = 0;
  const h = new GitHealth({
    now,
    git: fake.git,
    failed: (error) => failures.push(error),
    recovered: () => {
      recoveries += 1;
    },
  });
  return { h, fake, failures, recoveries: () => recoveries };
}

describe("FR-13 Edge cases: git missing or failing", () => {
  test("AC-13.4: an ordinary git error, such as a path HEAD lacks, is not a failure", async () => {
    const { h, failures } = health();
    await expect(h.git(["show", "HEAD:new.py"])).rejects.toThrow("path not in HEAD");
    await h.settled();
    expect(h.ok).toBe(true);
    expect(failures).toEqual([]);
  });

  test("AC-13.4: ordinary git errors start at most one check every 5 seconds", async () => {
    let clock = 0;
    const { h, fake } = health(() => clock);
    const probes = (): number =>
      fake.calls.filter((c) => c.join(" ") === "rev-parse --git-dir").length;
    for (let i = 0; i < 5; i += 1) {
      await expect(h.git(["show", `HEAD:new-${String(i)}.py`])).rejects.toThrow();
      await h.settled();
    }
    expect(probes()).toBe(1);
    clock = 5_000;
    await expect(h.git(["show", "HEAD:later.py"])).rejects.toThrow();
    await h.settled();
    expect(probes()).toBe(2);
  });

  test("AC-13.4: a missing git is noticed at once, without waiting for the next check", async () => {
    let clock = 0;
    const { h, fake, failures } = health(() => clock);
    await expect(h.git(["show", "HEAD:new.py"])).rejects.toThrow();
    await h.settled();
    fake.broken.now = true;
    fake.broken.error = Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" });
    clock = 1_000;
    await expect(h.git(["rev-parse", "HEAD"])).rejects.toThrow();
    await h.settled();
    expect(h.ok).toBe(false);
    expect(failures).toHaveLength(1);
  });

  test("AC-13.4: when git stops working, the failure is reported once", async () => {
    let clock = 0;
    const { h, fake, failures } = health(() => (clock += 10_000));
    fake.broken.now = true;
    await expect(h.git(["rev-parse", "HEAD"])).rejects.toThrow();
    await expect(h.git(["ls-files"])).rejects.toThrow();
    await h.settled();
    await expect(h.git(["show", "HEAD:a.py"])).rejects.toThrow();
    await h.settled();
    expect(h.ok).toBe(false);
    expect(failures).toHaveLength(1);
  });

  test("AC-13.4: a missing git is a failure", async () => {
    const { h, fake, failures } = health();
    fake.broken.now = true;
    fake.broken.error = Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" });
    expect(await h.check()).toBe(false);
    expect(failures).toHaveLength(1);
    expect(gitFailureMessage(failures[0])).toBe(
      "Lingr could not find git, so it shows session ghosts only. Install git 2.20 or newer, or set git.path.",
    );
  });

  test("AC-13.4: a failing git's message names its first line of error", () => {
    expect(
      gitFailureMessage(new Error("Command failed: git rev-parse\nfatal: bad object HEAD\n")),
    ).toBe(
      "Lingr: git failed (fatal: bad object HEAD), so Lingr shows session ghosts only until git works again.",
    );
    expect(gitFailureMessage("odd")).toBe(
      "Lingr: git failed (odd), so Lingr shows session ghosts only until git works again.",
    );
  });

  test("AC-13.4: once git works again, a check says so", async () => {
    const { h, fake, failures, recoveries } = health();
    fake.broken.now = true;
    expect(await h.check()).toBe(false);
    fake.broken.now = false;
    expect(await h.check()).toBe(true);
    expect(h.ok).toBe(true);
    expect(recoveries()).toBe(1);
    expect(failures).toHaveLength(1);
  });
});
