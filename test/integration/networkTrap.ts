// T-5, S-1: while the integration tests run, the network modules throw for Lingr's own code.
// A call is Lingr's when its stack passes through the extension bundle or Lingr's sources;
// VS Code's own network traffic in the extension host goes through untouched. Every blocked
// call is recorded, and the test run fails if Lingr made any.
import dgram from "node:dgram";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

export interface NetworkTrap {
  /** The files whose code may not use the network. */
  readonly lingr: readonly string[];
  /** Each call Lingr's code made, by function name. */
  readonly calls: string[];
}

const KEY = "__lingrNetworkTrap";

/** The trap the test runner installed, shared by every test file of the run. */
export function networkTrap(): NetworkTrap | undefined {
  return (globalThis as Record<string, unknown>)[KEY] as NetworkTrap | undefined;
}

export function installNetworkTrap(lingr: readonly string[]): NetworkTrap {
  const trap: NetworkTrap = { lingr, calls: [] };
  (globalThis as Record<string, unknown>)[KEY] = trap;
  const fromLingr = (): boolean => {
    const stack = new Error().stack ?? "";
    return lingr.some((path) => stack.includes(path));
  };
  const guard = <T extends object>(
    target: T,
    names: readonly (keyof T & string)[],
    label: string,
  ) => {
    for (const name of names) {
      const original = target[name];
      if (typeof original !== "function") continue;
      const wrapped = function (this: unknown, ...args: unknown[]): unknown {
        if (fromLingr()) {
          trap.calls.push(`${label}.${name}`);
          throw new Error(`S-1: Lingr may not use the network (${label}.${name})`);
        }
        return (original as (...a: unknown[]) => unknown).apply(this, args);
      };
      Object.defineProperty(target, name, { value: wrapped, configurable: true, writable: true });
    }
  };
  guard(http, ["request", "get"], "http");
  guard(https, ["request", "get"], "https");
  guard(net, ["connect", "createConnection"], "net");
  guard(tls, ["connect"], "tls");
  guard(dgram, ["createSocket"], "dgram");
  guard(globalThis, ["fetch", "WebSocket"], "globalThis");
  return trap;
}
