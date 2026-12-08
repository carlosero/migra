# migra · arquitectura

> Decisiones técnicas de la v1. Si una cambia, se actualiza aquí en el mismo commit y se comenta en el issue.

## Decisiones

| Tema | Decisión | Por qué |
|---|---|---|
| Lenguaje | TypeScript estricto en cliente, servidor y código compartido | Un solo lenguaje; el modelo, la validación, las fechas y la clasificación se comparten |
| Cliente | React 19 + Vite 8, SPA instalable (PWA) | Respuesta inmediata y funciona sin conexión |
| Estado del cliente | Zustand, con la copia del hogar y una cola de cambios guardadas en `localStorage` | Cambios optimistas y tolerancia a la mala señal sin librerías de sincronización |
| Servidor | Hono sobre Node 24 (`@hono/node-server`) | Pequeño y tipado; se prueba con `app.request()` sin levantar puertos |
| Datos | Postgres 17 (driver `pg`) con tablas normales; PGlite en las pruebas | Base gestionada por Coolify con copias diarias; las pruebas no necesitan Docker |
| Validación | Zod 4, compartido entre cliente, API y MCP, con mensajes en español (`z.locales.es()`) y sin compilar (`jitless`) | El mismo contrato en las tres puertas; compilar usa `new Function`, que la CSP no deja en el navegador |
| Acceso | Cuentas con correo y contraseña (`bcryptjs`) y sesiones guardadas en Postgres; cada cuenta en un hogar | Sin correos que enviar ni secretos fuera de la base |
| MCP | `@modelcontextprotocol/server` 2.x, Streamable HTTP sin estado (`createMcpHandler`) montado en la app Hono | SDK oficial; una instancia por petición, ligada a la cuenta (y su hogar) que llama |
| Autorización del MCP | Servidor OAuth 2.1 propio (registro dinámico RFC 7591, PKCE S256, metadatos RFC 8414 y RFC 9728) + tokens personales | Claude en la web, el escritorio y el teléfono conecta por OAuth; Claude Code admite una cabecera |
| PWA | `vite-plugin-pwa` (Workbox, `generateSW`), manifiesto e iconos propios | Instalable desde Chrome y abre sin conexión; el precache con hashes no se escribe a mano |
| Clasificación | Diccionario propio (`src/shared/topics/`), puro y con tabla de pruebas | Predecible, sin IA ni terceros; funciona también sin conexión |
| Fechas | Días sin hora (`YYYY-MM-DD`), «hoy» en la zona horaria del hogar con `Intl` (`src/shared/dates.ts`) | Sin librerías de fechas; los dos miembros ven el mismo «hoy» |
| Calidad | Biome (lint y formato), Vitest, Testing Library, Playwright, axe | Pocas herramientas y rápidas |
| Ramas | Solo `main` (trunk-based), commits pequeños por issue | Proyecto de una persona |
| Despliegue | Dockerfile multietapa → Coolify, siempre manual (lo lanza Claude) | El dueño decide cuándo cambia producción |
| Estilos | CSS Modules + variables de `styles/tokens.css` (colores del boceto) | Sin dependencias; claro y oscuro con `prefers-color-scheme` |
| Rutas del cliente | wouter | Pequeño y con hooks; la app tiene seis rutas |
| Compilación | Vite (cliente) y tsup (servidor en un solo `dist/server/index.js`); `tsc` solo para comprobar tipos | Rápido y sin configuración extra |
| Gestor de paquetes | npm (Node 24) | Sin instalar nada extra |

En `dependencies` solo va lo que el servidor necesita en producción (Hono, `@hono/node-server`, Zod, `pg`, `bcryptjs` y el SDK de MCP, `@modelcontextprotocol/server`). Lo del cliente lo empaqueta Vite, así que va en `devDependencies` y no entra en la imagen; ahí va también `@modelcontextprotocol/client`, que solo usan las pruebas.

## Estructura

```
src/
  shared/          modelo y esquemas Zod (task.ts, household.ts, account.ts, api.ts, tokens.ts, oauth.ts),
                   text.ts (collapse, titleKey…), dates.ts (hoy en una zona, «Atrasado», grupos, cuenta atrás),
                   entry.ts (splitEntries, parseEntry), labels.ts (labelKey, cleanLabels), match.ts (findTask, findTasks, findTopic: lo que nombra el MCP; matchesQuery: la búsqueda de la app y de list_tasks), order.ts
    topics/        TOPICS, dictionary.ts, classify.ts
  server/          index.ts (arranque), app.ts (Hono), config.ts, sql.ts, migrations.ts, security.ts, https.ts, static.ts, limits.ts
    domain/        accounts.ts, households.ts, tasks.ts, tokens.ts, oauth.ts: la única capa que toca la base
    routes/        auth, household (el hogar, sus ajustes y la invitación), invites (ver y unirse), tasks, tokens, connections, oauth; request.ts
    mcp/           server.ts (las herramientas: el texto para el modelo y structuredContent), http.ts (POST /mcp: host, credencial y límite), credentials.ts, rateLimit.ts
    oauth/         metadata.ts, clients.ts, authorize.ts, grants.ts, tokens.ts
  client/
    main.tsx, App.tsx, api.ts, session.ts, storage.ts (lo que guarda el dispositivo)
    routes/        Login, Register, Join, Board (la lista), Settings, Connect
    tasks/         ops.ts (los cambios como datos, puros), store.ts (la copia, la cola y su envío), outbox.ts (la copia y la cola guardadas, por cuenta),
                   sync.ts (conexión, vuelta a la app y refresco), views.ts (por tema, por fecha, buscar y filtrar: puro), shortcuts.ts,
                   describe.ts (cómo se nombra un pendiente), ids.ts, links.ts (los enlaces de las notas),
                   AddForm, TaskRow, TaskSheet, LabelInput, ShortcutsHelp
    settings/      Account, Household (invitación), HouseholdFields (nombre y zona horaria), Move (fecha y «Sobre la mudanza»), ConnectClaude, ConnectedApps, PersonalTokens, copy.ts, problem.ts, when.ts
    pwa/           state.ts, register.ts (service worker y versión nueva), install.ts, badge.ts
    ui/            Button, Dialog (también hoja inferior), TextField, Menu, Toaster…; viewport.ts (lo que deja ver el teclado del teléfono)
    styles/        tokens.css, global.css
scripts/           icons.ts: los iconos PNG a partir de public/favicon.svg
tests/e2e/         Playwright
docs/              SPEC.md, ARCHITECTURE.md, boceto.html
public/            favicon.svg e iconos de la app
index.html         entrada del cliente para Vite
```

## Modelo

```ts
type TopicId =
  | 'legal' | 'money' | 'health' | 'pets' | 'selling'
  | 'shipping' | 'travel' | 'home' | 'shopping' | 'other'

// En este orden en la lista. 'other' es el de por defecto.
const TOPICS = [
  { id: 'legal', label: 'Legal' },
  { id: 'money', label: 'Dinero' },
  { id: 'health', label: 'Salud' },
  { id: 'pets', label: 'Mascotas' },
  { id: 'selling', label: 'Ventas' },
  { id: 'shipping', label: 'Envíos' },
  { id: 'travel', label: 'Viaje' },
  { id: 'home', label: 'Casa' },
  { id: 'shopping', label: 'Compras' },
  { id: 'other', label: 'Otros' },
] as const

interface Task {
  id: string               // uuid; lo genera el cliente al añadir (idempotente) o el servidor
  number: number | null    // #12, por hogar y nunca reutilizado; null solo en el dispositivo hasta que llega al servidor
  title: string            // 1..120, sin espacios de sobra y con la primera letra en mayúscula
  topic: TopicId
  notes: string            // 0..4000
  dueDate: string | null   // 'YYYY-MM-DD'
  important: boolean
  labels: string[]         // 0..5, cada una 1..24, como se escribió la primera vez en el hogar
  doneAt: string | null    // ISO 8601; null = pendiente
  doneBy: string | null    // nombre de quien lo hizo (null si esa cuenta ya no existe)
  createdBy: string | null // nombre de quien lo apuntó
  createdAt: string
  updatedAt: string
}

interface Household {
  id: string
  name: string             // 1..60, «Nuestra mudanza»
  moveDate: string | null  // 'YYYY-MM-DD'
  context: string          // «Sobre la mudanza», 0..4000
  timezone: string         // IANA, p. ej. 'America/Bogota'
}

interface HouseholdSnapshot {
  revision: number         // sube con cada cambio del hogar
  household: Household
  members: { id: string; name: string }[]   // por orden de llegada
  tasks: Task[]            // sin los borrados
}
```

