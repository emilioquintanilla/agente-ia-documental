# Design System — KronDocs: Document Intelligence

Documento rector del diseño visual de **KronDocs — Document Intelligence** (*Open Source · By BLANDSKRON*). Define la estética **Quiet Enterprise**: limpia, táctil y sobria, inspirada en Apple HIG, Linear y Claude. Se implementa con React 19 + CSS nativo tokenizado (sin Tailwind ni shadcn por ahora) y se valida con ESLint, Playwright y `@axe-core/playwright` bajo **WCAG 2.2 AA**.

> **Hoja de ruta del rediseño (3 PRs):** **A** tokens + CSS + este documento (este PR) · **B** iconos Phosphor · **C** chat (columna de 720 px, citas como píldoras, estados de pensamiento). Lo marcado como _pendiente_ se entrega en B o C.

---

## 1. Principios

1. **Calma antes que decoración:** superficies planas, bordes hairline de `1 px`, sin resplandores ni grillas de fondo.
2. **Regla 90 / 7 / 3:** 90 % neutros (lienzo, superficies, texto), 7 % acento azul (acciones y selección), 3 % estados (vigente, atención, alerta).
3. **Glass controlado:** el desenfoque (`--bg-glass` + `--blur-glass`) solo existe en la **cabecera fija** (`.chat-local-header`, `.mobile-topbar`) y en el **compositor flotante** (`.composer-box`). Menús flotantes (`FloatingPortal`), diálogos, tarjetas y popovers son **100 % opacos**.
4. **Accesibilidad primero:** el color nunca es el único canal; todo texto cumple `≥ 4.5:1` en claro y oscuro.
5. **Compatibilidad:** los tokens heredados (`--background`, `--surface`, `--foreground`, `--glass*`, …) siguen existiendo como **alias** de los tokens Quiet.

---

## 2. Arquitectura de Estilos y Capas

Los estilos viven en [frontend/src/shared/styles/](../frontend/src/shared/styles/index.css) y se cargan en orden determinista:

1. `tokens.css`: `@font-face` autohospedados, tokens Quiet por tema, alias heredados, escala de espaciado, radios, elevación y movimiento.
2. `global.css`: reset ligero, lienzo plano, tipografía base, foco accesible `:focus-visible` (`3 px` sólido) y `@media (prefers-reduced-motion: reduce)`.
3. `primitives.css`: `Button`, `IconButton`, `Badge`, `PageHeader`, `ThemeSwitcher`, `Brand` y `LoginPage`.
4. `navigation.css`: `AppShell`, `Sidebar` colapsable, búsqueda rápida `Ctrl+K`, cajón móvil (`ModalDialog`), cabecera móvil y menú de cuenta.
5. `chat.css`: estado inicial, mensajes, modo lectura editorial, `SafeMarkdown`, citas `[Fuente N]`, panel de fuentes, selector `Chat · Agente · Code Mode` y compositor.
6. `documents.css`: biblioteca, KPIs, tarjetas de documentos, carpetas y asignaciones.
7. `integrations.css`: conectores, `.settings-ai-*` y tablas `.ui-*` de Configuración IA, Knowledge Studio y Auditoría.
8. `dialogs.css`: `<dialog>` nativos, visor de documentos, exportaciones PDF y transferencias.

> **Blindaje automático en Lint:** `frontend/eslint.config.js` prohíbe tokens fantasma (`--border-subtle`, `--surface-card`, `--text-muted`, etc.) y restringe imports cruzados desde `shared/` y `entities/`.

---

## 3. Paleta Quiet

### 3.1 Tokens por tema (`tokens.css`)

