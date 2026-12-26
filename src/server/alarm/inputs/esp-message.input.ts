import { z } from "zod";
import { parseInput } from "../../shared/validation/input.js";

export type ParsedEspMessage =
  | { kind: "state_response"; state: "armed" | "disarmed" }
  | { kind: "state_change"; state: "armed" | "disarmed" }
  | { kind: "pulse_ack"; durationMs: number };

const PULSE_ACK_REGEX = /^(\d+)\s+MS\s+PULSE$/i;

const espRawMessageSchema = z
  .string()
  .transform((value) => value.trim())
  .refine(
    (value) =>
      value === "TRUE" ||
      value === "FALSE" ||
      value === "ALARM_ON" ||
      value === "ALARM_OFF" ||
      PULSE_ACK_REGEX.test(value),
    { message: "Unknown ESP message format" }
  );

/**
 * Parses and validates frozen ESP-01 MQTT payloads from `<ESP_ID>/sender`.
 * Throws BusinessError(INVALID_INPUT, 'validation') without leaking raw payloads.
 */
export function parseEspMessage(rawPayload: string): ParsedEspMessage {
  const normalized = parseInput(espRawMessageSchema, rawPayload);

  switch (normalized) {
    case "TRUE":
      return { kind: "state_response", state: "armed" };
    case "FALSE":
      return { kind: "state_response", state: "disarmed" };
    case "ALARM_ON":
      return { kind: "state_change", state: "armed" };
    case "ALARM_OFF":
      return { kind: "state_change", state: "disarmed" };
    default: {
      const match = PULSE_ACK_REGEX.exec(normalized);
      const durationMs = Number(match?.[1]);
      return { kind: "pulse_ack", durationMs };
    }
  }
}
