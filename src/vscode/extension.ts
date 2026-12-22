// Activate / deactivate, wiring only.
import * as vscode from "vscode";
import { gitFailureMessage } from "../core/git/health";
import { choosePalette, type ThemeKind } from "../core/palette";
import type { Settings } from "../core/settings";
import type { FileNote } from "../core/status";
import { ensureStoreIgnored } from "../core/snapshots/gitignore";
import { SAVE_WAIT_MS } from "../core/snapshots/recorder";
import type { Mark } from "../core/surface/marks";
import { PEEK_SCHEME, RemovedLines, SHOW_REMOVED } from "./codelens";
import { Decorations, type IncomingStyle, type Look } from "./decorations";
import { watchWorkspace } from "./events";
import {
  LingrView,
  OPEN_VIEW,
  sourceOf,
  VIEW_SCHEME,
  type Painted,
  type ViewLineReport,
  type ViewStyle,
} from "./lingrView";
import { type Folder, Folders, storeFor } from "./folders";
import { loadSettings, SECTION, updateSetting } from "./settings";
import { StatusBar, TOGGLE } from "./statusBar";
import { type RefreshEvent, Surface } from "./surface";

const CLEAR_COMMAND = "lingr.clearSessionSnapshots";
const SET_LOOKBACK = "lingr.setLookback";
const DELETE = "Delete";
/** How long a change back to the saved text waits for a save before it refreshes the file. */
const REVERT_WAIT_MS = 500;

/** How often the `time` palette checks whether day or night has started (AC-10.3). */
const CLOCK_MS = 60_000;

/** What Lingr shows, for its integration and performance tests. */
export interface LingrApi {
  readonly onDidRefresh: vscode.Event<RefreshEvent>;
  shown(
    uri: vscode.Uri,
  ): { incoming: readonly number[]; marks: readonly Mark[]; note?: FileNote } | undefined;
  /** The incoming lines set on a visible editor of `uri`. */
  decorated(uri: vscode.Uri): readonly number[] | undefined;
  incomingStyle(): IncomingStyle;
  statusBar(): { text: string; tooltip: string; command: string | undefined };
  /** Warnings shown to the user this session. */
  warnings(): readonly string[];
  /** What each line of an open Lingr view shows. */
  viewLines(view: vscode.Uri): readonly ViewLineReport[] | undefined;
  viewStyle(): ViewStyle;
  /** The lines each kind of line was last painted on in an open Lingr view. */
  viewPainted(view: vscode.Uri): Painted | undefined;
  /** Lines of a Lingr view whose attribution a click showed, and clicks on its header. */
  viewClicks(): { attribution: readonly number[]; lookback: number };
  /** Error messages shown to the user (AC-13.4). */
  errors(): readonly string[];
}

