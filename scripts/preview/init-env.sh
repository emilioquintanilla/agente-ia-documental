#!/usr/bin/env bash
set -euo pipefail

# Idempotent, non-clobbering .env initializer for GitHub Codespaces / preview environments.
# - Copies .env.example -> .env (mode 0600) only if .env does not exist yet.
# - Populates empty/commented keys in .env from non-empty environment variables (e.g. Codespaces Secrets)
#   without ever overwriting user-configured values or printing secret values.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
EXAMPLE_FILE="${REPO_ROOT}/.env.example"
ENV_FILE="${REPO_ROOT}/.env"

if [ ! -f "$EXAMPLE_FILE" ]; then
  echo "[preview-init] ERROR: No se encontró ${EXAMPLE_FILE}" >&2
  exit 1
fi

if [ ! -f "$ENV_FILE" ]; then
  (
    umask 077
    cp "$EXAMPLE_FILE" "$ENV_FILE"
  )
  chmod 600 "$ENV_FILE"
  echo "[preview-init] Archivo .env inicializado desde .env.example (permisos 0600)."
else
  chmod 600 "$ENV_FILE"
  echo "[preview-init] Archivo .env existente conservado sin sobrescribir."
fi

if ! command -v python3 >/dev/null 2>&1; then
  echo "[preview-init] AVISO: python3 no está disponible; se omite la sincronización automática de secretos desde el entorno." >&2
  exit 0
fi

python3 - "$ENV_FILE" <<'PY'
import os
import re
import sys
import tempfile

env_path = sys.argv[1]

ALLOWLIST = [
    "GROQ_API_KEY",
    "GROQ_CHAT_MODEL",
    "POSTGRES_PASSWORD",
    "DJANGO_SECRET_KEY",
    "SECRETS_ENCRYPTION_KEY",
    "INITIAL_ADMIN_USERNAME",
    "INITIAL_ADMIN_PASSWORD",
    "INITIAL_ADMIN_EMAIL",
    "GOOGLE_OIDC_CLIENT_ID",
    "GOOGLE_OAUTH_CLIENT_ID",
    "GOOGLE_OAUTH_CLIENT_SECRET",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_PICKER_API_KEY",
    "GOOGLE_PICKER_APP_ID",
    "GOOGLE_TOKEN_ENCRYPTION_KEY",
    "VITE_GOOGLE_CLIENT_ID",
    "VITE_GOOGLE_PICKER_API_KEY",
    "VITE_GOOGLE_PICKER_APP_ID",
    "EMAIL_HOST",
]

PLACEHOLDERS = {
    "GOOGLE_TOKEN_ENCRYPTION_KEY": "change-me-with-a-long-random-secret",
    "GROQ_CHAT_MODEL": "openai/gpt-oss-20b",
}


def sanitize_value(raw: str) -> str:
    return raw.replace("\r", "").replace("\n", "").strip()


def format_env_value(val: str) -> str:
    # Quote when value contains characters that Docker Compose .env parser interprets specially
    if any(ch in val for ch in (" ", "\t", "#", "$", '"', "'", "\\")):
        escaped = val.replace("\\", "\\\\").replace('"', '\\"').replace("$", "\\$")
        return f'"{escaped}"'
    return val


def unquote_value(raw: str) -> str:
    s = raw.strip()
    if len(s) >= 2 and ((s[0] == '"' and s[-1] == '"') or (s[0] == "'" and s[-1] == "'")):
        return s[1:-1].strip()
    return s


with open(env_path, "r", encoding="utf-8") as fh:
    lines = fh.read().splitlines()

synced = []

for key in ALLOWLIST:
    env_val = sanitize_value(os.environ.get(key, ""))
    if not env_val:
        continue

    active_re = re.compile(rf"^{re.escape(key)}=(.*)$")
    commented_re = re.compile(rf"^#\s*{re.escape(key)}=.*$")
    placeholder = PLACEHOLDERS.get(key)

    active_idx = None
    commented_idx = None

    for idx, line in enumerate(lines):
        if active_idx is None and active_re.match(line):
            active_idx = idx
            break
        if commented_idx is None and commented_re.match(line):
            commented_idx = idx

    formatted = f"{key}={format_env_value(env_val)}"

    if active_idx is not None:
        current_raw = active_re.match(lines[active_idx]).group(1)
        current_val = unquote_value(current_raw)
        if current_val and current_val != placeholder:
            # Preserve existing user-configured value (never clobber)
            continue
        lines[active_idx] = formatted
        synced.append(key)
    elif commented_idx is not None:
        lines[commented_idx] = formatted
        synced.append(key)
    else:
        lines.append(formatted)
        synced.append(key)

if synced:
    content = "\n".join(lines) + "\n"
    env_dir = os.path.dirname(os.path.abspath(env_path))
    fd, tmp_path = tempfile.mkstemp(prefix=".env.init.", dir=env_dir)
    try:
        os.chmod(tmp_path, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            out.write(content)
        os.replace(tmp_path, env_path)
    except Exception:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise
    print(f"[preview-init] Secretos sincronizados desde el entorno en .env: {', '.join(synced)}")
else:
    print("[preview-init] Sin nuevos secretos por sincronizar desde el entorno.")

# Non-fatal hint if GROQ_API_KEY is still empty
groq_present = False
groq_re = re.compile(r"^GROQ_API_KEY=(.*)$")
for line in lines:
    m = groq_re.match(line)
    if m and unquote_value(m.group(1)):
        groq_present = True
        break

if not groq_present:
    print(
        "[preview-init] Nota: GROQ_API_KEY está vacía en .env. "
        "Puedes agregarla como GitHub Codespaces Secret (GROQ_API_KEY) o configurarla dentro de la app en /settings/ai."
    )
PY