| Token | Claro | Oscuro (grafito) | Uso |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#F5F5F7` | `#1C1C1E` | Lienzo de la aplicación |
| `--bg-nav` | `#F5F5F7` | `#18181A` | Barra lateral |
| `--bg-surface` | `#FFFFFF` | `#262628` | Tarjetas, paneles, diálogos |
| `--bg-surface-subtle` | `#F5F5F7` | `#212123` | Campos y zonas secundarias |
| `--bg-hover` | `#F2F2F4` | `#323236` | Hover y filas activas |
| `--bg-popover` | `#FFFFFF` | `#2C2C2F` | Menús flotantes (opacos) |
| `--bg-glass` | `rgba(255,255,255,.82)` | `rgba(38,38,40,.82)` | Solo cabecera fija y compositor |
| `--text-primary` | `#1D1D1F` | `#F5F5F7` | Texto principal |
| `--text-secondary` | `#6E6E73` | `#AEAEB2` | Texto secundario |
| `--text-tertiary` | `#6E6E73` | `#A1A1A6` | Texto terciario (ver 3.2) |
| `--icon-muted` | `#86868B` | `#8E8E93` | Solo iconos y decoración |
| `--border-hairline` | `rgba(0,0,0,.08)` | `rgba(255,255,255,.10)` | Bordes de `1 px` |
| `--border-emphasis` | `rgba(0,0,0,.14)` | `rgba(255,255,255,.18)` | Campos, menús, compositor |
| `--accent-primary` | `#0066CC` | `#70B8FF` | Acciones, enlaces, selección |
| `--accent-tint` | `#EAF3FF` | `rgba(77,163,255,.14)` | Fondo de selección y citas |
| `--status-ok-*` | fg `#137333` · bg `#E6F4EA` · solid `#1E8E3E` | fg `#5DD27A` | Vigente |
| `--status-warn-*` | fg `#8F4B00` · bg `#FEF7E0` · solid `#B25E09` | fg `#FFB340` | Atención |
| `--status-alert-*` | fg `#B3261E` · bg `#FCE8E6` · solid `#D93025` | fg `#FF7A72` | Alerta |

Regla de uso de estados: **`*-fg` para texto**, **`*-bg` para fondos**, **`*-solid` solo para bordes, puntos y rellenos** (los colores originales no cumplen AA como texto).

### 3.2 Contraste verificado (WCAG 2.2 AA)

| Par | Ratio | Resultado |
| :--- | ---: | :--- |
| `#1D1D1F` sobre `#FFFFFF` / `#F5F5F7` | 16,83 / 15,46 | AA |
| `#6E6E73` sobre `#FFFFFF` / `#F5F5F7` / `#F2F2F4` | 5,07 / 4,66 / 4,54 | AA |
| `#0066CC` sobre `#FFFFFF` / `#EAF3FF` | 5,57 / 4,97 | AA |
| `#FFFFFF` sobre `#0066CC` (botón primario) | 5,57 | AA |
| `#137333` sobre `#E6F4EA` (Vigente) | 5,24 | AA |
| `#8F4B00` sobre `#FEF7E0` (Atención) | 6,17 | AA |
| `#B3261E` sobre `#FCE8E6` (Alerta) | 5,55 | AA |
| Oscuro: `#F5F5F7` / `#AEAEB2` / `#A1A1A6` sobre `#262628` | 13,87 / ≥ 5,87 / 5,26 | AA |
| Oscuro: `#70B8FF` sobre `#262628` / tinte · `#0B0B0C` sobre `#70B8FF` | 7,18 / 5,69 · 9,36 | AA |

Ajustes respecto a la paleta de inspiración (no cumplían AA como texto): `#86868B` (3,62:1) pasa a `--icon-muted`; `#1E8E3E`, `#B25E09` y `#D93025` pasan a `*-solid`.

---

## 4. Tipografía

- **Sans:** `-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", ui-sans-serif, system-ui, sans-serif` (`--font-sans`; `--font-display` apunta a la misma pila). Inter está autohospedada en `public/fonts`.
- **Mono:** `"SF Mono", "JetBrains Mono", ui-monospace, …` (`--font-mono`) para código, atajos y etiquetas técnicas.
- **Lectura editorial:** `Source Serif 4` solo en el modo **Lectura** (`.message-text.reading-mode-serif`).
- Títulos: peso `600`, `letter-spacing: -0.02em`.

---

## 5. Forma, elevación y movimiento

### 5.1 Espaciado (base 4 px)

| Token | Valor | Uso |
| :--- | ---: | :--- |
| `--space-1` | `4px` | Icono–texto, badges |
| `--space-2` | `8px` | Gaps internos de botones y chips |
| `--space-3` | `12px` | Padding de inputs y filas |
| `--space-4` | `16px` | Padding estándar de tarjetas |
| `--space-5` | `20px` | Tarjetas principales y modales |
| `--space-6` | `24px` | Separación entre secciones (y entre mensajes del chat) |
| `--space-8` | `32px` | Márgenes de lectura |
| `--space-12` | `48px` | Estados vacíos y hero |