export function activate(context: vscode.ExtensionContext): LingrApi {
  let settings = loadSettings().settings;
  const warnings: string[] = [];
  const warned = new Set<string>();
  const warnClamped = (clamped: readonly string[]): void => {
    for (const key of clamped) {
      const value = JSON.stringify(vscode.workspace.getConfiguration(SECTION).get(key));
      if (warned.has(`${key}=${value}`)) continue;
      warned.add(`${key}=${value}`);
      const message = clampMessage(key, settings);
      warnings.push(message);
      void vscode.window.showWarningMessage(message);
    }
  };
  const first = loadSettings();
  warnClamped([...first.clamped, ...first.invalidColors]);
  const errors: string[] = [];
  const inFolder = (folder: Folder) => (document: vscode.TextDocument) =>
    folder.pathOf(document.uri.fsPath) !== undefined;

  const folders = new Folders({
    enabled: () => settings.enabled,
    recorded: (file) => {
      void surface.refreshVisible("disk", (document) => document.uri.fsPath === file);
    },
    gitChanged: (folder) => {
      void surface.refreshVisible("git", inFolder(folder));
    },
    // AC-13.4: one error message, then session ghosts only until git works again.
    gitFailed: (folder, error) => {
      report(error);
      if (errors.length === 0) {
        const message = gitFailureMessage(error);
        errors.push(message);
        void vscode.window.showErrorMessage(message);
      }
      void surface.refreshVisible("git", inFolder(folder));
    },
    gitRecovered: (folder) => {
      void surface.refreshVisible("git", inFolder(folder));
    },
    exclude: (folder) => loadSettings(folder).settings.exclude,
    report,
  });
  const decorations = new Decorations(lookFor(settings));
  const lenses = new RemovedLines({ marks: (uri) => surface.marks(uri) });
  /** Revert checks waiting to run, and files whose save is being recorded, by URI. */
  const reverts = new Map<string, ReturnType<typeof setTimeout>>();
  const saving = new Map<string, number>();
  const surface: Surface = new Surface({
    folders,
    decorations,
    lenses,
    settings: () => settings,
    report,
    viewSources: () =>
      vscode.window.visibleTextEditors
        .filter((editor) => editor.document.uri.scheme === VIEW_SCHEME)
        .map((editor) => sourceOf(editor.document.uri)),
  });
  const view = new LingrView({
    surface,
    settings: () => settings,
    look: () => lookFor(settings),
    setLookback,
    report,
  });
  const statusBar = new StatusBar();
  /** The status bar follows Lingr's state and the active file (FR-13). */
  const updateStatus = (): void => {
    const active = vscode.window.activeTextEditor?.document.uri;
    statusBar.update(settings.enabled, active && surface.shown(active)?.note);
  };
  updateStatus();

  let clock: ReturnType<typeof setInterval> | undefined;
  const setPalette = (): void => {
    decorations.setLook(lookFor(settings));
    view.setLook(lookFor(settings));
  };
  const repaint = (): void => {
    setPalette();
    clearInterval(clock);
    clock = settings.theme === "time" ? setInterval(setPalette, CLOCK_MS) : undefined;
  };
  repaint();

  context.subscriptions.push(
    folders,
    decorations,
    lenses,
    surface,
    view,
    statusBar,
    surface.onDidRefresh((event) => {
      view.sourceChanged(vscode.Uri.parse(event.uri));
      updateStatus();
    }),
    vscode.window.onDidChangeActiveTextEditor(updateStatus),
    new vscode.Disposable(() => {
      clearInterval(clock);
    }),
    vscode.languages.registerCodeLensProvider({ scheme: "file" }, lenses),
    vscode.languages.registerHoverProvider({ scheme: "file" }, lenses),
    vscode.workspace.registerTextDocumentContentProvider(PEEK_SCHEME, lenses),
    vscode.workspace.registerTextDocumentContentProvider(VIEW_SCHEME, view),
    vscode.languages.registerHoverProvider({ scheme: VIEW_SCHEME }, view),
    vscode.commands.registerCommand(OPEN_VIEW, () => guarded(() => view.open())),
    vscode.commands.registerCommand(CLEAR_COMMAND, () =>
      guarded(async () => {
        if (await clearSnapshots()) await surface.refreshVisible("clear");
      }),
    ),
    vscode.commands.registerCommand(TOGGLE, () =>
      guarded(() => updateSetting("enabled", !settings.enabled)),
    ),
    vscode.commands.registerCommand(SET_LOOKBACK, () => guarded(setLookback)),
    vscode.commands.registerCommand(SHOW_REMOVED, (uri: vscode.Uri, line: number) =>
      guarded(() => lenses.show(uri, line)),
    ),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration(SECTION)) return;
      const before = settings;
      const read = loadSettings();
      settings = read.settings;
      warnClamped([...read.clamped, ...read.invalidColors]);
      updateStatus();
      repaint();
      const lookbackChanged =
        before.sessionLookbackMinutes !== settings.sessionLookbackMinutes ||
        before.commitLookback !== settings.commitLookback;
      if (!settings.enabled) surface.clear();
      else if (!before.enabled) void surface.refreshVisible("toggle");
      else if (lookbackChanged) void surface.refreshVisible("settings");
      // AC-9.4: the view's header shows the look-backs; AC-11.3: off shows no marks.
      if (lookbackChanged || before.enabled !== settings.enabled) view.allChanged();
    }),
    vscode.window.onDidChangeActiveColorTheme(repaint),
    vscode.window.onDidChangeVisibleTextEditors(() => {
      if (settings.enabled) surface.editorsChanged();
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      surface.forget(document);
    }),
    // An undo or File: Revert that brings a file back to its saved text drops the unsaved
    // edits Lingr may have shown. Typing leaves a file unsaved, so it never starts this (P-1).
    // VS Code reports an edit saved at once the same way, so this waits, and a save started
    // meanwhile does the work instead.
    vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      if (!settings.enabled || document.isDirty || contentChanges.length === 0) return;
      const key = document.uri.toString();
      clearTimeout(reverts.get(key));
      reverts.set(
        key,
        setTimeout(() => {
          reverts.delete(key);
          const shown = surface.shown(document.uri);
          // A save VS Code refused never reports back: it stops counting after a while.
          const started = saving.get(key);
          if (started !== undefined && Date.now() - started < SAVE_WAIT_MS) return;
          if (document.isDirty || shown === undefined) return;
          if (shown.version !== document.version) void surface.refresh(document, "revert");
        }, REVERT_WAIT_MS),
      );
    }),
    vscode.workspace.onWillSaveTextDocument(({ document }) => {
      saving.set(document.uri.toString(), Date.now());
    }),
    new vscode.Disposable(() => {
      for (const timer of reverts.values()) clearTimeout(timer);
    }),
  );
  watchWorkspace(context, {
    folders,
    enabled: () => settings.enabled,
    saved: (document) => {
      saving.delete(document.uri.toString());
      void surface.refresh(document, "save");
    },
    report,
  });
  if (settings.enabled) surface.editorsChanged();
  const tell = (message: string): void => {
    void vscode.window.showInformationMessage(message);
  };
  // Runs after activation returns, so it never delays startup (P-7).
  void guarded(() => ignoreStores(localFolders(), tell));
  // S-6: folders added later are snapshotted too, so their .gitignore lists .lingr/ as well.
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(({ added }) => {
      const local = added.filter((folder) => folder.uri.scheme === "file");
      void guarded(() =>
        ignoreStores(
          local.map((folder) => folder.uri.fsPath),
          tell,
        ),
      );
    }),
  );

  return {
    onDidRefresh: surface.onDidRefresh,
    shown: (uri) => surface.shown(uri),
    decorated: (uri) => decorations.applied(uri),
    incomingStyle: () => decorations.style,
    statusBar: () => statusBar.state,
    warnings: () => warnings,
    viewLines: (uri) => view.report(uri),
    viewStyle: () => view.style,
    viewPainted: (uri) => view.painted(uri),
    viewClicks: () => view.clicks,
    errors: () => errors,
  };
}

