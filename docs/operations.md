# Operación local

La instalación soportada usa Docker Compose desde la raíz (`docker compose up -d --build`) y publica web, APIs y PostgreSQL en loopback (`127.0.0.1`). No necesitas crear `.env` manualmente para arrancar: `secrets-init` genera secretos aleatorios fuertes en el volumen persistente `runtime_secrets` y respeta cualquier `.env` ya existente. La [verificación de entrega](release/README.md) usa un proyecto y credenciales sintéticas independientes.

## Configuración y diagnóstico

| Variable o función | Operación |
| --- | --- |
| `POSTGRES_PASSWORD`, `DJANGO_SECRET_KEY`, `SECRETS_ENCRYPTION_KEY` | Opcionales en desarrollo local (generadas automáticamente en `runtime_secrets` si faltan). En instalaciones existentes con `.env`, se conservan y aplican sus valores vigentes. |
| `ALLOW_WEB_SETUP`, `INITIAL_ADMIN_*` | Con `ALLOW_WEB_SETUP=true` (por defecto en Compose), si no defines `INITIAL_ADMIN_USERNAME`/`INITIAL_ADMIN_PASSWORD`, puedes crear la primera cuenta administradora desde `http://localhost:3000`. |
| `GOOGLE_OIDC_CLIENT_ID`, `EMAIL_HOST` | Opcionales y deshabilitadas por defecto. `GOOGLE_OIDC_CLIENT_ID` habilita Google Login (OIDC); `EMAIL_HOST` habilita recuperación de contraseña por correo. |
| `GROQ_API_KEY`, `OLLAMA_BASE_URL` | Puedes elegir **Groq** u **Ollama local** desde `/settings/ai` sin reiniciar servicios. `GROQ_API_KEY` actúa como fallback de entorno; `OLLAMA_BASE_URL` apunta por defecto a `http://ollama:11434` con el perfil `--profile local-llm`. |
| `POSTGRES_HOST_PORT` | Si el puerto local 5432 está ocupado, usa por ejemplo `15432`. Los servicios mantienen 5432 dentro de Compose. |
| `EMBEDDING_UID`, `EMBEDDING_GID`, `ACCESS_UID`, `ACCESS_GID` | En un directorio documental existente, configura el UID/GID para que ambos servicios puedan acceder con los permisos actuales. El inicializador asigna propietario en un directorio nuevo vacío y conserva los archivos y permisos existentes. |
| `GOOGLE_DRIVE_ENABLED`, `DRIVE_DB_PASSWORD` | Drive arranca deshabilitado. Conserva disponibilidad e historial autorizado y devuelve 503 en operaciones con el proveedor. Para habilitar OAuth, consulta el contrato de Drive y aprovisiona su rol de base de datos. |
| `STUDIO_ENABLED`, `STUDIO_DB_PASSWORD` | Knowledge Studio es opcional y arranca deshabilitado (`STUDIO_ENABLED=false`). Levántalo con el overlay `docker/compose/studio.yml` (`--profile studio`) y su rol mínimo `studio_runtime`. En la web se accede en `/studio`, la auditoría administrativa en `/admin/audit` y la configuración de IA en `/settings/ai`. |
| `AGENTS_ENABLED`, `CODE_MODE_ENABLED`, `AGENT_DB_PASSWORD` | Orquestación agéntica (`--profile agents`, puerto `8019`, esquema `agents.*`) y sandbox Code Mode (`--profile code-mode`, red interna `code_sandbox_net` sin salida a internet). Deshabilitados por defecto sin impacto en el stack base. Consulta [ADR-006](ADR_AGENT_ORCHESTRATOR.md) y [ADR-007](ADR_CODE_MODE_SANDBOX.md). |
| `OLLAMA_HOST_PORT` | Overlay opcional `docker/compose/ollama.yml` (`--profile local-llm`) para proveedores OpenAI-compatible locales en loopback. |
| `DOCUMENT_PARSER_DEFAULT_TIER`, `DOCUMENT_PARSER_MAX_TIER`, `MINERU_MODEL_SOURCE` | Conversión local de PDF y Office con **MinerU 4.x** (100 % local, sin envío remoto). Por defecto arranca en `DOCUMENT_PARSER_DEFAULT_TIER=flash` con candado `DOCUMENT_PARSER_MAX_TIER=basic` y `MINERU_MODEL_SOURCE=local`, administrable desde `/settings/ai`. Los pesos locales del nivel `basic` (~0.8 GB) se conservan en el volumen persistente `mineru_models` (`/app/mineru_home`). |
| `POSTGRES_DATA_VOLUME` | Selecciona el volumen PostgreSQL tras una restauración. El valor predeterminado conserva el nombre asociado al proyecto de Compose. |

