// The status bar item: shows whether Lingr is on and toggles it on click (AC-11.2), and why
// the active file shows less than usual (FR-13).
import * as vscode from "vscode";
import { type FileNote, statusText } from "../core/status";

export const TOGGLE = "lingr.toggle";

export class StatusBar implements vscode.Disposable {
  readonly #item: vscode.StatusBarItem;

  constructor() {
    this.#item = vscode.window.createStatusBarItem("lingr.status", vscode.StatusBarAlignment.Right);
    this.#item.name = "Lingr";
    this.#item.command = TOGGLE;
    this.#item.show();
  }

  /** Lingr's state, and why the active file shows less than usual (FR-13). */
  update(enabled: boolean, note?: FileNote): void {
    const { text, tooltip } = statusText(enabled, note);
    this.#item.text = text;
    this.#item.tooltip = tooltip;
  }

  get state(): { text: string; tooltip: string; command: string | undefined } {
    const command = this.#item.command;
    return {
      text: this.#item.text,
      tooltip: typeof this.#item.tooltip === "string" ? this.#item.tooltip : "",
      command: typeof command === "string" ? command : command?.command,
    };
  }

  dispose(): void {
    this.#item.dispose();
  }
}
