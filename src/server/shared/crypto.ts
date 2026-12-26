import crypto from "node:crypto";

/**
 * Generates a cryptographically strong 256-bit opaque session token.
 */
export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/**
 * Computes HMAC-SHA-256 hex digest so raw session tokens are never stored in SQLite.
 */
export function hashSessionToken(token: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(token).digest("hex");
}

/**
 * Masks an email address before persisting or logging audit events.
 */
export function maskEmailForAudit(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf("@");
  if (atIndex <= 0) {
    return "***";
  }
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}
