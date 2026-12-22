// AC-9.2: where a file is after a rename in the editor, so its Lingr view can follow it.

/**
 * The new path of `source` after `oldPath`, the file itself or a folder holding it, was
 * renamed to `newPath`; undefined when the rename does not move it. Paths use `/`.
 */
export function renamedPath(source: string, oldPath: string, newPath: string): string | undefined {
  if (source === oldPath) return newPath;
  const folder = oldPath.endsWith("/") ? oldPath : `${oldPath}/`;
  if (!source.startsWith(folder)) return undefined;
  return `${newPath.replace(/\/$/, "")}/${source.slice(folder.length)}`;
}
