# migra

La lista compartida de pendientes de una mudanza a otro país: la gente de la casa apunta todo lo que hay que hacer y la lista lo ordena sola por temas (Legal, Dinero, Salud, Mascotas, Ventas, Envíos, Viaje, Casa, Compras y Otros), con fecha, notas, etiquetas e importante. Se instala como app desde Chrome, aguanta la mala señal y se maneja también desde Claude con su servidor MCP. Cada persona tiene su cuenta y todas las de un hogar ven y cambian lo mismo. Desplegada en el Coolify del dueño, en `migra.carlosero.dev`.

- Qué se construye: `docs/SPEC.md` · referencia visual: `docs/boceto.html`
- Cómo está hecho: `docs/ARCHITECTURE.md`
- Plan y avance: GitHub `carlosero/migra`, milestone `v1`, mapa #1 (los demás issues son sus sub-issues).
- Lo privado (identificadores de Coolify, servidor y proyectos de referencia en esta máquina) está en `CLAUDE.local.md`, que no se sube. Léelo al empezar a trabajar y antes de desplegar. Si no existe, busca los recursos en Coolify por nombre (`migra`, `migra-db`) y pregúntale al dueño lo que falte.

## Repo público

- Este repo es público. No subas nada personal: correos reales (en pruebas y ejemplos, solo `@migra.test` o `@example.com`), nombres de personas reales, identificadores o direcciones de Coolify y del servidor, IPs, rutas de esta máquina, nombres de otros proyectos del dueño, capturas con datos reales, contenidos de listas ni detalles de la mudanza real. Los ejemplos son neutros («acá», «allá», países de ejemplo).
- Lo privado va en `CLAUDE.local.md` o en `.env` (los dos en `.gitignore`). Antes de cada commit, revisa `git diff --cached` con esto en mente.
- Secretos: nunca en el repo ni en los logs. `.env.example` solo lleva valores de desarrollo.

## Ciclo de trabajo

- «trabaja» (o «sigue», «continúa», «dale», «avanza») → skill `trabaja` (`.claude/skills/trabaja/SKILL.md`): issue por issue, con commit y push a `main` de cada issue terminado y despliegue.
- «despliega» (o «deploy», «sube a producción») → skill `despliega` (`.claude/skills/despliega/SKILL.md`).
- Rama única: `main` (trunk-based).
- Todo trabajo va ligado a un issue. Si aparece trabajo nuevo, se crea un issue en el milestone `v1`, como sub-issue del #1.
- Subagentes (herramienta Agent) cuando aceleran sin pisarse: explorar un área, escribir tablas de pruebas de la lógica pura, revisar la seguridad o la accesibilidad, desplegar y verificar. Un solo escritor por archivo: quien lleva el issue integra, pasa `npm run check` y hace los commits.

## Comandos (los crea el #2)

```bash
npm run dev        # Vite (5175) + servidor (3001) con recarga; /api, /mcp, /oauth y /.well-known van por proxy
npm run check      # tipos + lint + pruebas: obligatorio antes de cada commit
npm test           # Vitest
npm run e2e        # Playwright contra el build de producción local (puerto 3101)
npm run build      # compila cliente y servidor en dist/
npm start          # sirve dist/ en :3001
npm run icons      # rehace los iconos PNG de la app desde public/favicon.svg
```

Para ver la app en el navegador interno: `preview_start` con la configuración `migra-dev` de `.claude/launch.json`. El Postgres de desarrollo se levanta con `docker compose up -d --wait db` (puerto 5435). Las dos cuentas de desarrollo (`demo@migra.test` y `pareja@migra.test`, en el mismo hogar) están en `.env.example` (cópialo a `.env`) y se crean solas al arrancar. Los puertos son propios para poder tener otras apps arrancadas a la vez.

## Convenciones

- Interfaz, issues, docs y mensajes de commit en español neutro (tú; sin voseo ni vosotros). Código, identificadores y comentarios en inglés. Los temas se llaman exactamente Legal, Dinero, Salud, Mascotas, Ventas, Envíos, Viaje, Casa, Compras y Otros.
- Commits: `tipo(área): descripción` (feat, fix, refactor, test, docs, chore, ci). El último commit de un issue termina con `(closes #N)`.
- TypeScript estricto; nada de `any` sin justificarlo.
- Lógica pura en `src/shared` (`classify`, `parseEntry`, `titleKey`, `labelKey`, fechas, `findTask`) y en la cola del cliente, siempre con tablas de pruebas.
- Una sola capa de dominio (`src/server/domain/`) para la API y el MCP: ni las rutas ni las herramientas escriben SQL propio. Cada consulta va con el hogar de quien llama.
- Cero peticiones a terceros: fuentes autoalojadas, sin analítica ni CDNs.
- Antes de suponer la API de una librería, consulta su documentación actual (context7).
- No borres `console.log` con textos en MAYÚSCULAS: son del dueño.

## Despliegue

- Coolify (MCP `Coolify_MCP`): app `migra` y base `migra-db`; dominio `migra.carlosero.dev` detrás de Cloudflare. Identificadores en `CLAUDE.local.md`.
- Los despliegues nunca son automáticos (no hay webhook, y así se queda): los lanza Claude con la skill `despliega` cuando el dueño lo pide y el ciclo «trabaja» al cerrar cada issue.
- `DATABASE_URL` de producción la pone el dueño en Coolify. Nunca se pide, se lee ni se escribe en el chat; tampoco contraseñas ni tokens.
- En producción no se crean cuentas ni se entra: se verifica sin sesión (salud, cabeceras, 401, metadatos de OAuth, manifiesto). Lo que necesita sesión se prueba en local.