### 5.2 Radios concéntricos

`--radius-sm 8px` · `--radius-md 12px` · `--radius-lg 16px` · `--radius-xl 24px` · `--radius-pill 9999px`. **Regla concéntrica:** el radio interno es el externo menos el padding que los separa (p. ej. contenedor `24 px` con `12 px` de padding → elemento interno `12 px`).

### 5.3 Elevación

- Tarjetas: borde hairline + `--shadow-sm` (`0 1px 2px rgba(0,0,0,.04)`).
- Flotantes (compositor, menús, diálogos): `--shadow` / `--shadow-lg`, doble capa `0 2px 8px rgba(0,0,0,.04), 0 12px 32px rgba(0,0,0,.06)` (más intensa en `--shadow-lg` y en oscuro).
- Foco del compositor: halo `--focus-halo` (`0 0 0 3px rgba(0,102,204,.15)` en claro).

### 5.4 Glass controlado

`backdrop-filter: var(--blur-glass)` (`blur(16px)`) con `background: var(--bg-glass)` **únicamente** en `.chat-local-header`, `.mobile-topbar` y `.composer-box`, dentro de `@supports (backdrop-filter…)`: si el navegador no lo soporta queda la superficie opaca `--surface`. Con `prefers-reduced-transparency: reduce`, `prefers-contrast: more` o `forced-colors: active`, `--bg-glass` pasa a `--bg-surface` y `--blur-glass` a `none`.

Los alias heredados `--glass`, `--glass-strong` y `--glass-blur` quedan **opacos y sin desenfoque** (`--glass-blur: none`); no deben usarse en código nuevo.

### 5.5 Movimiento

- `--ease-apple: cubic-bezier(0.16, 1, 0.3, 1)` (alias heredado `--ease-standard`).
- `--duration-interact: 150ms` (hover, foco, botones; alias `--duration-fast` y `--duration`) y `--duration-viewer: 260ms` (apertura de visor y paneles; alias `--duration-slow`).
- Con `prefers-reduced-motion: reduce`, `--duration-interact` y `--duration-viewer` pasan a `0.01ms` y `--ease-apple` a `linear`; además `global.css` anula animaciones y transiciones.

---

## 6. Gestión de Temas (`ThemeProvider` & `ThemeSwitcher`)

- **Preferencia por defecto:** **Dark Mode (`"dark"`)** en primera visita.
- **Modos soportados:** `"dark"` (grafito Quiet), `"light"` (Quiet claro) y `"system"` (`prefers-color-scheme`).
- **Persistencia compatible:** `localStorage["krondocs:theme"]` (y `blandskron:theme` con el tema resuelto para integraciones y pruebas heredadas).
- Ambos temas son ciudadanos de primera clase: se validan con axe en claro y oscuro.

---

## 7. Primitivas Compartidas (`frontend/src/shared/components/`)

| Componente | Propósito | Variantes / Notas |
| :--- | :--- | :--- |
| **`Brand`** | Lockup oficial e isotipo SVG | `variant="wordmark" \| "compact" \| "isotipo"`, `showDescriptor`, `showSignature` |
| **`Button`** | Acción principal/secundaria accesible | `variant="primary" \| "secondary" \| "ghost" \| "danger"`, `busy`, soporte `forwardRef` |
| **`IconButton`** | Botón cuadrado `40×40 px` con icono | Requiere `aria-label` descriptivo |
| **`Badge`** | Etiqueta semántica de estado o procedencia | `neutral \| accent \| success \| warning \| danger \| info \| ai \| verified \| pending` |
| **`PageHeader`** | Cabecera editorial unificada | Superficie plana con borde hairline |
| **`ThemeSwitcher`** | Selector de 3 estados (`Oscuro · Claro · Sistema`) | Colapsa a botón de alternancia rápida cuando el sidebar está contraído |
| **`ModalDialog`** | Contenedor modal nativo accesible | Gestión de foco, cierre por `Escape` y restitución al disparador |
| **`FloatingPortal`** | Menús y popovers flotantes opacos | Superficie `.floating-portal-surface`, cierre por scroll externo, clic fuera o `Escape` |
| **`Icon`** | Adaptador único sobre `@phosphor-icons/react` | Exportaciones nombradas estrictas (tree-shaking), `weight="regular"` por defecto y `weight="duotone"` en estados activos o destacados |

