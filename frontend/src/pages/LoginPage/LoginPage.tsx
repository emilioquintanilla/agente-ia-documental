import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import {
  setupStatusRequest,
  type SetupStatusPayload,
} from "@/features/auth/api/auth.api.ts";
import { LoginForm } from "@/features/auth/ui/LoginForm.tsx";
import {
  PasswordRecovery,
  type RecoveryLink,
} from "@/features/auth/ui/PasswordRecovery.tsx";
import { Brand } from "@/shared/components/Brand/Brand.tsx";
import { Button } from "@/shared/components/Button/Button.tsx";
import { FileText, Layers3, Search } from "@/shared/components/Icon";
import type { FormEvent } from "react";
import { useEffect, useState } from "react";

type AuthScreenMode = "login" | "register" | "reset";

function readRecoveryFragment(): RecoveryLink | null {
  if (typeof window === "undefined") return null;
  const raw = window.location.hash.replace(/^#/, "");
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const uid = (params.get("uid") || "").trim();
  const token = (params.get("token") || "").trim();
  if (!uid || !token) return null;
  return { uid, token };
}

export function LoginPage() {
  const { login, register, loginError, isAuthenticating } = useAuthContext();
  const [resetLink, setResetLink] = useState<RecoveryLink | null>(() =>
    readRecoveryFragment(),
  );
  const [mode, setMode] = useState<AuthScreenMode>(() =>
    resetLink ? "reset" : "login",
  );
  const [setupStatus, setSetupStatus] = useState<SetupStatusPayload | null>(
    null,
  );
  const [regEmail, setRegEmail] = useState("");
  const [regUsername, setRegUsername] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [workspaceName, setWorkspaceName] = useState("Espacio principal");

  useEffect(() => {
    if (resetLink && window.location.hash) {
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
    }
  }, [resetLink]);

  useEffect(() => {
    function handleHashChange() {
      const nextLink = readRecoveryFragment();
      if (nextLink) {
        setResetLink(nextLink);
        setMode("reset");
      }
    }
    window.addEventListener("hashchange", handleHashChange);
    return () => {
      window.removeEventListener("hashchange", handleHashChange);
    };
  }, []);

  useEffect(() => {
    let active = true;
    setupStatusRequest()
      .then((data) => {
        if (!active) return;
        setSetupStatus(data);
        if (data.needs_setup && !resetLink) {
          setMode("register");
        }
      })
      .catch(() => {
        // Conserva el formulario de inicio de sesión si setup-status no está disponible.
      });
    return () => {
      active = false;
    };
  }, [resetLink]);

  async function handleRegisterSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await register({
      email: regEmail.trim(),
      username: regUsername.trim() || undefined,
      password: regPassword,
      workspace_name: setupStatus?.needs_setup
        ? workspaceName.trim() || "Espacio principal"
        : undefined,
    });
  }

  return (
    <main className="login-shell" id="main-content">
      <div className="login-window">
        <div className="login-identity">
          <Brand className="login-brand" showDescriptor />
          <div className="login-art" aria-hidden="true">
            <div className="login-art-layer login-art-layer--rear">
              <Layers3 size={30} />
            </div>
            <div className="login-art-layer login-art-layer--front">
              <FileText size={48} weight="duotone" />
            </div>
            <div className="login-art-layer login-art-layer--detail">
              <Search size={26} />
            </div>
          </div>
          <div className="login-product">
            <p className="login-product-slogan">
              Convierte tus documentos en conocimiento accionable.
            </p>
            <p className="login-product-sub">
              Organiza tu biblioteca vigente, consulta con inteligencia
              documental y verifica cada respuesta con citas trazables.
            </p>
            <p className="login-signature">KronDocs · Blandskron</p>
          </div>
        </div>

        <div className="login-form-column">
          {mode === "login" && (
            <LoginForm
              error={loginError}
              isSubmitting={isAuthenticating}
              onSubmit={login}
            />
          )}

          {mode === "register" &&
            (setupStatus?.needs_setup ||
              setupStatus?.allow_self_registration !== false) && (
              <form
                className="login-card"
                aria-busy={isAuthenticating}
                onSubmit={handleRegisterSubmit}
              >
                <div className="login-heading">
                  <h1>
                    {setupStatus?.needs_setup
                      ? "Configuración inicial"
                      : "Crear cuenta"}
                  </h1>
                  <p>
                    {setupStatus?.needs_setup
                      ? "Crea la primera cuenta para administrar tu espacio documental."
                      : "Registra una cuenta estándar con correo y contraseña."}
                  </p>
                </div>
                <label>
                  Correo electrónico
                  <input
                    type="email"
                    required
                    maxLength={254}
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    autoComplete="email"
                  />
                </label>
                <label>
                  Usuario (opcional)
                  <input
                    type="text"
                    maxLength={150}
                    value={regUsername}
                    onChange={(e) => setRegUsername(e.target.value)}
                    autoComplete="username"
                  />
                </label>
                {setupStatus?.needs_setup && (
                  <label>
                    Nombre del espacio
                    <input
                      type="text"
                      maxLength={120}
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                    />
                  </label>
                )}
                <label>
                  Contraseña (mínimo 8 caracteres)
                  <input
                    type="password"
                    required
                    minLength={8}
                    maxLength={128}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    autoComplete="new-password"
                  />
                </label>
                {loginError && (
                  <div className="login-error" role="alert">
                    {loginError}
                  </div>
                )}
                <Button
                  type="submit"
                  variant="primary"
                  className="login-button"
                  busy={isAuthenticating}
                >
                  {setupStatus?.needs_setup
                    ? "Crear cuenta administradora"
                    : "Registrarme"}
                </Button>
              </form>
            )}

          {mode === "reset" && (
            <PasswordRecovery
              key={
                resetLink ? `${resetLink.uid}:${resetLink.token}` : "request"
              }
              link={resetLink}
              available={setupStatus?.smtp_configured}
              retry={() => setResetLink(null)}
              onBackToLogin={() => {
                setResetLink(null);
                setMode("login");
              }}
            />
          )}

          <div className="login-mode-actions">
            {mode !== "login" && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setResetLink(null);
                  setMode("login");
                }}
              >
                Ya tengo cuenta
              </Button>
            )}
            {mode !== "register" &&
              (setupStatus?.needs_setup ||
                setupStatus?.allow_self_registration !== false) && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setResetLink(null);
                    setMode("register");
                  }}
                >
                  Crear cuenta
                </Button>
              )}
            {mode !== "reset" && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setResetLink(null);
                  setMode("reset");
                }}
              >
                ¿Olvidaste tu contraseña?
              </Button>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
