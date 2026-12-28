import { expect, test } from "bun:test";
import { continuePublication, receiptSchema } from "./publication.ts";

const id = "ad9ba9f0-a493-4c38-af69-d794888c522e";
const receipt = receiptSchema.parse({
  id,
  step: "layout",
  failed: false,
  retry: false,
  count: 95,
  sizeIn: 2,
});

test("a saved layout requires fresh approval for that batch", () => {
  expect(() => continuePublication(receipt, false)).toThrow();
  expect(continuePublication(receipt, true)).toEqual({ kind: "resume", id, approve: true });
});

test("progress and retry never start a second publication", () => {
  expect(continuePublication({ ...receipt, step: "publishing" }, false)).toEqual({
    kind: "advance",
    id,
  });
  const failed = { ...receipt, step: "error", failed: true };
  expect(continuePublication({ ...failed, retry: true }, false)).toEqual({ kind: "retry", id });
  expect(() => continuePublication(failed, true)).toThrow();
  expect(() => continuePublication({ ...receipt, step: "done" }, true)).toThrow();
  expect(() => continuePublication({ ...receipt, failed: true, retry: true }, false)).toThrow();
});