export function deactivate(): void {
  // Everything is released through context.subscriptions.
}

const THEME_KINDS: Record<vscode.ColorThemeKind, ThemeKind> = {
  [vscode.ColorThemeKind.Light]: "light",
  [vscode.ColorThemeKind.Dark]: "dark",
  [vscode.ColorThemeKind.HighContrast]: "highContrast",
  [vscode.ColorThemeKind.HighContrastLight]: "highContrastLight",
};

/** The palette for the theme and time, with the user's `lingr.colors.*` (FR-10, D-7). */
function lookFor(settings: Settings): Look {
  const now = new Date();
  const palette = choosePalette({
    theme: settings.theme,
    kind: THEME_KINDS[vscode.window.activeColorTheme.kind],
    minute: now.getHours() * 60 + now.getMinutes(),
    dayStart: settings.dayStart,
    nightStart: settings.nightStart,
  });
  return { palette, colors: settings.colors };
}

function clampMessage(key: string, settings: Settings): string {
  if (key.startsWith("colors.")) {
    return `Lingr: lingr.${key} must be a color like #6639BA; using Lingr's own color.`;
  }
  return key === "commitLookback"
    ? `Lingr: lingr.commitLookback must be between 0 and 10; using ${String(settings.commitLookback)}.`
    : `Lingr: lingr.sessionLookbackMinutes must be between 0 and 1440; using ${String(settings.sessionLookbackMinutes)}.`;
}

