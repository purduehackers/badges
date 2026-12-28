import { z } from "zod";

export const receiptSchema = z.object({
  id: z.uuid(),
  step: z.string(),
  count: z.int().positive().optional(),
  sizeIn: z.number().positive().optional(),
  url: z.httpUrl().optional(),
  archive: z.httpUrl().optional(),
  failed: z.boolean(),
  retry: z.boolean(),
});
export type Receipt = z.output<typeof receiptSchema>;

/** A reserved layout needs approval again. Continue only the batch the server returned. */
export function continuePublication(receipt: Receipt, approve: boolean) {
  const { id, step, failed, retry } = receipt;
  if (step === "layout" && !failed && approve) return { kind: "resume", id, approve };
  if (step === "publishing" && !failed) return { kind: "advance", id };
  if (step === "error" && failed && retry) return { kind: "retry", id };
  throw Error("Check this batch before continuing.");
}
