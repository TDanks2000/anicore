import { afterEach, beforeEach, expect, test } from "bun:test";
import { setProviderWait } from "../../lib/provider-wait";
import { fetchCharacters, JikanCircuitOpenError } from "./client";

const originalFetch = globalThis.fetch;
const originalTimeout = AbortSignal.timeout;

beforeEach(() => setProviderWait(async () => undefined));
afterEach(() => {
  globalThis.fetch = originalFetch;
  AbortSignal.timeout = originalTimeout;
  setProviderWait((milliseconds) => Bun.sleep(milliseconds));
});

test("an outage costs one full timeout, then short probes, then no requests", async () => {
  const timeouts: number[] = [];
  AbortSignal.timeout = (milliseconds) => {
    timeouts.push(milliseconds);
    return originalTimeout(milliseconds);
  };
  globalThis.fetch = (async () => {
    throw new Error("The operation timed out.");
  }) as unknown as typeof fetch;
  for (const id of ["900000001", "900000002", "900000003"])
    await expect(fetchCharacters(id)).rejects.toThrow("timed out");
  expect(timeouts).toEqual([15_000, 5_000, 5_000]);
  await expect(fetchCharacters("900000004")).rejects.toBeInstanceOf(JikanCircuitOpenError);
  expect(timeouts).toHaveLength(3);
});
