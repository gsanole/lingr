// Reads Lingr's settings and writes the ones its commands change (FR-6, FR-10, FR-11).
import * as vscode from "vscode";
import { type ReadSettings, readSettings } from "../core/settings";

export const SECTION = "lingr";

/** The settings as they apply to `scope` (a folder or file), or to the whole window. */
export function loadSettings(scope?: vscode.Uri): ReadSettings {
  const config = vscode.workspace.getConfiguration(SECTION, scope);
  return readSettings((key) => config.get(key));
}

/**
 * Writes a setting where its current value comes from: the workspace when it is set there,
 * otherwise the user's settings.
 */
export async function updateSetting(key: string, value: unknown): Promise<void> {
  const config = vscode.workspace.getConfiguration(SECTION);
  const inspected = config.inspect(key);
  const target =
    inspected?.workspaceValue === undefined
      ? vscode.ConfigurationTarget.Global
      : vscode.ConfigurationTarget.Workspace;
  await config.update(key, value, target);
}