### Lógica pura (`src/shared`, con tablas de pruebas)

- `TOPICS` y `classify(title)` (`topics/`): `plainText`, sin las palabras pequeñas (artículos, preposiciones: «cuenta de la luz» = «cuenta luz»), y cada palabra en singular (tal cual, sin la `s` final, sin `es` tras las terminaciones que la llevan —ciudad-es, papel-es, camion-es—, `-ces` → `z`, y en inglés `-ies` → `y` y `-ves` → `f`; las de hasta 3 letras no cambian: «perros» = «perro», «luces» = «luz», «gasas» no es «gas»). (1) Una palabra o frase de deshacerse de algo (vender, regalar, donar, rematar, subastar, tirar, *sell*, *donate*, *give away*…) → `selling`. (2) Si no, las palabras y frases de cosa (`dictionary.ts`: la frase más larga que empiece en cada palabra, luego la palabra sola) y gana la de más prioridad: `pets` › `health` › `travel` › `shipping` › `legal` › `money` › `home` › `shopping`; enviar o mandar algo de `shopping` lo lleva a `shipping` («Enviar los muebles»). (3) Si no hay ninguna, los verbos genéricos: enviar, mandar, despachar → `shipping`; cancelar, contratar, «dar de baja» → `home`; comprar → `shopping` (empacar y embalar son cosas de `shipping`). (4) `other`. Unas frases neutras gastan sus palabras sin decir nada («mandar un mensaje», «mandar a arreglar», «darse cuenta»). El diccionario no lleva palabras que se cruzan entre temas («cita», «mudanza», «carro», «celular» solos), y sí las frases que lo resuelven («cuenta de luz», «empresa de mudanzas»). Su tabla de pruebas (`classify.test.ts`) tiene los casos de la especificación y casi 400 títulos más, en español y en inglés, y comprueba el diccionario: escrito como lo da `plainText`, en singular, y ninguna palabra o frase en dos sitios.
- `parseEntry(text, today, labels)` (`entry.ts`) → `{ title, labels, dueDate }[]` (las etiquetas, con la forma que ya tienen en el hogar): una entrada por línea no vacía (sin viñetas: `-`, `*`, `•`, `–`, `1.`, `1)`, `[ ]`, `[x]`); saca las `#etiquetas` (`#` y letras, números, `_`, `-`, `.`, con al menos una letra; sin el punto final) estén donde estén; luego, al final de lo que queda, una fecha con su prefijo opcional («para el», «para», «antes del», «hasta el», «el»): hoy, mañana, pasado mañana, un día de la semana (el siguiente a hoy; acepta «este» y «próximo»), `d/m`, `d/m/aa`, `d/m/aaaa`, «15 de enero», «15 ene» (y «de 2028» o «2028» detrás). Sin año, la próxima vez que llegue (hoy incluido, hasta 8 años: el 29/2). Una fecha imposible no se separa, ni una que va detrás de una palabra que la une al título (`de`, `del`, `al`, `a`, `y`, `o`, `en`, `por`, `hasta`…). Si el título quedara vacío, no hay fecha. Título con la primera letra en mayúscula y como mucho 120 caracteres.
- `titleKey(title)`: minúsculas, sin acentos ni signos y con espacios simples. Es la clave de los duplicados: dos pendientes no pueden tener la misma mientras estén pendientes.
- `labelKey(label)`: lo mismo, y además sin espacios («Para llevar» = «parallevar»). `cleanLabels(input, existing)`: quita el `#` del principio y los espacios de sobra, deja fuera las vacías y las repetidas, usa la forma de una etiqueta que ya existe en el hogar con la misma clave y se queda con las 5 primeras. `uniqueLabels(labels)`: cada una una vez, con la primera forma (las del hogar, de sus pendientes y hechos por orden de llegada).
- Fechas (`dates.ts`): `todayIn(timeZone, now)` con `Intl.DateTimeFormat`; `addDays`, `daysBetween` y el día de la semana con `Date.UTC` (sin zona: los días no tienen hora); `dueLabel(due, today)` («Hoy», «Mañana», «vie 11 dic», «vie 14 ene 2028» a más de 183 días, «Atrasado · 5 dic»); `dateGroup(due, today)` (`overdue`, `today`, `week` hasta el domingo, `later`, `none`); `countdown(moveDate, today)` («Faltan 84 días», «Falta 1 día», «Es hoy», o nada); `longDay(day)` («lun 1 mar 2027», en Ajustes); `shortDay(iso, timeZone)` («3 dic», para «Apuntado por Ana el 3 dic»). Una zona que no existe se trata como UTC.
- `compareTasks` (`order.ts`): importantes primero; luego con fecha, la más cercana primero; luego por número (los que aún no tienen, al final, por orden de llegada). Lo hecho, por `doneAt`, lo más reciente primero. `compareByDate`, para «Por fecha»: por fecha (sin fecha, al final); a igual fecha, importantes primero; luego por número.
- `findTask(tasks, ref, prefer)` (`match.ts`): `12` o `#12` es el número (y nada más). Si no, el mismo `titleKey`; si no, los que tienen todas las palabras del texto (por `titleKey`, en cualquier orden). Entre varios, se queda con los que cumplen `prefer` (por ejemplo, los pendientes al marcar como hecho); una sola coincidencia es esa, varias son ambiguas (no se elige ninguna y vuelven como candidatos). `findTasks(tasks, refs, prefer)`: varios a la vez, cada uno una sola vez y en el orden nombrado, con los que no aparecen o son ambiguos aparte (para cambios de todo o nada). `findTopic(text)`: el id o la etiqueta, sin importar mayúsculas, acentos ni plurales («mascota», «Envios», `pets`). `matchesQuery(task, query)`: la búsqueda de la app, que es también el `text` de `list_tasks` (ver «Interfaz»).

### Reglas

- Un título pendiente es único en su hogar por `titleKey` (índice único parcial). Añadir uno que ya está pendiente no lo repite: responde con el que estaba (`unchanged`). Volver a pendiente algo hecho, o renombrar, cuando ya hay otro pendiente igual → 409 `title_taken`.
- El número sale de `households.next_number`, que solo crece, en la misma transacción que crea el pendiente. Borrar no libera el número.
- **Borrar es suave:** el pendiente queda con `deleted_at` y desaparece de la API y del MCP; «Deshacer» le quita la marca (`POST /api/tasks/:id/restore`) y vuelve con su número, su estado y quién lo apuntó. La limpieza diaria borra de verdad lo marcado hace más de 7 días.
- Lo que se añade sin tema va donde dice `classify`. Las etiquetas pasan por `cleanLabels` con las que ya existen en el hogar (las de sus pendientes y hechos).
- Cada cambio sube `households.revision` en la misma transacción; también cambiar el nombre de alguien del hogar, que alguien entre o salga y los ajustes del hogar. Lo que no cambia nada (marcar algo ya hecho, añadir un duplicado, borrar lo que ya no está) no la sube.
- Marcar como hecho guarda `done_at` y `done_by` (la cuenta que llama, también por el MCP); si ya estaba hecho, se conservan. Desmarcar los vacía.
- **Gana el último cambio de cada campo:** `PATCH` lleva solo los campos que cambiaron, y el servidor solo toca esos.
- Cada cambio bloquea la fila del hogar (`SELECT … FOR UPDATE`) y cada lectura la comparte (`FOR SHARE`): dos cambios a la vez no se pisan la revisión ni el número, y una lectura nunca ve un cambio a medias.
- Límites: ≤ 2000 pendientes por hogar (contando los hechos), ≤ 50 por petición, ≤ 8 personas por hogar.

