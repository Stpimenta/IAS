import { z } from "zod";
import { parseInput } from "../../shared/validation/input.js";

export const listHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0),
  scope: z.enum(["alarm", "all"]).default("alarm"),
});

export type ListHistoryInput = z.output<typeof listHistoryQuerySchema>;

export function parseListHistoryInput(raw: unknown): ListHistoryInput {
  return parseInput(listHistoryQuerySchema, raw);
}
