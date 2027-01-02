import {
  confirmPasswordReset,
  requestPasswordReset,
} from "@/features/auth/api/auth.api.ts";
import { Button } from "@/shared/components/Button/Button.tsx";
import { toError } from "@/shared/lib/errors.ts";
import type { FormEvent } from "react";
import { useState } from "react";

export interface RecoveryLink {
  uid: string;
  token: string;
}

interface PasswordRecoveryProps {
  link: RecoveryLink | null;
  available?: boolean;
  retry: () => void;
  onBackToLogin: () => void;
}

function formatRecoveryError(caught: unknown): {
  message: string;
  isInvalidLink: boolean;
} {
  const err = toError(caught);
  const code = err.payload.code;

  if (err.status === 429) {
    return {
      message:
        "Demasiados intentos. Espera unos minutos antes de volver a intentarlo.",
      isInvalidLink: false,
    };
  }

  if (
    err.status === 503 ||
    code === "SMTP_NOT_CONFIGURED" ||
    code === "RESET_UNAVAILABLE"
  ) {
    return {
      message:
        "La recuperación por correo no está configurada en esta instalación. Pide a un administrador de tu espacio que restablezca tu acceso.",
      isInvalidLink: false,
    };
  }

  if (code === "INVALID_LINK") {
    return {
      message:
        "El enlace de recuperación no es válido o ya venció. Solicita uno nuevo.",
      isInvalidLink: true,
    };
  }

  return {
    message: err.message,
    isInvalidLink: false,
  };
}

export function PasswordRecovery({
  link,
  available,
  retry,
  onBackToLogin,
}: PasswordRecoveryProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  async function handleRequestSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const resp = await requestPasswordReset(email.trim());
      setNotice(
        resp.detail ||
          "Si el correo corresponde a una cuenta activa, recibirás instrucciones en los próximos minutos.",
      );
    } catch (caught) {
      const formatted = formatRecoveryError(caught);
      setError(formatted.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!link) return;
    setError(null);
    setNotice(null);
    setExpired(false);

    if (password !== confirm) {
      setError("Las contraseñas no coinciden.");
      return;
    }

    setBusy(true);
    try {
      const resp = await confirmPasswordReset(link.uid, link.token, password);
      setPassword("");
      setConfirm("");
      setNotice(
        resp.detail ||
          "Tu contraseña se actualizó correctamente. Ya puedes iniciar sesión.",
      );
    } catch (caught) {
      const formatted = formatRecoveryError(caught);
      setError(formatted.message);
      setExpired(formatted.isInvalidLink);
    } finally {
      setBusy(false);
    }
  }

  if (link) {
    return (
      <form
        className="login-card"
        aria-busy={busy}
        onSubmit={handleConfirmSubmit}
      >
        <div className="login-heading">
          <h1>Definir nueva contraseña</h1>
          <p>
            Elige una nueva contraseña segura para recuperar el acceso a tu
            cuenta.
          </p>
        </div>

        {notice ? (
          <>
            <p className="login-notice" role="status">
              {notice}
            </p>
            <Button
              type="button"
              variant="primary"
              className="login-button"
              onClick={onBackToLogin}
            >
              Volver a iniciar sesión
            </Button>
          </>
        ) : (
          <>
            <label>
              Nueva contraseña (mínimo 8 caracteres)
              <input
                type="password"
                required
                minLength={8}
                maxLength={128}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
              />
            </label>
            <label>
              Confirmar nueva contraseña
              <input
                type="password"
                required
                minLength={8}
                maxLength={128}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                autoComplete="new-password"
              />
            </label>

            {error && (
              <div className="login-error" role="alert">
                {error}
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              className="login-button"
              busy={busy}
            >
              Guardar nueva contraseña
            </Button>

            {expired && (
              <Button
                type="button"
                variant="secondary"
                className="login-button"
                onClick={() => {
                  setError(null);
                  setExpired(false);
                  retry();
                }}
              >
                Solicitar otro enlace
              </Button>
            )}
          </>
        )}
      </form>
    );
  }

  if (available === false) {
    return (
      <section className="login-card" aria-label="Recuperar acceso">
        <div className="login-heading">
          <h1>Recuperar acceso</h1>
          <p>
            Esta instalación no tiene servidor de correo (SMTP) configurado.
            Pide a un administrador de tu espacio que restablezca tu acceso de
            forma segura.
          </p>
        </div>
        <Button
          type="button"
          variant="primary"
          className="login-button"
          onClick={onBackToLogin}
        >
          Volver a iniciar sesión
        </Button>
      </section>
    );
  }

  return (
    <form
      className="login-card"
      aria-busy={busy}
      onSubmit={handleRequestSubmit}
    >
      <div className="login-heading">
        <h1>Recuperar acceso</h1>
        <p>
          Ingresa el correo asociado a tu cuenta para recibir un enlace de
          recuperación válido por 30 minutos.
        </p>
      </div>

      {notice ? (
        <>
          <p className="login-notice" role="status">
            {notice}
          </p>
          <Button
            type="button"
            variant="primary"
            className="login-button"
            onClick={onBackToLogin}
          >
            Volver a iniciar sesión
          </Button>
        </>
      ) : (
        <>
          <label>
            Correo electrónico
            <input
              type="email"
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
            />
          </label>

          {error && (
            <div className="login-error" role="alert">
              {error}
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            className="login-button"
            busy={busy}
          >
            Enviar enlace de recuperación
          </Button>
        </>
      )}
    </form>
  );
}
