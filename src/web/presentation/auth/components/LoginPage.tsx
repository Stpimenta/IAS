import { useId, useState, type FormEvent } from "react";
import { loginRequestSchema, type AuthUserDto } from "@shared/auth/contracts";
import { ErrorModal } from "../../../components/modals/ErrorModal";
import { Button } from "../../../components/ui/Button";
import { Icon } from "../../../components/ui/Icon";
import { Spinner } from "../../../components/ui/Spinner";
import { AuthClientError, loginWithIbpv } from "../api/auth-client";
import styles from "./login-page.module.css";

interface LoginPageProps {
  initialNotice?: string | null;
  onSuccess: (user: AuthUserDto) => void;
}

export function LoginPage({ initialNotice = null, onSuccess }: LoginPageProps) {
  const emailId = useId();
  const passwordId = useId();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialNotice);
  const [invalidField, setInvalidField] = useState<"email" | "password" | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) {
      return;
    }

    if (email.trim() === "") {
      setInvalidField("email");
      setErrorMessage("Informe seu e-mail para continuar.");
      return;
    }

    const validation = loginRequestSchema.safeParse({ email, password });
    if (!validation.success) {
      const emailIssue = validation.error.issues.find((issue) => issue.path[0] === "email");
      if (emailIssue) {
        setInvalidField("email");
        setErrorMessage("Informe um endereço de e-mail válido.");
        return;
      }

      setInvalidField("password");
      setErrorMessage("Informe sua senha para continuar.");
      return;
    }

    setInvalidField(null);
    setErrorMessage(null);
    setSubmitting(true);
    const startedAt = Date.now();

    try {
      const user = await loginWithIbpv(validation.data.email, validation.data.password);
      const elapsed = Date.now() - startedAt;
      if (elapsed < 250) {
        await new Promise((resolve) => setTimeout(resolve, 250 - elapsed));
      }
      onSuccess(user);
    } catch (error) {
      const elapsed = Date.now() - startedAt;
      if (elapsed < 250) {
        await new Promise((resolve) => setTimeout(resolve, 250 - elapsed));
      }
      setErrorMessage(
        error instanceof AuthClientError
          ? error.message
          : "Não foi possível realizar o login. Tente novamente."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className={styles.page}>
      <section className={styles.card} aria-label="Acesso ao sistema de alarme">
        <div className={styles.brandHeader}>
          <div className={styles.brandEmblem}>
            <Icon name="shield-login" size="login" />
          </div>
          <h1 className={styles.title}>IAS</h1>
        </div>

        <form className={styles.form} noValidate onSubmit={(e) => void handleSubmit(e)}>
          <div className={styles.field}>
            <label htmlFor={emailId} className={styles.label}>
              E-mail
            </label>
            <input
              id={emailId}
              name="email"
              type="email"
              autoComplete="email"
              placeholder="seu@email.com"
              value={email}
              aria-invalid={invalidField === "email" ? "true" : undefined}
              onChange={(e) => {
                setEmail(e.target.value);
                if (invalidField === "email") {
                  setInvalidField(null);
                }
              }}
              disabled={submitting}
              className={[styles.input, invalidField === "email" ? styles.inputInvalid : ""]
                .filter(Boolean)
                .join(" ")}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor={passwordId} className={styles.label}>
              Senha
            </label>
            <div className={styles.passwordWrapper}>
              <input
                id={passwordId}
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="Digite sua senha"
                value={password}
                aria-invalid={invalidField === "password" ? "true" : undefined}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (invalidField === "password") {
                    setInvalidField(null);
                  }
                }}
                disabled={submitting}
                className={[
                  styles.input,
                  styles.passwordInput,
                  invalidField === "password" ? styles.inputInvalid : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              />
              <button
                type="button"
                className={styles.passwordToggle}
                aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                aria-pressed={showPassword}
                disabled={submitting}
                onClick={() => setShowPassword((prev) => !prev)}
              >
                <Icon name={showPassword ? "eye-off" : "eye"} />
              </button>
            </div>
          </div>

          <Button
            type="submit"
            variant="primary"
            busy={submitting}
            className={styles.submitButton}
          >
            {submitting ? (
              <>
                <Spinner size="sm" />
                <span>Entrando…</span>
              </>
            ) : (
              "Entrar"
            )}
          </Button>
        </form>
      </section>

      <ErrorModal
        message={errorMessage}
        title="Não foi possível entrar"
        onClose={() => setErrorMessage(null)}
      />
    </main>
  );
}