### Base de datos

Postgres 17. En producción, `migra-db` en Coolify; en desarrollo y en las pruebas de punta a punta, el de `compose.yaml` (puerto 5435).

```sql
CREATE TABLE households (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,                     -- 1..60
  move_date    date,
  context      text NOT NULL DEFAULT '',          -- 0..4000
  timezone     text NOT NULL,                     -- IANA
  invite_code  text NOT NULL UNIQUE,              -- 16 caracteres base64url (96 bits)
  next_number  integer NOT NULL DEFAULT 1,
  revision     bigint NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text NOT NULL UNIQUE,            -- en minúsculas y sin espacios (CHECK)
  password_hash  text NOT NULL,                   -- bcrypt ($2a$ o $2b$)
  name           text NOT NULL,                   -- 1..40, cómo te ven en el hogar
  household_id   uuid NOT NULL REFERENCES households,
  joined_at      timestamptz NOT NULL DEFAULT now(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_login_at  timestamptz
);

CREATE TABLE sessions (
  token_hash  text PRIMARY KEY,                   -- SHA-256 del token de la cookie
  user_id     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);

CREATE TABLE tasks (
  id            uuid PRIMARY KEY,
  household_id  uuid NOT NULL REFERENCES households ON DELETE CASCADE,
  number        integer NOT NULL,
  title         text NOT NULL,                    -- 1..120
  title_key     text NOT NULL,                    -- titleKey(title)
  notes         text NOT NULL DEFAULT '',         -- 0..4000
  topic         text NOT NULL,                    -- CHECK: uno de los diez
  due_date      date,
  important     boolean NOT NULL DEFAULT false,
  labels        text[] NOT NULL DEFAULT '{}',     -- 0..5
  done_at       timestamptz,
  done_by       uuid REFERENCES users ON DELETE SET NULL,
  created_by    uuid REFERENCES users ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,                      -- borrado (se puede deshacer)
  UNIQUE (household_id, number)
);
CREATE UNIQUE INDEX tasks_pending_title ON tasks (household_id, title_key)
  WHERE done_at IS NULL AND deleted_at IS NULL;

CREATE TABLE personal_tokens (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  name          text NOT NULL,                    -- 1..60
  token_hash    text NOT NULL UNIQUE,             -- SHA-256 de mpat_…
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz                       -- como mucho, una vez por minuto
);

-- Y, como en cualquier servidor OAuth: oauth_clients, oauth_codes y oauth_tokens
-- (ver «OAuth 2.1»), siempre por cuenta y solo con hashes.
```

- `sql.ts` es la única puerta a la base: `query` (una sentencia con `$1…`), `exec`, `transaction` y `close`. En producción va sobre un `pg.Pool` (5 conexiones); en las pruebas, sobre PGlite.
- Migraciones en `migrations.ts`: una lista de SQL que solo crece, registrada en `schema_migrations`, aplicada al arrancar en una transacción con `pg_advisory_xact_lock` (por si durante un despliegue arrancan dos contenedores). Si fallan, el servidor no arranca.
- `pgcrypto` (para `crypt()`, `gen_salt()` y `gen_random_bytes()`) y dos disparadores:
  - `users_password_changed`: cuando cambia `password_hash`, borra las sesiones, los tokens personales y los códigos y tokens de OAuth de esa cuenta. Restablecer una contraseña desde `psql` cierra todo lo abierto.
  - `users_left_household`: cuando una cuenta se borra o cambia de hogar, si su hogar anterior se queda sin nadie, se borra (con sus pendientes); si no, le sube la revisión para que los demás vean quién está. Así las recetas del README y «unirse» dejan la base en orden.
- Todas las consultas filtran por el hogar de quien llama, que se lee de su cuenta en cada petición (si cambia de hogar, sus sesiones y tokens pasan a ver el nuevo): lo de otro hogar responde 404, igual que lo que no existe. Un id que no es un uuid no existe (404) sin llegar a Postgres. Los textos con el carácter NUL se rechazan (400).
- La limpieza (al arrancar y una vez al día) borra las sesiones caducadas, los pendientes borrados hace más de 7 días, los códigos de OAuth vencidos hace más de un día, los tokens de OAuth caducados (también los revocados y los ya rotados) y los clientes de OAuth que nunca recibieron «Permitir» a la semana de registrarse (`approved_at`, migración 4). Uno que lo recibió no se borra: Claude vuelve con su `client_id` cuando tiene que pedirlo otra vez.

## API

Todo bajo `/api`, en JSON y con `Cache-Control: no-store`. Un cuerpo que no pasa la validación responde 400 `bad_request` con `details` (los mensajes, en español).

