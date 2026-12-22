import * as assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { SnapshotStore } from "../../src/core/snapshots/store";
import { ignoreStores } from "../../src/vscode/extension";
import { fixture } from "../helpers/fixture";

const EXTENSION_ID = "gsanole.lingr";

function workspaceRoot(): string {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, "the integration tests run with a workspace folder open");
  return folder.uri.fsPath;
}

async function until(condition: () => Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the condition");
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** Replaces the warning dialog while `body` runs, answering with `answer`. */
async function answeringWarnings(
  answer: string | undefined,
  body: (calls: unknown[][]) => Promise<void>,
): Promise<void> {
  const original = vscode.window.showWarningMessage;
  const calls: unknown[][] = [];
  const stub = (...args: unknown[]): Thenable<string | undefined> => {
    calls.push(args);
    return Promise.resolve(answer);
  };
  vscode.window.showWarningMessage = stub;
  try {
    await body(calls);
  } finally {
    vscode.window.showWarningMessage = original;
  }
}

const snapshotCount = async (root: string): Promise<number> =>
  (await readdir(join(root, ".lingr", "index")).catch(() => [])).length;

suite("FR-12 Snapshot store: workspace", () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension(EXTENSION_ID)?.activate();
  });

  test("AC-12.2: first activation adds .lingr/ to .gitignore, creating it if missing, and tells the user once", async () => {
    const root = workspaceRoot();
    await until(async () =>
      (await readFile(join(root, ".gitignore"), "utf8").catch(() => "")).includes(".lingr/"),
    );

    const folder = await mkdtemp(join(tmpdir(), "lingr-ignore-"));
    try {
      const told: string[] = [];
      await ignoreStores([folder], (message) => told.push(message));
      await ignoreStores([folder], (message) => told.push(message));

      assert.equal(await readFile(join(folder, ".gitignore"), "utf8"), ".lingr/\n");
      assert.equal(told.length, 1);
      assert.match(told[0] ?? "", /\.lingr\/.*\.gitignore/);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  test("AC-12.2, S-6: a folder added to the workspace later gets .lingr/ in its .gitignore", async () => {
    const repo = await fixture().commit("app.py", "print(1)\n").build();
    const count = vscode.workspace.workspaceFolders?.length ?? 0;
    try {
      const added = new Promise<void>((done) => {
        const listener = vscode.workspace.onDidChangeWorkspaceFolders(() => {
          listener.dispose();
          done();
        });
      });
      assert.ok(
        vscode.workspace.updateWorkspaceFolders(count, 0, { uri: vscode.Uri.file(repo.dir) }),
      );
      await added;
      await until(async () =>
        (await readFile(join(repo.dir, ".gitignore"), "utf8").catch(() => "")).includes(".lingr/"),
      );
    } finally {
      const index = vscode.workspace.workspaceFolders?.findIndex((f) => f.uri.fsPath === repo.dir);
      if (index !== undefined && index >= 0) {
        const removed = new Promise<void>((done) => {
          const listener = vscode.workspace.onDidChangeWorkspaceFolders(() => {
            listener.dispose();
            done();
          });
        });
        vscode.workspace.updateWorkspaceFolders(index, 1);
        await removed;
      }
      await repo.cleanup();
    }
  });

  test("AC-12.4: Lingr: Clear Session Snapshots deletes all snapshots after a confirmation", async () => {
    const root = workspaceRoot();
    const store = new SnapshotStore(root);
    await store.write("a.py", "one\n", { time: Date.now(), source: "you" });
    await store.write("b.py", "two\n", { time: Date.now(), source: "external" });

    const before = await snapshotCount(root);
    assert.ok(before >= 2);

    await answeringWarnings(undefined, async (calls) => {
      await vscode.commands.executeCommand("lingr.clearSessionSnapshots");
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0]?.[1], { modal: true });
    });
    assert.equal(await snapshotCount(root), before, "cancelling keeps every snapshot");

    await answeringWarnings("Delete", async () => {
      await vscode.commands.executeCommand("lingr.clearSessionSnapshots");
    });
    assert.equal(await snapshotCount(root), 0);
    assert.deepEqual(await readdir(join(root, ".lingr")), []);
  });

  test("AC-12.4: the command is listed as Lingr: Clear Session Snapshots", () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    const commands = (
      extension?.packageJSON as { contributes?: { commands?: { command: string }[] } }
    ).contributes?.commands;
    assert.deepEqual(
      commands?.filter(({ command }) => command === "lingr.clearSessionSnapshots"),
      [
        {
          command: "lingr.clearSessionSnapshots",
          title: "Clear Session Snapshots",
          category: "Lingr",
        },
      ],
    );
  });
});
