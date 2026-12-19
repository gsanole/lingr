// Source labels shown when hovering a change (FR-7).
import type { Source } from "../model";

const LABELS: Record<Source, string> = {
  you: "You or in-editor tool",
  external: "External (agent or tool)",
};

export function sourceLabel(source: Source): string {
  return LABELS[source];
}