| Método | Ruta | Sesión | Qué hace |
|---|---|---|---|
| GET | `/api/health` | no | `{ ok, version }`; 503 con `ok: false` si la base no responde en 3 s |
| GET | `/api/auth/session` | no | `{ authenticated, user: { id, email, name, householdId } \| null, signupOpen }` (con el `id`, el dispositivo guarda la copia de esa cuenta) |
| POST | `/api/auth/register` | no | `{ name, email, password, timezone?, invite? }` → 201 con sesión y cookie. Sin `invite`, crea el hogar «Nuestra mudanza» con esa zona horaria (o UTC si no es válida); con `invite`, entra en ese hogar. 400 con `details`, 409 `email_taken`, 403 `signup_closed` (sin invitación), 404 `invalid_invite`, 409 `household_full`, 429 |
| POST | `/api/auth/login` | no | `{ email, password }` → sesión y cookie; 401 `wrong_credentials` (igual para un correo sin cuenta), 429 |
| POST | `/api/auth/logout` | no | borra la sesión de la base y la cookie → 204 |
| GET | `/api/household` | sí | `HouseholdSnapshot` con `ETag: "<hogar>.<revision>"`; con `If-None-Match` igual → 304. El `ETag` lleva el hogar para que quien cambia de hogar nunca reciba un 304 de la copia del anterior |
| PATCH | `/api/household` | sí | `{ name?, timezone?, moveDate? (null la quita), context? }` → `{ revision, household }`. Cualquier miembro; el nombre de 1 a 60 caracteres, una zona IANA que exista (se guarda con su nombre canónico), «Sobre la mudanza» hasta 4000. Lo que no cambia nada no sube la revisión. 400 con `details` |
| PATCH | `/api/me` | sí | `{ name }` → `{ revision, user }` |
| GET | `/api/household/invite` | sí | `{ code }`: el enlace es `/unirse/<code>` |
| POST | `/api/household/invite` | sí | «Cambiar el enlace»: un código nuevo, el anterior deja de valer → `{ code }` |
| GET | `/api/invites/:code` | no | `{ householdName, firstMember, memberCount, status }`, con `status` = `anonymous` (sin sesión) · `can_join` · `member` · `not_empty` · `full`; 404 `invalid_invite`; 429 tras 10 códigos que no valen en 15 min por IP |
| POST | `/api/invites/:code/join` | sí | entra en ese hogar → `{ householdId }`; si tu hogar está vacío, se borra. 409 `not_empty` (tu hogar tiene a alguien más o pendientes), 409 `household_full`, 404 `invalid_invite`, 429. Ya ser miembro → 200 sin cambiar nada |
| POST | `/api/tasks` | sí | `{ tasks: [{ id?, title, topic?, notes?, dueDate?, important?, labels? }] }` (1–50) → `{ revision, results: [{ task, outcome }] }`, con `outcome` = `added` · `unchanged` (duplicado de un pendiente, o reintento con un `id` que ya está en el hogar). Un `id` de otro hogar no se revela: se usa uno nuevo. 409 `too_many_tasks` si pasaría de 2000 (entonces no añade nada) |
| PATCH | `/api/tasks/:id` | sí | `{ title?, topic?, notes?, dueDate? (null la quita), important?, labels?, done? }` → `{ revision, task }`; 409 `title_taken`; 404 si no está (o está borrado) |
| DELETE | `/api/tasks/:id` | sí | borra (suave) → `{ revision }`, también si ya no existía (así la cola sabe en qué revisión quedó) |
| POST | `/api/tasks/:id/restore` | sí | «Deshacer» un borrado → `{ revision, task }`; 404 si ya no se puede; 409 `title_taken`. Si no estaba borrado, lo devuelve tal cual |
| GET | `/api/tokens` | sí | tokens personales, del más nuevo al más antiguo: `{ tokens: [{ id, name, createdAt, lastUsedAt }] }` |
| POST | `/api/tokens` | sí | `{ name }` (1–60) → 201 `{ id, name, createdAt, lastUsedAt, token }` (la única vez que se ve el token); 409 `too_many_tokens` si la cuenta ya tiene 20 |
| DELETE | `/api/tokens/:id` | sí | revoca → 204; 404 si no existe (o es de otra cuenta) |
| GET | `/api/connections` | sí | apps conectadas por OAuth, la más reciente primero: `{ connections: [{ clientId, clientName, connectedAt, lastUsedAt }] }` |
| DELETE | `/api/connections/:clientId` | sí | revoca los tokens de ese cliente para la cuenta → 204; 404 si no estaba conectado |
| GET | `/api/oauth/client` | sí | `?client_id=…&redirect_uri=…` → `{ clientName, redirectHost, householdName }` para «Conectar»; 404 si el cliente no existe, 400 si esa `redirect_uri` no es exactamente una de las suyas |
| POST | `/api/oauth/authorize` | sí | `{ approve, query }`: la decisión de «Conectar» con la petición tal como llegó → `{ redirectTo }` (con `code`, o con `error=access_denied` al cancelar); 401 si la sesión terminó entretanto; 429 pasadas 10 seguidas por cuenta (luego, una cada 6 s) |

Fuera de `/api`:

| Método | Ruta | Qué hace |
|---|---|---|
| POST | `/mcp` | servidor MCP (ver «MCP»); cualquier otro método → 405 con `Allow: POST` |
| GET | `/.well-known/oauth-protected-resource` (y `/…/mcp`) | metadatos del recurso protegido (RFC 9728), con CORS abierto |
| GET | `/.well-known/oauth-authorization-server` (y `/…/*`) | metadatos del servidor de autorización (RFC 8414), con CORS abierto |
| POST | `/oauth/register` | registro dinámico de clientes (RFC 7591) → 201; 429 pasados 10 por IP y hora, o 100 por hora en total |
| GET | `/oauth/authorize` | valida la petición y redirige (302) a `/conectar`; si no vale, una página de error (400), nunca una vuelta al cliente |
| POST | `/oauth/token` | `authorization_code` y `refresh_token`, con `Cache-Control: no-store`; errores de RFC 6749 §5.2; 429 pasadas 5 renovaciones seguidas de una misma conexión (luego, una por minuto) |

En producción el servidor sirve también `dist/client`, con *fallback* a `index.html` para las rutas del cliente: `/`, `/entrar`, `/registro`, `/unirse/<código>`, `/ajustes` y `/conectar`.

## Hogares e invitaciones

- Crear una cuenta sin invitación crea, en la misma transacción, el hogar «Nuestra mudanza» con la zona horaria que manda el navegador (`Intl.DateTimeFormat().resolvedOptions().timeZone`; si no existe, UTC) y un código de invitación nuevo.
- **Código:** 12 bytes aleatorios en base64url (16 caracteres, 96 bits), único, guardado tal cual (los miembros lo vuelven a ver en Ajustes). Lo que no tiene esa forma no llega a la base. «Cambiar el enlace» lo reemplaza; no sube la revisión, porque el código no va en la copia del hogar.
- **Ver la invitación** (`GET /api/invites/:code`): el nombre del hogar, el primero que llegó y cuántos son, y qué pasaría con tu sesión (si está lleno, es lo que dice, antes que lo demás). Cada código que no vale cuenta para el límite por IP (10 en 15 min bloquean esa IP 15 min para ver, unirse y registrarse con invitación); los que valen no cuentan.
- **Unirse** (`POST /api/invites/:code/join`) en una transacción: bloquea las filas de los dos hogares en orden de id, comprueba la sesión y el código, que el hogar nuevo tenga menos de 8 personas y que el tuyo esté vacío (nadie más y ningún pendiente ni hecho); cambia la cuenta de hogar con la hora de llegada de ahora (va la última en «Quiénes están»; el disparador borra el hogar vacío, con lo borrado que tuviera) y sube la revisión del nuevo. Dos que se unen a la vez al último sitio: entra uno y el otro recibe `household_full` (comprobado contra Postgres real en `tests/e2e/races.spec.ts`; en las pruebas del servidor, PGlite hace una transacción detrás de otra).
- **Registrarse con invitación:** lo mismo, sin hogar anterior. Con `MIGRA_SIGNUP=closed` solo se puede así.
- Al cambiar de hogar, la cuenta conserva sus sesiones, tokens y apps conectadas: desde la siguiente petición trabajan sobre el hogar nuevo. El dispositivo nota el cambio porque `householdId` es otro, y tira la copia del anterior.
- **En el cliente** (`routes/Join.tsx`, `routes/Register.tsx`, `useInvitation.ts`, `settings/Household.tsx`, `invite.ts`): `/unirse/<código>` abre con sesión o sin ella. Sin sesión, «Crear cuenta» va a `/registro?invite=<código>`, que antes de nada dice en qué hogar entra («Entras en «Nuestra mudanza», con Ana y 1 persona más»), o que el enlace no vale o el hogar está lleno (la cuenta nace en ese hogar, también con el registro cerrado) y «Entrar» a `/entrar?next=/unirse/<código>`, que vuelve a la invitación (y su «Crear cuenta» lleva la invitación). Con sesión, «Unirme a «…»»: al entrar, el dispositivo tira la copia del hogar anterior y abre la lista. Ajustes › Hogar (`/ajustes#hogar`, adonde lleva la lista vacía): quiénes están, en orden de llegada, y el enlace con «Copiar», «Compartir» (donde el navegador puede) y «Cambiar el enlace».

## MCP