Consulta la plantilla de entorno y los contratos para las contraseñas por rol, CORS, pools y montajes. [Plantilla de entorno](../.env.example) · [Mapa de servicios](architecture.md#mapa-de-servicios) · [OAuth de Google Drive](../backend/GoogleDriveImportServices/README.md)

```powershell
docker compose --env-file .env -f docker/docker-compose.yml config --quiet
docker compose --env-file .env -f docker/docker-compose.yml ps -a
docker compose --env-file .env -f docker/docker-compose.yml logs --tail 100 auth-service tenant-integrity
```

Si el arranque falla, identifica primero el job que terminó con error. El orden principal de identidad es PostgreSQL saludable → esquema compartido → roles Auth → migraciones Django → integridad de membresías → bootstrap → Auth. Los jobs de rol y preparación de almacenamiento habilitan a sus consumidores. [Agregador de Compose](../docker/docker-compose.yml) · [Arranque de Auth](../docker/compose/auth.yml)

Para abrir una sesión SQL local con la herramienta incluida en la imagen:

```powershell
docker compose --env-file .env -f docker/docker-compose.yml exec postgres psql -U postgres -d documents_db
```

## Actualizar una instalación existente

1. Detén los escritores y crea una copia coherente de PostgreSQL, originales y claves JWT.
2. Ejecuta el preflight de solo lectura y revisa el diagnóstico de relaciones multiempresa. Resuelve cualquier inconsistencia mediante el procedimiento del esquema antes de actualizar. Los jobs de integridad detienen el arranque ante referencias o jerarquías inválidas.
3. Revisa las migraciones aplicables. La migración de embeddings de 1536 a 384 dimensiones retira los vectores heredados y conserva los originales. Reindexa antes de habilitar chat. Para el antiguo volumen JWT compartido, sigue la guía de Auth. Para PDFs heredados, sigue la migración revisada de Exportación.
4. Actualiza esquema, API y web de forma coordinada. Revisa los healthchecks y prueba con datos sintéticos.

[Esquema y preflight](../scripts/database/README.md) · [Integridad de carpetas](../backend/DocumentLibraryServices/docs/REFERENCE.md#integridad-y-migración-de-carpetas) · [Claves JWT](../backend/AuthServices/docs/OPERATIONS.md#actualización-desde-el-volumen-jwt-compartido) · [Migración de PDF](../backend/DocumentExportServices/docs/REFERENCE.md#migración-revisada-de-pdfs-heredados)

## Migrar la imagen de PostgreSQL

El cambio de Debian a Alpine conserva PostgreSQL 16 y reconstruye los índices con la colación ICU del destino. La imagen detecta el directorio de datos anterior y detiene el arranque. Para migrar, detén los escritores y guarda una copia privada de los originales y de los volúmenes de claves JWT. Conserva la clave de cifrado de Drive si usas esa integración. El procedimiento siguiente copia los roles del clúster y la base `documents_db`. Si agregaste otras bases o tablespaces, incluye sus respaldos y verifica cómo restaurarlos antes de continuar.

Desde PowerShell, en la raíz, usa el contenedor antiguo existente. Si ya fue reemplazado, vuelve a la revisión anterior y levanta únicamente su servicio PostgreSQL sobre el volumen original antes de respaldar.

```powershell
$compose = @('--env-file', '.env', '-f', 'docker/docker-compose.yml')
docker compose @compose stop
docker start rag-documents-postgres
$backup = New-Item -ItemType Directory -Path (Join-Path $env:LOCALAPPDATA ("documental-backup-" + [Guid]::NewGuid()))
docker exec rag-documents-postgres mkdir -m 700 /tmp/documental-backup
docker exec rag-documents-postgres pg_dumpall -U postgres --roles-only -f /tmp/documental-backup/roles.sql
docker exec rag-documents-postgres pg_dump -U postgres -Fc -f /tmp/documental-backup/documents.dump documents_db
docker cp rag-documents-postgres:/tmp/documental-backup/. $backup.FullName
docker stop rag-documents-postgres
```

Comprueba que ambos archivos se copiaron y conserva la carpeta privada. El archivo de roles contiene verificadores de contraseñas. Define en `.env` un `POSTGRES_DATA_VOLUME` nuevo y vacío. Mantén las credenciales PostgreSQL y de los roles coordinadas con las que usaba la instalación anterior. El perfil de restauración arranca PostgreSQL de forma aislada y deja que el respaldo cree el esquema y los índices.

```powershell
$restore = $compose + @('-f', 'docker/compose/restore.yml')
docker compose @restore up -d --build --wait postgres
docker compose @restore cp $backup.FullName postgres:/tmp/documental-backup
docker compose @restore cp scripts/database/tools/restore_postgres16.sh postgres:/tmp/restore-postgres16.sh
docker compose @restore exec -T postgres sh /tmp/restore-postgres16.sh /tmp/documental-backup
```

Si la restauración devuelve un error, detén el procedimiento y conserva ambos volúmenes. Cuando termine correctamente, vuelve a la configuración normal y valida inicio de sesión, documentos existentes e índices. Mantén el volumen anterior hasta completar las pruebas. Para volver a la revisión anterior, detén el stack y vuelve a indicar el volumen original, junto con su copia coherente de originales y claves cuando corresponda.

```powershell
docker compose @compose up -d --build --wait
```

## Procesamiento y prueba funcional

Los scripts de procesamiento directo requieren el entorno Python del servicio de ingesta, la conexión de base de datos y acceso al almacenamiento documental. En una ejecución fuera de Docker, prepara la revisión del modelo en `E5_MODEL_DIR` antes de procesar documentos. [Contrato de ingesta](../backend/RagDocumentEmbeddingServices/README.md)

```powershell
$env:E5_MODEL_DIR = Join-Path $env:LOCALAPPDATA 'blandskron-models/multilingual-e5-small'
$modelFiles = @('1_Pooling/config.json', 'config.json', 'modules.json', 'sentence_bert_config.json',
    'special_tokens_map.json', 'tokenizer_config.json', 'tokenizer.json', 'sentencepiece.bpe.model', 'model.safetensors')
hf download intfloat/multilingual-e5-small @modelFiles --revision 614241f622f53c4eeff9890bdc4f31cfecc418b3 --local-dir $env:E5_MODEL_DIR
python scripts/process_pending_documents.py --limit 10
python scripts/reindex_documents.py --all --limit 100
```

Con el stack de desarrollo activo y una clave de Groq, la prueba de PowerShell 7 carga, indexa, reindexa y recupera un documento sintético, y descarga un PDF. La prueba deja el documento y la exportación registrados. Para comprobar aislamiento, añade `-ObserverCredential (Get-Credential)` con un segundo usuario que tenga permiso `use_chat` y carezca de acceso al documento.

```powershell
./scripts/smoke_documental.ps1 -Credential (Get-Credential)
```

Para desarrollar sin Compose, consulta el README del servicio y configura el rol de base de datos y, cuando corresponda, `AUTH_JWT_PUBLIC_KEY_PATH` y `AUTH_IDENTITY_URL` con Auth activo. Para desarrollar solo la interfaz, ejecuta `npm ci` y `npm run dev` desde `frontend/`. En Linux/macOS (o WSL/Git Bash), el [Makefile](../Makefile) incluye `make up`, `make check-compose` y `make eval-rag` para arrancar, validar la configuración y evaluar el corpus local. El modo HTTP del [evaluador RAG](../scripts/eval/run_eval_real.py) requiere una instancia sintética con el corpus cargado y nombres de archivo únicos. [Mapa de servicios](architecture.md#mapa-de-servicios) · [Frontend](../frontend/README.md)

### Conversión local PDF/Office con MinerU 4.x (predescarga única de modelos `basic`)

El servicio de ingesta arranca por defecto en modo `DOCUMENT_PARSER_DEFAULT_TIER=flash` con `MINERU_MODEL_SOURCE=local` y candado `DOCUMENT_PARSER_MAX_TIER=basic`, de modo que `.md`/`.txt` entran directo y `.docx`/`.xlsx`/`.pptx`/PDFs digitales funcionan sin descargar pesos adicionales.

Para habilitar el nivel **Equilibrado con OCR y tablas (`basic`)** en un servidor existente (p. ej. AWS Lightsail 4 GB RAM):

```bash
# 1. Aplicar de forma idempotente el permiso mínimo de lectura no sensible para embedding_runtime
docker compose --env-file .env -f compose.yaml run --rm --no-deps embedding-db-role

# 2. Predescargar una sola vez los pesos ONNX locales (~0.8 GB) en el volumen persistente mineru_models,
#    sobrescribiendo temporalmente MINERU_MODEL_SOURCE=huggingface y redirigiendo las cachés dentro de /app/mineru_home:
docker compose --env-file .env -f compose.yaml exec \
  -e MINERU_MODEL_SOURCE=huggingface \
  -e HOME=/app/mineru_home \
  -e XDG_CACHE_HOME=/app/mineru_home/.cache \
  -e HF_HOME=/app/mineru_home/.cache/huggingface \
  -e HF_XET_CACHE=/app/mineru_home/.cache/huggingface/xet \
  rag-document-embedding-service \
  mineru-kit models download --tier basic --small-backend onnx --source huggingface
```

Luego activa **Equilibrado con OCR y tablas (`basic`)** desde **Configuración de IA (`/settings/ai`)** sin editar `.env` ni reiniciar contenedores. Si los pesos locales no estuvieran presentes aún, el worker aplica un respaldo seguro a `flash` local (`--ocr-mode txt`) registrando un `WARNING` en logs y nunca envía documentos a servidores remotos.

### Persistencia de Markdown extraído, edición curada y visor unificado

Para actualizar una base de datos PostgreSQL ya inicializada (p. ej. AWS Lightsail) antes de editar Markdown o re-procesar documentos desde el visor unificado, ejecuta de forma idempotente:

```bash
# 1. Aplicar la migración aditiva de columnas Markdown en public.documents
docker compose --env-file .env -f compose.yaml exec -T postgres \
  psql -U postgres -d documents_db < scripts/database/migrations/010_extracted_markdown.sql

# 2. Actualizar y verificar los permisos mínimos de embedding_runtime (columnas Markdown + INSERT en audit_logs)
docker compose --env-file .env -f compose.yaml run --rm --no-deps embedding-db-role
```

Los documentos indexados antes de esta migración seguirán funcionando de inmediato (reconstruyendo su vista desde fragmentos con un aviso informativo en el visor) y pueden migrarse al Markdown íntegro con **Re-procesar desde original** o re-ejecutando `process_document_worker --processed`. Si utilizas un proxy inverso externo (como Caddy o Nginx) delante de la aplicación con cabecera `Content-Security-Policy`, asegúrate de permitir `object-src 'self' blob:` para incrustar la vista previa de PDFs sin afectar el `X-Frame-Options: DENY` del resto de rutas.

### Versionado documental y estado de vigencia (`DRAFT` / `ACTIVE` / `SUPERSEDED`)

Para actualizar una base de datos PostgreSQL ya inicializada (p. ej. AWS Lightsail) antes de usar el control de versiones y vigencia (`Borrador`, `Vigente`, `Obsoleto`), ejecuta de forma idempotente cada comando en una línea:

```bash
docker compose --env-file .env -f compose.yaml exec -T postgres psql -1 -v ON_ERROR_STOP=1 -U postgres -d documents_db < scripts/database/migrations/011_document_lifecycle_and_versioning.sql
docker compose --env-file .env -f compose.yaml run --rm --no-deps embedding-db-role
docker compose --env-file .env -f compose.yaml run --rm --no-deps rag-chat-db-role
docker compose --env-file .env -f compose.yaml run --rm --no-deps search-db-role
docker compose --env-file .env -f compose.yaml run --rm --no-deps library-db-role
```

Todos los documentos existentes quedan inicializados automáticamente como `ACTIVE` (**Vigente**, `v1`) con `version_group_id = document_id` sin pérdida ni re-indexación obligatoria. En modo global («Todos los documentos»), el chat RAG consulta exclusivamente documentos `PROCESSED` + `ACTIVE`, y al seleccionar manualmente un documento `DRAFT` u `SUPERSEDED` muestra un aviso explícito de vigencia.

### Edición manual del título documental (`PATCH /api/v1/documents/{document_id}/title`)

No requiere nuevas migraciones SQL (usa la columna existente `filename` preservando `storage_path` intacto). En una base de datos ya inicializada (p. ej. AWS Lightsail), aplica únicamente el permiso mínimo `UPDATE (filename)` al rol `embedding_runtime`:

```bash
docker compose --env-file .env -f compose.yaml run --rm --no-deps embedding-db-role
```

### Embedding de consulta compartido (`POST /api/v1/internal/embed-query`, ahorro de ~600 MB de RAM)

Por defecto (`SHARED_EMBEDDING_SERVICE_URL` vacío), `rag-document-chat-service` usa su propio modelo E5 local y el endpoint interno responde `503` (*fail-closed*) si `EMBEDDING_INTERNAL_TOKEN` no está configurado. Para ahorrar ~600 MB de RAM en servidores como AWS Lightsail sin cargar una segunda copia de PyTorch/E5 en el contenedor de chat:

1. Genera un token interno aleatorio fuerte en el servidor (nunca lo subas a Git):

```bash
openssl rand -hex 32
```

2. Añade estas 4 variables al `.env` del servidor usando el mismo token generado:

```dotenv
EMBEDDING_INTERNAL_TOKEN=<token-generado>
SHARED_EMBEDDING_SERVICE_URL=http://rag-document-embedding-service:8000
SHARED_EMBEDDING_INTERNAL_TOKEN=<token-generado>
SHARED_EMBEDDING_TIMEOUT_SECONDS=10
```

3. Recrea únicamente los dos servicios afectados (sin tocar PostgreSQL ni volúmenes):

```bash
docker compose --env-file .env -f compose.yaml up -d --no-deps --build rag-document-embedding-service rag-document-chat-service
```

4. Realiza una consulta en el chat y verifica el ahorro de RAM con `docker stats`:

```bash
docker stats --no-stream rag-document-chat-service rag-document-embedding-service
```

`rag-document-chat-service` debe permanecer alrededor de ~80–150 MB de RAM (sin importar `sentence_transformers` ni cargar `/opt/e5-model`), mientras `rag-document-embedding-service` atiende `/api/v1/internal/embed-query` únicamente por la red interna de Docker.

### Recuperación de contraseña por correo (SMTP opcional en `auth-service`)

Por defecto (`EMAIL_HOST` vacío), la recuperación por correo permanece deshabilitada de forma segura (`503 SMTP_NOT_CONFIGURED`) y la pantalla de acceso indica contactar a un administrador del espacio. Para habilitar el envío de enlaces de recuperación (válidos por 30 minutos y con token únicamente en el fragmento `#` de la URL):

1. Añade las variables SMTP y el origen público en el `.env` del servidor (sin guardar credenciales en Git):

```dotenv
EMAIL_HOST=smtp.ejemplo.com
EMAIL_PORT=587
EMAIL_USE_TLS=true
EMAIL_HOST_USER=notificaciones@ejemplo.com
EMAIL_HOST_PASSWORD=<clave-smtp>
DEFAULT_FROM_EMAIL=KronDocs <notificaciones@ejemplo.com>
PASSWORD_RESET_ORIGIN=https://tu-dominio.ejemplo.com
```

2. Verifica que `PASSWORD_RESET_ORIGIN` use `https://` en producción y figure exactamente en `DJANGO_CORS_ALLOWED_ORIGINS` de `auth-service`. Si no coincide, `auth-service` rechaza el envío de enlaces (`503`) para evitar enlaces manipulados.

3. Recrea únicamente `auth-service` (sin tocar PostgreSQL ni volúmenes):

```bash
docker compose --env-file .env -f compose.yaml up -d --no-deps auth-service
```

## Resiliencia, solución de problemas y desinstalación segura

- **Caída temporal de PostgreSQL:** los servicios FastAPI exponen `/api/v1/health/db` y reconectan mediante `pool_pre_ping`; si un contenedor queda `unhealthy`, revisa `docker compose logs postgres` y reinicia con `docker compose up -d`.
- **Caída de Groq o cuota agotada:** el chat devuelve un estado tipificado (`rate_limited`, `auth_error`, `provider_error`) sin bloquear la búsqueda ni la biblioteca. Puedes cambiar a **Ollama local** en `/settings/ai` sin reiniciar servicios.
- **Ollama no accesible o memoria insuficiente:** verifica que levantaste el perfil `--profile local-llm` (`docker compose -f compose.yaml -f docker/compose/ollama.yml --profile local-llm ps`). Si un modelo de 7B excede la RAM disponible, selecciona un modelo más ligero del catálogo autorizado (`gemma2:2b` o `qwen2.5:3b`).
- **Desinstalación sin pérdida accidental de datos:**
  - `docker compose down` detiene y elimina contenedores conservando los volúmenes `postgres_data`, `runtime_secrets`, `auth_signing_keys`, `auth_verification_keys`, `ollama_models` y la carpeta `./documents`.
  - Solo usa `docker compose down -v` si deseas borrar permanentemente la base de datos y los secretos locales.
- **Medición de latencias en ejecución real:** con el stack activo, ejecuta `python3 scripts/eval/benchmark_local_budget.py` para registrar mediciones reales en `.release-reports/PERFORMANCE_BUDGET.json`.


## Migración SQL 012: Estado `is_active` en Áreas y Grupos (Paquete 3)

Para instalaciones existentes en producción (p. ej. AWS Lightsail), aplica esta migración idempotente antes de desplegar la nueva imagen de `auth-service` (`auth_runtime` ya tiene permisos completos sobre `public.tenant_areas` y `public.tenant_groups`, por lo que no se requieren cambios de roles ni `GRANT`):

```bash
docker compose -f docker/docker-compose.yml exec -T postgres \
  psql -U postgres -d "${POSTGRES_DB:-blandskron_documental}" \
  < scripts/database/migrations/012_tenant_areas_groups_is_active.sql
```

Verificación rápida:

```bash
docker compose -f docker/docker-compose.yml exec -T postgres \
  psql -U postgres -d "${POSTGRES_DB:-blandskron_documental}" \
  -c "SELECT table_name, column_name, data_type, column_default FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('tenant_areas','tenant_groups') AND column_name='is_active';"
```