interface Choice<T> extends vscode.QuickPickItem {
  value: T;
}

/** A quick pick with `active` highlighted; undefined when dismissed. */
function pick<T>(
  items: readonly Choice<T>[],
  placeholder: string,
  active?: Choice<T>,
): Promise<Choice<T> | undefined> {
  return new Promise((done) => {
    const quickPick = vscode.window.createQuickPick<Choice<T>>();
    quickPick.items = items;
    quickPick.placeholder = placeholder;
    if (active !== undefined) quickPick.activeItems = [active];
    quickPick.onDidAccept(() => {
      done(quickPick.selectedItems[0] ?? quickPick.activeItems[0]);
      quickPick.hide();
    });
    quickPick.onDidHide(() => {
      done(undefined);
      quickPick.dispose();
    });
    quickPick.show();
  });
}

const SESSION_CHOICES = [0, 15, 30, 60, 120, 240, 480, 1440];
const COMMIT_CHOICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** AC-6.4: Lingr: Set Look-back, a quick pick for both look-backs. */
async function setLookback(): Promise<void> {
  const { sessionLookbackMinutes, commitLookback } = loadSettings().settings;
  const which = await pick<"sessionLookbackMinutes" | "commitLookback">(
    [
      {
        label: "Session look-back",
        description: `${String(sessionLookbackMinutes)} min`,
        detail: "How many minutes of saves show session ghosts (0 hides them)",
        value: "sessionLookbackMinutes",
      },
      {
        label: "Commit look-back",
        description: commits(commitLookback),
        detail: "How many recent commits show commit ghosts (0 hides them)",
        value: "commitLookback",
      },
    ],
    "Which look-back do you want to set?",
  );
  if (which === undefined) return;
  const session = which.value === "sessionLookbackMinutes";
  const current = session ? sessionLookbackMinutes : commitLookback;
  const values = session ? SESSION_CHOICES : COMMIT_CHOICES;
  const choices: Choice<number>[] = [...new Set([...values, current])]
    .sort((a, b) => a - b)
    .map((value) => ({
      label: session ? `${String(value)} min` : commits(value),
      description: value === current ? "current" : undefined,
      value,
    }));
  const chosen = await pick(
    choices,
    session ? "Show session ghosts from the last…" : "Show commit ghosts from the last…",
    choices.find((choice) => choice.value === current),
  );
  if (chosen !== undefined && chosen.value !== current) {
    await updateSetting(which.value, chosen.value);
  }
}

const commits = (count: number): string => `${String(count)} commit${count === 1 ? "" : "s"}`;

/**
 * AC-12.2, S-6: lists `.lingr/` in each folder's .gitignore, and tells the user once, the
 * first time Lingr adds it.
 */
export async function ignoreStores(
  folders: readonly string[],
  tell: (message: string) => void,
): Promise<void> {
  const changed = await Promise.all(folders.map((folder) => ensureStoreIgnored(folder)));
  if (changed.some(Boolean)) {
    tell("Lingr added .lingr/ to .gitignore so its local snapshots are never committed.");
  }
}

/** AC-12.4: deletes every snapshot in the workspace once the user confirms. */
async function clearSnapshots(): Promise<boolean> {
  const answer = await vscode.window.showWarningMessage(
    "Delete all Lingr session snapshots in this workspace? Session ghosts stay hidden until the next save.",
    { modal: true },
    DELETE,
  );
  if (answer !== DELETE) return false;
  await Promise.all(localFolders().map((folder) => storeFor(folder).clear()));
  return true;
}

/** Workspace folders on this machine's disk; Lingr keeps no snapshots for remote ones. */
function localFolders(): string[] {
  return (vscode.workspace.workspaceFolders ?? [])
    .filter((folder) => folder.uri.scheme === "file")
    .map((folder) => folder.uri.fsPath);
}

/** Errors never crash the extension host: they are reported, not thrown. */
async function guarded(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    report(error);
  }
}

function report(error: unknown): void {
  console.error("Lingr:", error);
}
