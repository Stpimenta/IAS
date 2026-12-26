import { describe, expect, it } from "vitest";
import { parseEspMessage } from "../../../src/server/alarm/inputs/esp-message.input.js";
import { BusinessError } from "../../../src/server/shared/errors/business-error.js";

describe("parseEspMessage", () => {
  it("parses state responses TRUE and FALSE", () => {
    expect(parseEspMessage("TRUE")).toEqual({ kind: "state_response", state: "armed" });
    expect(parseEspMessage("  FALSE \n")).toEqual({ kind: "state_response", state: "disarmed" });
  });

  it("parses physical/relay state change messages ALARM_ON and ALARM_OFF", () => {
    expect(parseEspMessage("ALARM_ON")).toEqual({ kind: "state_change", state: "armed" });
    expect(parseEspMessage("ALARM_OFF")).toEqual({ kind: "state_change", state: "disarmed" });
  });

  it("parses ESP-01 pulse acknowledgement '<ms> MS PULSE'", () => {
    expect(parseEspMessage("1000 MS PULSE")).toEqual({ kind: "pulse_ack", durationMs: 1000 });
    expect(parseEspMessage(" 500 ms pulse ")).toEqual({ kind: "pulse_ack", durationMs: 500 });
  });

  it("rejects invalid payloads with BusinessError(INVALID_INPUT) without leaking raw payload", () => {
    const rawSecretPayload = "INVALID_SECRET_TOKEN_123";
    let caught: unknown;
    try {
      parseEspMessage(rawSecretPayload);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BusinessError);
    const businessError = caught as BusinessError;
    expect(businessError.code).toBe("INVALID_INPUT");
    expect(businessError.category).toBe("validation");
    expect(JSON.stringify(businessError)).not.toContain(rawSecretPayload);
  });
});
