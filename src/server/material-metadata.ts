import { z } from "zod";
export const matches = z
  .array(
    z.object({
      id: z.string().regex(/^[a-z0-9-]+$/),
      source: z.enum(["record", "photo", "cutting-sheet"]),
      thicknessMm: z.number().positive().optional(),
      artwork: z.string().optional(),
    }),
  )
  .default([]);
