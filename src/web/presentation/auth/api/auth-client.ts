import {
  logoutResponseSchema,
  sessionResponseSchema,
  type AuthUserDto,
  type SessionResponse,
} from "@shared/auth/contracts";
import type { ApiErrorResponse } from "@shared/alarm/contracts";

export class AuthClientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthClientError";
  }
}

function translateAuthErrorCode(code: string): string {
  switch (code) {
    case "INVALID_CREDENTIALS":
      return "E-mail ou senha incorretos.";
    case "ALARM_AUTH_DENIED":
      return "Você não tem permissão para acessar o sistema de alarme.";
    case "SESSION_EXPIRED":
      return "Sua sessão expirou. Faça login novamente.";
    case "ACCESS_REVOKED":
      return "Seu acesso ao alarme foi revogado. Fale com o administrador.";
    case "TOO_MANY_REQUESTS":
      return "Muitas tentativas de login. Aguarde um minuto e tente novamente.";
    case "INVALID_INPUT":
      return "Informe um e-mail válido e sua senha.";
    case "SERVICE_UNAVAILABLE":
      return "Não foi possível conectar ao servidor de autenticação. Tente novamente.";
    default:
      return "Não foi possível realizar o login. Tente novamente.";
  }
}

function extractAuthErrorMessage(body: unknown): string {
  if (
    body &&
    typeof body === "object" &&
    "error" in body &&
    body.error &&
    typeof body.error === "object" &&
    "code" in body.error
  ) {
    return translateAuthErrorCode((body as ApiErrorResponse).error.code);
  }
  return translateAuthErrorCode("UNEXPECTED_ERROR");
}

export async function fetchSession(): Promise<SessionResponse> {
  const response = await fetch("/api/auth/session", {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    return { authenticated: false, user: null };
  }
  const body = (await response.json()) as unknown;
  return sessionResponseSchema.parse(body);
}

export async function loginWithIbpv(email: string, password: string): Promise<AuthUserDto> {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ email, password }),
  });

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    throw new AuthClientError(extractAuthErrorMessage(body));
  }

  const parsed = sessionResponseSchema.parse(body);
  if (!parsed.authenticated || !parsed.user) {
    throw new AuthClientError(translateAuthErrorCode("UNEXPECTED_ERROR"));
  }
  return parsed.user;
}

export async function logoutSession(): Promise<void> {
  const response = await fetch("/api/auth/logout", {
    method: "POST",
    headers: { Accept: "application/json" },
  });
  if (response.ok) {
    const body = (await response.json()) as unknown;
    logoutResponseSchema.parse(body);
  }
}