---

## 8. Patrones UX/UI de Inteligencia Documental

1. **Workspace orientado a fuentes:** al abrir la aplicación se presenta un **chat nuevo limpio** (Empty State centrado con tarjetas discretas de inicio; en modo oscuro incluye un resplandor radial azulado muy sutil en la base con `pointer-events: none`), manteniendo el historial de chats recientes accesible en la barra lateral.
2. **Columna de lectura y asimetría (`chat.css`):** columna centrada de `720 px` (`max-width: 720px`) compartida entre mensajes y compositor; los mensajes del usuario se presentan en una burbuja compacta a la derecha (`--bg-canvas`, radio `18 px`) y las respuestas de KronDocs se renderizan sin caja directamente sobre `--bg-surface` con `24 px` de separación vertical.
3. **Citas, extractos y micro-interacciones:**
   - Cada afirmación citada `[Fuente N]` es una píldora clicable (`--accent-tint` / `--accent-primary`) que abre el panel de **Fuentes verificadas** con el extracto resaltado (`--status-warn-bg` + borde izquierdo `3 px solid var(--status-warn-solid)`).
   - El estado de búsqueda RAG anuncia `role="status"` con un punto de pulso sutil (`Buscando en tus documentos…`), sin *spinner* genérico y respetando `prefers-reduced-motion`.
   - El botón **Copiar** (en mensajes y en el visor de extractos) confirma con el ícono `Check` en `--status-ok-fg` durante `2000 ms` y limpia el temporizador al desmontar.
4. **Markdown limpio:** tablas (`.md-table`) sin bordes verticales (solo separadores horizontales hairline) dentro de un contenedor `.ui-table-scroll` con desplazamiento horizontal contenido en móvil; bloques citados `> ` estilizados como *callouts* `.md-callout` con borde izquierdo `--accent-primary`.
5. **Lectura editorial confortable:** el botón **Lectura** (`aria-pressed`) alterna `Source Serif 4` a `15.5 px`, `line-height: 1.78` y medida de `68ch`.
6. **Orquestación agéntica y Code Mode (HITL):** selector en píldora `Chat · Agente · Code Mode`; `AgentRunPanel` con `Badge` semánticos y aprobación humana destacada con superficie `warning`.
7. **Navegación rápida (`Ctrl+K`):** atajo o botón del sidebar; respeta permisos efectivos y anuncia selección con roles `listbox`/`option`.
8. **Vigencia documental:** los chips de vigencia usan los tokens `--status-ok-*`, `--status-warn-*` y `--status-alert-*` (texto `fg` sobre `bg`).

---

## 9. Selectores protegidos (no alterar)

Las pruebas de Playwright dependen de estos selectores; no se renombran ni se eliminan sus estilos base:

- `.sidebar-account`, `.sidebar .brand-symbol-img`, `.message-text.reading-mode-serif`, `form.profile-form`.
- El relleno izquierdo calculado de los campos con icono del perfil (`paddingLeft` medido en `modern-ui.spec.js`): no sobrescribir el `padding-left` de los campos con icono de `primitives.css`.
- Roles ARIA, nombres accesibles y textos visibles.
- Capas de `FloatingPortal` y modales (`--z-popover`, `--z-modal`) y su opacidad.

---

## 10. Checklist WCAG 2.2 AA

- [x] Contraste mínimo ≥ 4.5:1 en texto normal (tabla 3.2) y ≥ 3:1 en iconos informativos, en Dark y Light Mode.
- [x] Indicador de foco visible (`3 px solid var(--focus)`) en todos los controles interactivos.
- [x] Tamaño mínimo de objetivo táctil (`≥ 40 px` en botones y `≥ 44 px` en navegación móvil).
- [x] Navegación por teclado completa (skip link `#main-content`, `Escape` en modales/menús, `Ctrl+K`).
- [x] Soporte para `prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast: more` y `forced-colors: active`.
- [x] Cero desplazamiento horizontal a `320 px` y `390 px`.
- [x] Verificación automatizada con `@axe-core/playwright` (`wcag2a`, `wcag2aa`, `wcag21aa`, `wcag22aa`).
