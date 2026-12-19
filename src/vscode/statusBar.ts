// The status bar item: shows whether Lingr is on and toggles it on click (AC-11.2).
import * as vscode from "vscode";

export const TOGGLE = "lingr.toggle";

export class StatusBar implements vscode.Disposable {
  readonly #item: vscode.StatusBarItem;

  constructor() {
    this.#item = vscode.window.createStatusBarItem("lingr.status", vscode.StatusBarAlignment.Right);
    this.#item.name = "Lingr";
    this.#item.command = TOGGLE;
    this.#item.show();
  }

  update(enabled: boolean): void {
    this.#item.text = enabled ? "$(history) Lingr" : "$(circle-slash) Lingr off";
    this.#item.tooltip = enabled
      ? "Lingr is on. Click to turn it off."
      : "Lingr is off. Click to turn it on.";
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
