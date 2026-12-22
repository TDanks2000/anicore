import { expect, test } from "bun:test";
import { syncLanguageProviders } from "./language-sync";

test("providers run together and report failures in a stable order", async () => {
  const started: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const result = await syncLanguageProviders(1, {
    animeschedule: async () => {
      started.push("animeschedule");
      await gate;
      throw new Error("offline");
    },
    crunchyroll: async () => {
      started.push("crunchyroll");
      throw new Error("invalid payload");
    },
    jikan: async () => {
      started.push("jikan");
      release();
      throw new Error("The operation timed out.");
    },
  });
  expect(started).toEqual(["animeschedule", "crunchyroll", "jikan"]);
  expect(result).toEqual({
    errors: ["animeschedule: offline", "crunchyroll: invalid payload"],
    warnings: ["jikan: The operation timed out."],
  });
});