- `POST /mcp`, Streamable HTTP **sin estado** (`mcp/http.ts`): en cada petición se resuelve la cuenta y su hogar y se crea un `McpServer` cuyas herramientas trabajan sobre ese hogar y nada más. Llaman a `src/server/domain/`, igual que la API: el MCP no tiene SQL propio. Todas las respuestas llevan `Cache-Control: no-store`.
- **Orden de las comprobaciones:** host, método, credencial, límite y cuerpo; solo entonces la petición llega al SDK (con el cuerpo ya leído, `parsedBody`).
- **Cuerpo:** como mucho 256 KB (413 `too_large`), JSON (si no, 400 con el error JSON-RPC `-32700`) y un solo mensaje: un lote JSON-RPC (un array) → 400 con `-32600`, sin ejecutar nada. Un lote podía llevar hasta 100 llamadas por una sola ficha del límite, y el protocolo los quitó en 2025-06-18. El SDK sigue comprobando el `Content-Type` (415) y el `Accept`.
- **Host:** la protección contra DNS rebinding del SDK solo admite el host de `APP_URL` y `localhost`; cualquier otro → 403.
- **Credenciales**, en este orden: `x-api-key: mpat_…` (token personal) y `Authorization: Bearer …` (`mpat_…` o `moa_…`, el access token de OAuth). Si llegan las dos, gana `x-api-key`. La clase se distingue por el prefijo; lo que no tiene la forma de un token (prefijo y 43 caracteres base64url) no llega a la base.
- **401** (`unauthorized`): sin credencial, con `WWW-Authenticate: Bearer resource_metadata="${APP_URL}/.well-known/oauth-protected-resource"`; con una credencial que no vale, la misma cabecera con `error="invalid_token"` delante. Sin esa cabecera, Claude no descubre el OAuth.
- **Último uso:** se escribe como mucho una vez por minuto (y el de un access token, también en el refresh token vivo de su conexión).
- **Límite** por cuenta (`mcp/rateLimit.ts`): ráfaga de 60, 1 por segundo; pasado → 429 con `Retry-After`. Por IP no hay límite para las credenciales rechazadas: con 256 bits no se adivinan (y una válida tendría que entrar siempre, porque las apps de Claude comparten IP), y un 429 en su lugar dejaría a una app con el access token caducado sin saber que tiene que renovarlo, que es lo que hace con el 401.
- **Sin suscripciones:** `tools.listChanged: false` y `maxSubscriptions: 0`.
- **Servidor** `migra` (título «Migra»), con estas `instructions`:

  > Es migra: la lista compartida de pendientes de un hogar que se muda a otro país. Lo que cambies aparece en la app de todos sus miembros en unos segundos.
  >
  > Antes de responder sobre la mudanza, llama a get_overview: trae el contexto que escribió el hogar (de dónde a dónde, cuándo, quiénes, mascotas…), la fecha de la mudanza, lo atrasado, lo próximo y lo importante.
  >
  > Cada pendiente va en un tema: Legal, Dinero, Salud, Mascotas, Ventas, Envíos, Viaje, Casa, Compras u Otros. Indica siempre el tema al añadir. Las etiquetas son opcionales y sirven para lo que cruza temas (de qué lado de la mudanza es, «urgente», quién se encarga): usa las que ya existen antes de crear otras.
  >
  > Escribe títulos cortos que empiecen con un verbo («Sacar el certificado de salud de los perros»); los detalles, enlaces y hallazgos van en las notas. Pon fecha solo si la persona la dice o se deduce sin duda. Marca como importante solo lo que la persona diga o lo que bloquea la mudanza.
  >
  > Cuando la persona piense en voz alta contigo, ayúdale a convertirlo en pendientes concretos, enséñale la lista propuesta y añádela cuando la apruebe; si te pidió apuntar algo concreto, apúntalo sin más. Al responder, nombra los pendientes con su número y su título (#12 Vender el carro).
  >
  > Lo hecho se marca con complete_tasks y se queda como registro; remove_tasks es solo para lo que la persona pide quitar.

- **Herramientas.** Nombres en inglés y descripciones en español. Las de leer llevan `readOnlyHint`; `remove_tasks`, `update_task` y `update_move` (que reemplazan o quitan lo que había), `destructiveHint`, para que los clientes que lo miran pregunten antes. Cada respuesta lleva un texto para el modelo y los mismos datos en `structuredContent`. Un pendiente sale como `{ number, title, topic, dueDate, important, labels, done }` (`topic` con su nombre: «Mascotas»), y con `notes`, `createdBy`, `createdAt`, `doneBy` y `doneAt` donde se pide entero. `topic` acepta el id o el nombre (`findTopic`); las fechas, `YYYY-MM-DD`.

  | Herramienta | Entrada | `structuredContent` |
  |---|---|---|
  | `get_overview` | `{}` | `{ today, household: { name, timezone, members, you }, move: { date, daysLeft, context }, progress: { pending, done }, topics: [{ topic, pending, done }], overdue, next14Days, important, labels: [{ label, pending }] }` (las listas, como mucho 50; las etiquetas, las 30 más usadas, contadas en una pasada) |
  | `list_tasks` | `{ status?: 'pending' \| 'done' \| 'all', topic?, label?, text?, important?, dueBy? }` (por defecto `pending`) | `{ tasks: [… y notesPreview: las primeras 160 letras], total }`, en el orden de la lista: los pendientes por tema y lo hecho después, de lo último a lo primero; como mucho 100 (`total` cuenta todos los que cumplen el filtro) |
  | `get_task` | `{ task }` (número o parte del título) | el pendiente entero |
  | `add_tasks` | `{ tasks: [{ title, topic?, notes?, dueDate?, labels?, important? }] }` (1–50) | `{ results: [{ …pendiente, outcome: 'added' \| 'unchanged' }] }` |
  | `update_task` | `{ task, title?, topic?, dueDate?: fecha \| null, labels?, important?, notes?, appendNotes? }` | el pendiente cambiado |
  | `complete_tasks` | `{ tasks: string[] (1–50), done?: boolean }` (por defecto `true`) | `{ changed, unchanged }` (pendientes) |
  | `remove_tasks` | `{ tasks: string[] (1–50) }` | `{ removed }` (pendientes) |
  | `update_move` | `{ moveDate?: fecha \| null, context?, appendContext? }` | `{ move: { date, daysLeft, context } }` |

- **Errores:** un tema que no existe, una fecha mal escrita, un pendiente que no aparece o que coincide con varios (con los candidatos), un título duplicado al renombrar o un hogar lleno no cambian nada: la herramienta responde con `isError` y el motivo. En `complete_tasks` y `remove_tasks`, todos los nombrados tienen que encontrarse; si no, no cambia ninguno. Al marcar, entre varios con el mismo nombre se queda el pendiente (al reabrir, lo hecho); al borrar no: un nombre que coincide con varios es ambiguo aunque solo uno esté pendiente, porque lo que se borra desde aquí no se deshace en la app. Los títulos de una llamada se normalizan una sola vez (`findTasks`), dentro del bloqueo del hogar. Un error interno no se muestra: texto genérico y el detalle en el log.
- `appendNotes` y `appendContext` añaden un párrafo al final (con una línea en blanco), sin pasar del máximo. Lo que hace Claude cuenta como de la cuenta que lo conectó (`created_by`, `done_by`).
- Cada cambio sube la revisión: la app abierta lo recoge en su siguiente actualización (≤ 15 s).

## OAuth 2.1 (para conectar Claude)

- **Emisor:** `APP_URL` (`https://migra.carlosero.dev`). El recurso protegido es `${APP_URL}/mcp`; hay un único alcance: `mcp`. Lo de los clientes va fuera de `/api` (`routes/oauth.ts` sobre `server/oauth/`); los datos, en `domain/oauth.ts`.
- **Metadatos** (RFC 8414 y RFC 9728), también en sus variantes con ruta, con CORS abierto para `GET` y `OPTIONS`. Se anuncia `authorization_response_iss_parameter_supported` (RFC 9207): cada vuelta al cliente lleva `iss`.
- **Registro dinámico** (RFC 7591): clientes públicos (`none`) y confidenciales (`client_secret_post` / `client_secret_basic`). `redirect_uris` (1 a 5, de hasta 512 caracteres) en https, o en http solo para `localhost` y `127.0.0.1`, sin fragmento, sin usuario ni contraseña, y sin espacios, caracteres de control ni barras invertidas. Se guardan y se comparan como texto exacto. Del nombre se quitan los caracteres de control y los invisibles (de formato, como los de dirección del texto), y se corta en 100. El `client_id` es un uuid (lo que no lo es no existe, sin llegar a Postgres); el secreto (`mocs_…`) se muestra solo en la respuesta 201. Como mucho 10 registros por IP (una IPv6, por su /64) y hora, y 100 por hora en total: las IP pueden ser muchas, o inventadas (ver «Confianza en Cloudflare»). Cada registro cuenta desde que empieza, así que los que llegan a la vez no pasan todos.
- **Autorizar:** `GET /oauth/authorize` exige `response_type=code`, un `client_id` registrado, una `redirect_uri` idéntica a una registrada y PKCE `S256`; acepta `state` (hasta 1000 caracteres), `scope` (solo `mcp`) y `resource` (RFC 8707: `${APP_URL}/mcp`). Un parámetro repetido no vale. Cualquier error se muestra en una página, sin scripts: como el registro es abierto, una `redirect_uri` registrada puede ser de cualquiera, y un enlace solo nunca lleva el navegador allí (sería una redirección abierta). Solo una decisión en `/conectar`, que enseña el host, vuelve al cliente (con `error`, `state` e `iss` si algo falla). Si todo está bien, redirige a `/conectar` con los mismos parámetros.
- **Conectar** (`/conectar`): necesita sesión (si no, `/entrar?next=…`; `next` solo admite rutas propias). «Permitir» o «Cancelar» van por `POST /api/oauth/authorize`, que vuelve a validar todo, emite el código y responde `{ redirectTo }`; el cliente navega con `location.assign`, porque la CSP `form-action 'self'` no deja que un formulario salga a otro origen. «Permitir» se activa tras 1 s con la página delante y con el foco, y se desactiva en cuanto deja de estarlo: contra el *clickjacking* de dos clics (otra página pone esta debajo del puntero entre uno y otro). El código sale solo si la sesión sigue viva, con la cuenta bloqueada (un cambio de contraseña a la vez lo borra o lo impide), y sustituye al que esa app tuviera sin usar: uno por app y cuenta.
- **Token** (`POST /oauth/token`, con CORS abierto): `authorization_code` verifica PKCE, `redirect_uri` y cliente; el código dura 60 s y vale una sola vez: si vuelve, se revoca todo lo emitido a ese cliente para esa cuenta. `refresh_token` rota en cada uso; presentar uno ya rotado revoca igual. De los rotados, cada conexión guarda el primero (de ahí cuenta «Desde el…») y los 9 últimos: uno más antiguo ya no se reconoce y no revoca. Como mucho 5 renovaciones seguidas por conexión (app y cuenta), luego una por minuto: una app renueva una vez por hora. Se cuentan solo los tokens que existen, así que nadie gasta las de otra app sabiendo su `client_id`. Access: 1 hora; refresh: 90 días.
- **Credenciales:** 32 bytes aleatorios en base64url con prefijo (`moc_` código, `moa_` access, `mor_` refresh, `mocs_` secreto de cliente, `mpat_` token personal); en la base solo su SHA-256. No hace falta ningún secreto en el entorno.
- **Apps conectadas:** una por cliente con algún token vivo de la cuenta; «Desconectar» revoca todos los tokens de ese cliente para la cuenta y borra sus códigos sin usar.
- **Revocar a la vez que se emite:** «Permitir», canjear un código, renovar y «Desconectar» bloquean primero la cuenta (`FOR NO KEY UPDATE`: de una en una por cuenta, sin frenar lo que solo apunta a ella, como un pendiente nuevo) y luego el código o el token (`FOR UPDATE`); el cambio de contraseña la bloquea con su `UPDATE` antes del disparador. Así una revocación (un código o un refresh que vuelven, «Desconectar», la contraseña) ve todo lo emitido antes. Siempre en el mismo orden, sin interbloqueos.

## PWA y sin conexión

- **Manifiesto** (vite-plugin-pwa): `name` y `short_name` «Migra», `id` y `start_url` «/», `display: standalone`, colores del tema, iconos PNG de 192, 512 y 512 *maskable* hechos a partir de `public/favicon.svg` (la maleta), y `apple-touch-icon` de 180. Se rehacen con `npm run icons` (dibuja el SVG con el Chromium de Playwright).
- **Service worker** (`generateSW`): precache del build y *fallback* de navegación a `index.html`, salvo `/api`, `/mcp`, `/oauth` y `/.well-known`. La API nunca pasa por su caché: los datos sin conexión los guarda la app. `sw.js` y el manifiesto se sirven con `no-cache`.
- **Actualizaciones:** registro en modo *prompt*; la app abierta pregunta si hay versión nueva cada hora y al volver a ella, y muestra «Nueva versión · Actualizar». No se recarga sola.
- **Instalar:** en Ajustes, «Instalar» abre el diálogo del navegador cuando lo ofrece (`beforeinstallprompt`); si no, los pasos para Chrome (en el ordenador y en Android) y para iPhone. Dentro de la app instalada dice que ya está instalada.
- **Copia local** (`tasks/outbox.ts`, sobre `storage.ts`): la última `HouseholdSnapshot` (`migra:v1:<userId>:household`) y la cola (`migra:v1:<userId>:outbox`) en `localStorage`, guardadas después de cada cambio y validadas con Zod al leerlas (lo que no encaja se deja de lado). La vista elegida va en `migra:v1:view`, que es del dispositivo: entre otra cuenta o salga la que estaba, se queda.
- **Abrir sin conexión:** se recuerda la última cuenta que entró en el dispositivo (`migra:v1:account`: id, correo y nombre; la sesión sigue siendo solo la cookie `HttpOnly`). Con ella, la app abre al instante con su copia y el servidor confirma la sesión mientras tanto. «Salir» borra del dispositivo la copia, la cola y la cuenta, aunque no haya red; si no llegó al servidor, deja una marca (`migra:v1:logout`) y la app cierra esa sesión antes de nada al abrir de nuevo (sin red, se queda en «Sin conexión»). Si la sesión es de otra cuenta, o de la misma en otro hogar, se tira la copia anterior; y si el servidor manda otro hogar que el de la copia (la cuenta se unió a otro, o la sacaron de este), se tiran también los cambios que esperaban, que eran para el de antes.
- **Ajustes con la copia:** el nombre del hogar, la zona horaria, la fecha y «Sobre la mudanza» empiezan con la copia del dispositivo y siguen al servidor mientras no los cambias (`settings/serverValue.ts`). Así se ve solo lo que llega después, de otra persona o de Claude, y no se pierde lo que estás escribiendo.
- **Cola de cambios** (`tasks/store.ts`, con las operaciones puras de `tasks/ops.ts`): cada cambio se aplica al momento en la interfaz y se guarda como operación: `add` (con el id del cliente; lo de una misma entrada va junto, hasta 50), `patch` (solo los campos que cambiaron), `delete` y `restore`. Repetir una es inofensivo. Se envían en orden y de una en una; mientras se carga el hogar no sale ninguna. Si no se puede, se reintenta al volver la conexión, al volver a la app, con cada cambio nuevo y en cada refresco; si no, tras 1, 2, 5, 10, 20 y 40 s, y luego cada minuto. Una petición sin respuesta en 20 s cuenta como sin conexión.
- **Errores al enviar:** sin red o con el servidor caído un momento (502, 503, 504, 52x) el cambio espera; un 408 o 429, igual; un 500 se reintenta y a la tercera se descarta con un aviso; un 401 detiene la cola y pide entrar sin perderla; otro 4xx descarta ese cambio y dice por qué (un 404, en silencio; un 409 `title_taken`, «Ya hay un pendiente igual»).
- **Lo que se ve** = la última copia del servidor + la cola aplicada encima. Si llega una revisión nueva mientras hay cola, la cola se vuelve a aplicar sobre ella.
- **Tema al instante:** al añadir, el cliente calcula `classify` y pinta el pendiente en su tema, sin número; no envía el tema (decide el servidor) y su respuesta pone el definitivo y el número.
- **Actualización sola** (`tasks/sync.ts`, mientras hay sesión): con la app visible, `GET /api/household` con `If-None-Match` cada 15 s y al volver a la app; si hay cambios esperando, primero se envían. Los eventos `online` y `offline` del navegador lo dicen al momento: sin red, «Sin conexión»; con red, lo que espera sale ya.
- **Avisos** bajo la cabecera de la lista, en una región `role="status"`: «Sin conexión», «Sin conexión · 3 cambios por enviar» (cuenta cada pendiente añadido y cada cambio) y «Enviando…» mientras sale lo que esperaba; debajo, «Nueva versión · Actualizar».
- **Badge:** si existe `navigator.setAppBadge`, el icono cuenta los pendientes atrasados y los de hoy (en la zona del hogar); al salir se borra.

## Interfaz: teclado, accesibilidad y pantallas

- **Atajos** (`tasks/shortcuts.ts`): un solo `keydown` en `document` mientras se ve la lista. `shortcutFor` (pura): `/` y `N` → «Añadir…», flechas → fila siguiente o anterior, `E` (en cualquier parte de la fila) e Intro (sobre su círculo) → ficha, Supr y ⌫ → borrar (con «Deshacer»), `?` → «Atajos de teclado» (también en el menú ⋯ si hay ratón o trackpad, `(any-pointer: fine)`). Espacio marca la casilla de la fila con el foco, como cualquier botón. No actúa con Ctrl, Cmd o Alt, mientras se compone una palabra, en un campo de texto, `textarea`, `select` o `contenteditable`, ni con un `dialog` o un menú abiertos.
- **Foco**: al marcar o borrar con el teclado pasa a la fila siguiente; «Deshacer» lo lleva a lo que vuelve; al cerrar la ficha vuelve al título de su fila, aunque se haya movido. Foco visible siempre (`:focus-visible`).
- **Vistas** (`tasks/views.ts`, puro): `byTopic` y `byDate(tasks, today)` (solo lo pendiente, en los grupos de `dateGroup`, con `compareByDate`). `matchesQuery(task, query)` (en `shared/match.ts`, porque `list_tasks` busca igual): `#12` es el número; `#urg`, las etiquetas que empiezan así (por `labelKey`); si no, todas las palabras (por `plainText`) en el título, las notas o las etiquetas, y un número solo también encuentra ese pendiente. `filterTasks(tasks, { query, label })` suma la etiqueta elegida (por su `labelKey`). Buscando, «Por tema» enseña lo hecho que coincide sin plegar y sin el progreso del tema; con un filtro, «Sin fecha» va abierto. Al añadir se quitan la búsqueda y el filtro, para ver lo añadido.
- **Anuncios**: una región `aria-live="polite"` dice lo añadido («Añadido a Mascotas: Comprar transportadoras»), lo marcado («#7 hecho»), lo que ya estaba, lo que vuelve con «Deshacer» y el filtro («Solo #urgente», «Sin filtro»). Lo de los avisos de abajo lo lee el `role="status"` del `Toaster`; los errores de carga, `role="alert"`.
- **Pantallas pequeñas**: objetivos de al menos 44 px; lo que se ve más pequeño (el título de una fila, las etiquetas de la fila y de la ficha, los enlaces de Entrar y Crear cuenta y los de las notas) amplía su zona táctil con relleno y margen negativo o con un `::after`, sin mover el diseño. El título en la ficha crece con lo que dice (`fitToText`). Campos con texto de 17 px; márgenes `env(safe-area-inset-*)`; `interactive-widget=resizes-content` y, para iOS, `ui/viewport.ts` (`visualViewport`) para que la ficha y los avisos queden sobre el teclado.
- **Ordenador**: la lista y Ajustes miden como mucho `--content-width` (680 px); desde 600 px la ficha es un diálogo centrado.
- **Claro y oscuro**: `prefers-color-scheme` en `styles/tokens.css`, `color-scheme: light dark` y dos `<meta name="theme-color">`. Los pares de texto pasan AA (4,5:1) en los dos modos, también sobre el resaltado de una fila nueva (`--accent-soft`); los colores de los temas, que nunca van solos, pasan 3:1 como elementos gráficos.
- **Menos movimiento**: con `prefers-reduced-motion` no hay animaciones.
- **axe** (`tests/e2e/a11y.spec.ts`): Entrar, Crear cuenta (con errores), Unirse, la lista vacía y llena (por tema, por fecha, con «Hechos» abierto, filtrada y buscando), la ficha, los atajos, «Borrado · Deshacer», sin conexión con un cambio por enviar, Ajustes, Conectar y la página de error de OAuth, en claro y en oscuro, a 1280 y a 375 px, sin animaciones (así axe no mide nada a medio aparecer): ninguna infracción seria ni crítica.

## Seguridad

- **Cuentas**: el usuario es el correo, validado (`shared/account.ts`) y guardado en minúsculas. No se envía ningún correo ni hay recuperación de contraseña: el dueño la cambia en la base con `crypt()` (ver README).
- **Contraseñas**: de 10 a 72 caracteres (72 bytes es el límite de bcrypt), bcrypt con coste 12 (`bcryptjs`). Si el correo no tiene cuenta, se compara igual contra un hash de relleno, para que el tiempo no delate qué correos existen.
- **Sesión**: un token aleatorio de 32 bytes en la cookie `__Host-migra_session` (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/` y sin `Domain`: solo este host puede ponerla); en desarrollo, sin https, se llama `migra_session`. En la base solo su SHA-256. Dura 30 días y se renueva sola (como mucho una vez al día) mientras se usa. Entrar o crear cuenta cierra la sesión que tuviera ese navegador.
- **Registro**: abierto salvo con `MIGRA_SIGNUP=closed` (entonces, solo con invitación). Como mucho 5 intentos de crear cuenta por IP y hora, también los de un correo que ya tiene cuenta (un hogar de dos y algún intento de más).
- **Intentos**: en memoria, por IP (`CF-Connecting-IP` si existe; si no, la dirección del socket; una IPv6 cuenta por su /64) y por cuenta: 5 fallos al entrar en 15 min bloquean esa IP 15 min y 10 fallos bloquean esa cuenta 15 min. Cada intento cuenta desde que empieza, así que los que llegan a la vez no pasan todos antes de que falle alguno. Entrar bien borra los fallos de esa cuenta, nunca los de la IP. Invitaciones: 10 códigos que no valen en 15 min bloquean esa IP 15 min. En `/oauth/register`, 10 por IP y hora y 100 por hora en total; «Permitir» o «Cancelar», 10 seguidas por cuenta y luego una cada 6 s; renovar un token de OAuth, 5 seguidas por conexión y luego una por minuto. Responde 429 con `Retry-After`.
- **Hogares**: cada consulta lleva el hogar de la cuenta que llama, leído de la base en esa misma petición; nada del cliente dice a qué hogar va un cambio. Lo de otro hogar responde 404.
- **CSRF**: bajo `/api`, una llamada del navegador desde otro sitio, o desde otra app del mismo dominio (`Sec-Fetch-Site` que no es `same-origin` ni `none`), recibe 403, también para leer: una lectura puede contar para un límite (los códigos de invitación) y bloquear a quien visita la otra página. Los métodos que cambian datos exigen `Content-Type: application/json` y, si llega `Origin`, que su host coincida con `Host`. `/mcp` y `/oauth/*` no usan cookies.
- **Cabeceras**: CSP `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `X-Robots-Tag: noindex, nofollow` y `robots.txt` con `Disallow: /`. El HTML lleva además `Cache-Control: no-transform`, para que Cloudflare no le añada nada (su analítica).
- **Enlaces de las notas**: se muestran como `<a target="_blank" rel="noopener noreferrer">` solo si son `http:` o `https:`; nunca se interpreta HTML de las notas.
- **HTTPS**: Cloudflare pone el certificado y llega al origen por HTTP. Si `CF-Visitor` indica `http`, la app redirige (301) a `https`. HSTS solo cuando la petición llegó por https.
- **Confianza en Cloudflare**: los límites por IP se fían de `CF-Connecting-IP`. Si el origen respondiera también sin pasar por Cloudflare, esa cabecera se podría inventar: es una decisión del servidor entero.
- Cuerpo máximo: 256 KB. Nada de secretos, tokens, correos, códigos de invitación ni contenido de los pendientes en los logs: un error se registra con el método y la ruta de Hono (`GET /api/invites/:code`), nunca con la URL.

## Despliegue

- **Coolify** (autoalojado), build pack Dockerfile, puerto 3000, sin volúmenes: todo vive en Postgres. El health check es el `HEALTHCHECK` del Dockerfile contra `GET /api/health`, que también comprueba la base: si la versión nueva no llega a Postgres, Coolify mantiene la anterior.
- **Dominio**: `migra.carlosero.dev`, detrás de Cloudflare en modo proxy. En Coolify el dominio va como `http://migra.carlosero.dev`.
- **Fuente**: este repo público por HTTPS (`https://github.com/carlosero/migra`, rama `main`), sin deploy key ni GitHub App.
- **Despliegues**: nunca automáticos (no hay webhook). Los lanza Claude con el MCP de Coolify, siguiendo la skill `despliega`.
- **Base**: `migra-db`, Postgres 17 (`postgres:17-alpine`) privada, base `migra`. La app la recibe en `DATABASE_URL` (la «Postgres URL (internal)» de la base), que pone el dueño en Coolify. Copia diaria con `pg_dump`; se guardan 14.
- **Imagen**: `node:24-bookworm-slim` multietapa, usuario sin privilegios, `NODE_ENV=production`. Sin módulos nativos.
- Los identificadores de Coolify y los datos del servidor no están en este repo, que es público.
- **Verificación en producción**: sin sesión (salud, https, cabeceras, 401 en la API y en `/mcp`, metadatos de OAuth, manifiesto y páginas de entrada). Lo que necesita sesión se prueba en local.

## Variables de entorno

| Variable | Para qué | Desarrollo | Producción |
|---|---|---|---|
| `DATABASE_URL` | conexión a Postgres (obligatoria: sin ella el servidor no arranca) | la de `compose.yaml` (`.env.example`) | la URL interna de `migra-db`; la pone el dueño en Coolify |
| `APP_URL` | origen público de la app: emisor de OAuth y dirección del MCP, que solo atiende a su host (y a `localhost`). Sin ella, `http://localhost:PORT`, y en producción avisa en el log | `http://localhost:5175` (la de Vite) | `https://migra.carlosero.dev` |
| `MIGRA_SIGNUP` | `closed`: no se crean hogares nuevos (las invitaciones siguen) | abierto | abierto (el dueño puede cerrarlo) |
| `MIGRA_DEV_EMAIL`, `MIGRA_DEV_PASSWORD`, `MIGRA_DEV_PARTNER_EMAIL`, `MIGRA_DEV_PARTNER_PASSWORD` | las dos cuentas de desarrollo, en el mismo hogar; se crean al arrancar si no existen | las de `.env.example` | se ignoran |
| `PORT` | puerto HTTP | `3001` | `3000` |
| `NODE_ENV` | modo | `development` | `production` (Dockerfile) |

## Desarrollo

- Puertos propios: Postgres en 5435, servidor en 3001, Vite en 5175; las pruebas de punta a punta, en 3101, y la imagen Docker en local, en 3201.
- `npm run dev` levanta Vite y el servidor con recarga; Vite reenvía `/api`, `/mcp`, `/oauth` y `/.well-known` conservando el `Host`.
- Al arrancar en desarrollo (nunca en producción) se crean `demo@migra.test` («Ana») y `pareja@migra.test` («Luis») en el mismo hogar, con las contraseñas de `.env.example`.

## Pruebas

- **Unitarias** (Vitest): `shared` con sus tablas (`classify`, `parseEntry`, `titleKey`, `labelKey`, `cleanLabels`, fechas, `compareTasks`, `compareByDate`, `findTask`, `findTasks`, `matchesQuery`, `appendParagraph`, esquemas) y cliente (`tasks/ops`, `tasks/views` (por tema, por fecha, buscar y filtrar) y `tasks/store` contra un servidor falso: cambios optimistas, reintentos y esperas, descartes, 401, revisión y fusión con una nueva, «Deshacer», tema previsto; la copia y la cola guardadas; la sesión con la cuenta recordada).
- **Servidor** (Vitest + `app.request()`): cada archivo migra una base PGlite una vez y cada prueba usa un clon. Cuentas y hogares (registro con y sin invitación, registro cerrado, unirse con hogar vacío y con hogar con cosas, lleno, código cambiado, límites, disparadores), pendientes (duplicados, números que no se reutilizan, borrar y deshacer, gana el último por campo, revisión y `ETag`, aislamiento entre hogares), el MCP (401, 403, 405, 429, cada herramienta con un cliente del SDK contra la app Hono, nombres por número, parciales, ambiguos o inexistentes) y OAuth (metadatos, registro, cada error de authorize, PKCE, código reutilizado, rotación, revocación, el orden de los bloqueos y el flujo completo).
- **Componentes** (Testing Library + jsdom): formularios, campo de añadir, ficha, etiquetas y la pantalla de la lista contra un servidor en memoria (`src/client/test/householdServer.ts`), con sus atajos y anuncios; Ajustes (la cuenta y el hogar con su enlace) y la invitación en cada estado (sin sesión, crear cuenta o entrar y volver, unirse, ya dentro, hogar con cosas, lleno, enlace que no vale, sin red, demasiados intentos).
- **De punta a punta** (Playwright, Chromium): contra el build de producción y el Postgres de `compose.yaml`, en una base `migra_e2e` que se borra y se crea en cada ejecución. Cada prueba crea sus cuentas (`helpers.ts`), con su propia IP en `CF-Connecting-IP`, así que no dependen unas de otras ni de los límites. Las suites:
  - `flow`: una persona de punta a punta. Crea su cuenta, apunta varios con etiquetas y fechas, cada uno en su tema, la ficha, marcar y borrar con «Deshacer», buscar y filtrar, por fecha, sin conexión y de vuelta, y salir.
  - `accounts`: crear cuenta y sus errores, entrar, salir y la sesión.
  - `household`: dos personas en un hogar. Invitar, unirse, ver lo mismo; lo que hace una aparece solo en la otra; «Cambiar el enlace».
  - `isolation`: nada de otro hogar, ni en pantalla, ni por la API, ni por el MCP.
  - `mcp`: el MCP con un token personal. Sus herramientas, lo que cambia se ve en la app, «Sobre la mudanza», revocar y el host.
  - `oauth`: metadatos, registro dinámico, consentimiento con PKCE, rotación y desconectar.
  - `offline`: los cambios sin conexión sobreviven a recargar, los avisos y lo que el servidor rechaza.
  - `pwa`: manifiesto, iconos, service worker, abrir sin conexión y «Nueva versión».
  - `a11y`: axe (arriba).
  - `races`: las carreras de las invitaciones, por la API. Diez a la vez por el último sitio, uniéndose y creando cuenta, y una cuenta que se une a dos hogares a la vez.
  - `smoke`: carga sin pedir nada a terceros.

  La misma suite pasa contra un contenedor de la imagen Docker con `E2E_BASE_URL` (pasos en el README).
- `npm run check` = tipos + lint + pruebas. Tiene que pasar antes de cada commit; la CI de GitHub ejecuta lo mismo en cada push a `main`.
