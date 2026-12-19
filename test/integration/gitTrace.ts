// A timeline of the processes run while a test waits, so a timing failure on a CI machine
// says where the time went. Lingr's bundle looks up execFile on the shared child_process
// module at each call, so wrapping it here sees every git process Lingr starts.
import childProcess from "node:child_process";
import { promisify } from "node:util";

export interface TracedProcess {
  /** The command's arguments, without the `-c name=value` settings Lingr passes first. */
  args: string;
  /** When it started and ended, by performance.now(). */
  start: number;
  end: number;
}

type Promised = (...args: unknown[]) => Promise<unknown>;

/** Records every execFile call until `stop` is called. */
export function traceProcesses(): { processes: TracedProcess[]; stop: () => void } {
  const processes: TracedProcess[] = [];
  const original = childProcess.execFile;
  const originalPromised = (original as unknown as Record<symbol, Promised>)[promisify.custom];
  const record = (args: unknown): TracedProcess => {
    const list = Array.isArray(args) ? args.map(String) : [];
    const shown = list.filter((arg, i) => arg !== "-c" && list[i - 1] !== "-c");
    const traced = { args: shown.join(" ").slice(0, 60), start: performance.now(), end: NaN };
    processes.push(traced);
    return traced;
  };
  const wrapped = function (this: unknown, ...args: unknown[]): unknown {
    const traced = record(args[1]);
    const child = (original as unknown as (...a: unknown[]) => childProcess.ChildProcess).apply(
      this,
      args,
    );
    child.once("close", () => {
      traced.end = performance.now();
    });
    return child;
  };
  if (originalPromised !== undefined) {
    Object.defineProperty(wrapped, promisify.custom, {
      value: async (...args: unknown[]) => {
        const traced = record(args[1]);
        try {
          return await originalPromised(...args);
        } finally {
          traced.end = performance.now();
        }
      },
    });
  }
  Object.defineProperty(childProcess, "execFile", {
    value: wrapped,
    configurable: true,
    writable: true,
  });
  return {
    processes,
    stop: () => {
      Object.defineProperty(childProcess, "execFile", {
        value: original,
        configurable: true,
        writable: true,
      });
    },
  };
}

/** The processes that overlap [from, to], each as "+start ms args (duration ms)". */
export function timeline(processes: readonly TracedProcess[], from: number, to: number): string {
  const shown = processes
    .filter((p) => p.start <= to && (Number.isNaN(p.end) || p.end >= from))
    .map((p) => {
      const took = Number.isNaN(p.end) ? "still running" : `${(p.end - p.start).toFixed(0)} ms`;
      return `+${(p.start - from).toFixed(0)} ${p.args} (${took})`;
    });
  return shown.length === 0 ? "no processes" : shown.join("; ");
}
