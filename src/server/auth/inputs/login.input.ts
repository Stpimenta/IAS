import { loginRequestSchema, type LoginRequest } from "../../../shared/auth/contracts.js";
import { BusinessError } from "../../shared/errors/business-error.js";
import { parseInput } from "../../shared/validation/input.js";

export function parseLoginInput(raw: unknown): LoginRequest {
  const parsed = parseInput(loginRequestSchema, raw);
  return {
    email: parsed.email.toLowerCase(),
    password: parsed.password,
  };
}

export function parseLoginJsonText(rawText: string): LoginRequest {
  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    throw new BusinessError("INVALID_INPUT", "validation", [{ path: "", code: "invalid_json" }]);
  }
  return parseLoginInput(body);
}
