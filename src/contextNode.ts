/**
 * Node and Deno `AsyncLocalStorage` execution-context adapter for concurrent
 * Safescript servers.
 *
 * Kept separate from the root entrypoint so browser and edge bundles never
 * pull in `node:async_hooks`.
 *
 * @module
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { ExecutionContext } from "./types.ts";
import { type ContextRunner, setContextRunner } from "./context.ts";

const storage = new AsyncLocalStorage<ExecutionContext>();

const asyncLocalRunner: ContextRunner = {
  get: () => storage.getStore(),
  run: <T>(ctx: ExecutionContext, fn: () => Promise<T>): Promise<T> =>
    storage.run(ctx, fn),
};

/**
 * Switch Safescript execution-context propagation to `AsyncLocalStorage`,
 * preserving isolated host contexts across interleaved `await`s in concurrent
 * Node or Deno servers.
 *
 * @returns A restore function that reverts to the previous context runner.
 */
export const enableNodeContext = (): () => void =>
  setContextRunner(asyncLocalRunner);
