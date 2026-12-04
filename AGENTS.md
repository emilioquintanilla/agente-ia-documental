# Cómo colaborar en KronDocs — Document Intelligence (antes Blandskron Documental)

El [README](README.md) es la entrada humana. Los README presentan el mapa de cada ámbito. Los detalles viven en `docs/` y las reglas locales en `AGENTS.md`. El [índice de mantenimiento](docs/maintainers.md) enlaza las skills por ámbito. Usa [documental-project](.agents/skills/documental-project/SKILL.md) para cambios transversales. La [verificación de entrega](docs/release/README.md) describe comprobaciones, alcance local y avisos residuales. Delimita cada cambio en una issue o en la descripción del PR.

## Reglas permanentes de flujo y seguridad (obligatorias en todas las sesiones)

1. **Plan sencillo y aprobación previa (`"Aprobado"`):** Antes de programar o modificar código, presenta siempre un plan breve, claro y sin tecnicismos innecesarios y espera la confirmación explícita del usuario (`"Aprobado"`). Trabaja estrictamente **una fase o tarea a la vez**; al finalizar, detente y espera confirmación antes de iniciar la siguiente.
2. **Rama aislada y Pull Request directo a `main` (cero edición directa en `main`):** Nunca edites, hagas commit ni hagas push directamente sobre `main`. Crea siempre una rama separada desde `main` (`feature/...`, `fix/...`, `config/...` o `docs/...`) y al terminar abre un Pull Request hacia `main`. Consulta [la estrategia de CI/CD](docs/CI_CD_STRATEGY.md) como referencia de los workflows y controles automáticos, teniendo en cuenta que en este repositorio el flujo activo integra los PR directamente hacia `main`.
3. **Cambios modulares, mínimos y cero regresiones:** Realiza cambios acotados y mínimos estrictamente relacionados con la fase actual. No refactorices, toques ni reescribas módulos que ya funcionan bien (carga documental, autenticación, despliegue en Docker, compatibilidad con preview y diseño visual existente). Todo componente o vista nueva debe ser responsive (móvil y escritorio).
4. **Corrección de fallos sobre la rama nueva:** Si algo nuevo falla en pruebas, CI o revisión, corrígelo siempre en la rama de trabajo nueva sin alterar la versión estable de `main`.
5. **Protección total de `.env`, volúmenes de Docker y Codespaces Preview:** Nunca modifiques, expongas ni sobrescribas el archivo `.env` (local o del servidor de producción) ni los volúmenes persistentes de Docker (PostgreSQL, documentos indexados, claves en ejecución). Jamás ejecutes comandos destructivos como `docker compose down -v` o `git clean -fdx`. Conserva siempre la compatibilidad con la previsualización en GitHub Codespaces (`docker-compose.preview.yml`, `docker/preview/nginx-gateway.conf`, `scripts/preview/init-env.sh` y `.devcontainer/devcontainer.json`).
6. **Guía breve de verificación al cierre:** Al concluir cada fase o Pull Request, entrega una guía breve y sin tecnicismos con pasos concretos para probar y confirmar que todo funciona correctamente.

## Antes de empezar

1. Lee el `README.md` raíz y la documentación e instrucciones (`AGENTS.md` local) del componente que vas a tocar.
2. Ejecuta `git status --short` y `git branch --show-current`; conserva los cambios existentes. Verifica que `main` esté al día antes de crear la rama `feature/*`, `fix/*`, `config/*` o `docs/*`.
3. Revisa los Pull Requests abiertos (y las issues cuando estén habilitadas) antes de iniciar trabajo; retoma cambios pendientes antes de duplicarlos.

## Durante el trabajo

- Entrega incrementos revisables con objetivo, alcance y evidencia en el PR. Reutiliza contratos y convenciones; revisa consumidores, configuración y migraciones cuando cambien.
- Usa documentos sintéticos. No guardes claves, tokens, datos personales ni credenciales en código, ejemplos, logs o capturas.
- Código y recursos propios de Blandskron: conserva `LICENSE` y atribuciones de terceros. La demo se limita a desarrollo local en loopback (y al modo preview en Codespaces); Google Drive es opcional.
- `docs/` contiene documentación Markdown. Los reportes generados van a `.release-reports/` o a los artefactos de CI. El código de comprobación y mantenimiento vive en `scripts/` y las pruebas en sus suites.

## Git autorizado

El usuario autorizó crear/eliminar ramas de trabajo, hacer commits, abrir Pull Requests y hacer push a ramas de trabajo tras la aprobación del plan. Está prohibido editar o empujar directamente a `main`. Antes de eliminar o reescribir una referencia, verifica destino y commits por conservar. Antes de hacer push, verifica remoto, rama y cambios preparados (`git diff --cached --name-only`). No borres datos o recursos ajenos para limpiar el repositorio.

## Antes de cerrar

- Ejecuta las comprobaciones apropiadas al cambio y registra resultados y limitaciones en el PR:
  - **Frontend:** `npm run format`, `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm test`, `npm run build` y navegador cuando corresponda.
  - **Backend Python:** verifica sintaxis, reglas `ruff` (`F401`, `F841`, `E721` — usar `isinstance()` en vez de `type(x) is ...`) y evita imports `from tests.*` en suites pytest; en tests Django de `AuthServices` que consulten modelos `managed = False` (`Tenant*`, `TenantIntegration`, `AuditLog`), crea y elimina esas tablas compartidas con `connection.schema_editor()` en `setUpClass`/`tearDownClass`.
  - **Base de datos y triggers:** declara cualquier función trigger cross-schema (p. ej. `public.documents` → `studio.artifacts`) con `SECURITY DEFINER SET search_path = ...` para preservar los roles de privilegios mínimos sin errores `InsufficientPrivilege`.
  - **Compose y documentación:** `docker compose --env-file .env.example -f docker/docker-compose.yml config --quiet` (y valida también `docker-compose.preview.yml` cuando cambie el despliegue o el entorno), sincroniza las aserciones de variables de entorno en `.github/workflows/ci-fast.yml` si cambian variables de servicios, y ejecuta `python3 scripts/ci/check_docs_links.py`.
- Usa el proyecto sintético `bd-final-check` y `.env.example` para la verificación transversal; no montes archivos o secretos personales. Conserva migraciones y pruebas necesarias para operar instalaciones existentes.
- Actualiza `README.md` si cambian comandos, variables o recorrido de la demo. Valida enlaces al retirar documentación.
- No presentes un escaneo histórico como auditoría de otra imagen, ni un proveedor simulado como integración en vivo. Conserva evidencia fechada y disposición de avisos; reconstruye y reevalúa antes de otro despliegue.
