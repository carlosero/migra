# migra

La lista compartida de pendientes de una mudanza a otro país. La gente de la casa apunta todo lo que hay que hacer —papeles, mascotas, vender cosas, enviar cajas, pasajes, comprar cosas allá— y la lista lo ordena sola por temas, con fecha, notas, etiquetas e importante. Se instala como app desde Chrome, aguanta la mala señal y se maneja también hablando con Claude, a través de su servidor MCP.

> En desarrollo: la v1 se sigue en el milestone `v1` (mapa en el issue #1).

- Qué es y cómo se usa: [docs/SPEC.md](docs/SPEC.md)
- Cómo está hecho: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Boceto visual de referencia: [docs/boceto.html](docs/boceto.html) (descárgalo y ábrelo en el navegador)

## Cómo desplegar

migra vive en Coolify, en https://migra.carlosero.dev, con su base Postgres `migra-db`. Coolify construye el `Dockerfile` de este repo público y **no despliega solo**: no hay webhook, así que un push a `main` no cambia producción. Tras subir a `main`, Claude lanza el despliegue con el MCP de Coolify (skill `despliega`), o el dueño lo hace desde el panel con «Redeploy».

- La app recibe la base en `DATABASE_URL` (la «Postgres URL (internal)» de `migra-db`, secreta), que pone el dueño en Coolify, y su dirección pública en `APP_URL` (`https://migra.carlosero.dev`): es el emisor de OAuth y la dirección del MCP, que solo atiende a ese host. Sin `DATABASE_URL` no arranca; sin `APP_URL` arranca con `http://localhost:PORT`, avisa en el log y Claude no puede conectarse.
- Las migraciones corren solas al arrancar. El `HEALTHCHECK` de la imagen llama a `/api/health`, que también pregunta a la base: si la versión nueva no llega a Postgres, Coolify mantiene la anterior.
- Cloudflare pone el HTTPS y llega al origen por HTTP; la app redirige a `https` lo que llega por `http` y no se deja indexar (`robots.txt` y `X-Robots-Tag`).
- Comprobación rápida: `curl https://migra.carlosero.dev/api/health` debe responder `{"ok":true,…}`.
- Con `MIGRA_SIGNUP=closed` en Coolify no se pueden crear hogares nuevos; los enlaces de invitación siguen funcionando.

Para probar la imagen en local contra el Postgres de `compose.yaml`:

```bash
docker build -t migra:local .
docker run --rm -p 3201:3000 -e DATABASE_URL=postgres://migra:migra@host.docker.internal:5435/migra migra:local
```

Para pasarle las pruebas de punta a punta a esa imagen: con `E2E_BASE_URL`, Playwright no arranca ningún servidor ni vacía la base, así que cada pasada empieza con la base `migra_e2e` vacía y un contenedor recién arrancado (los límites por IP viven en su memoria). `APP_URL` es la dirección de las pruebas: de ella salen el emisor de OAuth y el host al que atiende el MCP.

```bash
npm run e2e:reset   # vacía la base migra_e2e en el Postgres de compose.yaml
docker build -t migra:local .
docker run -d --rm --name migra-e2e -p 3201:3000 \
  -e DATABASE_URL=postgres://migra:migra@host.docker.internal:5435/migra_e2e \
  -e APP_URL=http://localhost:3201 \
  migra:local
until curl -sf http://localhost:3201/api/health > /dev/null; do sleep 1; done
E2E_BASE_URL=http://localhost:3201 npm run e2e
docker stop migra-e2e
```

## Recetas en la base

migra no envía correos ni tiene, en la v1, «salir del hogar» ni «quitar a alguien». Esas cosas las hace el dueño desde la base. En Coolify, abre la terminal de `migra-db` y entra con:

```bash
psql -n -U postgres migra
```

(`-n` apaga el historial de `psql`, para que una contraseña no quede guardada en el servidor.) El correo va en minúsculas, como se guarda. Cada orden responde `UPDATE 1` o `DELETE 1`; con `0`, ese correo no tiene cuenta.

**Poner una contraseña nueva** (de 10 a 72 caracteres, como en la app; una comilla simple se escribe doble, `''`). Cierra todas las sesiones de esa cuenta y revoca sus tokens personales y sus apps conectadas (lo hace un disparador de la base), así que lo que estuviera conectado tendrá que volver a conectarse:

```sql
UPDATE users SET password_hash = crypt('la-contraseña-nueva', gen_salt('bf', 12)) WHERE email = 'persona@example.com';
```

**Sacar a alguien de su hogar**, sin borrar su cuenta: pasa a un hogar nuevo y vacío, «Nuestra mudanza», con la zona horaria del que deja. Lo que apuntó se queda en el hogar que deja. Sus sesiones y sus conexiones siguen abiertas, ya sobre el hogar nuevo:

```sql
WITH h AS (
  INSERT INTO households (name, timezone, invite_code)
  SELECT 'Nuestra mudanza', old.timezone, translate(encode(gen_random_bytes(12), 'base64'), '+/', '-_')
  FROM users u JOIN households old ON old.id = u.household_id
  WHERE u.email = 'persona@example.com'
  RETURNING id
)
UPDATE users SET household_id = h.id, joined_at = now() FROM h WHERE users.email = 'persona@example.com';
```

**Borrar una cuenta**, con sus sesiones, sus tokens personales y sus apps conectadas. Lo que apuntó se queda en el hogar (sin nombre de quién lo apuntó); si era la última persona del hogar, el hogar se borra entero, con sus pendientes:

```sql
DELETE FROM users WHERE email = 'persona@example.com';
```

## Desarrollo

Requisitos: Node 24 (`.nvmrc`), npm y Docker (para el Postgres de desarrollo).

```bash
npm install
cp .env.example .env
docker compose up -d --wait db   # Postgres 17 en 127.0.0.1:5435
npm run dev                      # http://localhost:5175 (Vite) con el servidor en :3001
```

Vite reenvía `/api`, `/mcp`, `/oauth` y `/.well-known` al servidor, conservando el `Host`. Sin `DATABASE_URL` el servidor no arranca; las migraciones se aplican solas al arrancar.

Al arrancar en desarrollo (nunca en producción), el servidor crea las dos cuentas de `.env.example` si no existen, en el mismo hogar: `demo@migra.test` («Ana») y `pareja@migra.test` («Luis»). Así se prueba lo compartido con dos navegadores.

Las pruebas (`npm run check`) no necesitan Docker: usan PGlite, un Postgres en WebAssembly. Las de punta a punta (`npm run e2e`) sí: borran y vuelven a crear la base `migra_e2e` en el Postgres de `compose.yaml` en cada ejecución.

| Comando | Qué hace |
|---|---|
| `npm run dev` | cliente (Vite, 5175) y servidor (3001) con recarga |
| `npm run check` | tipos + lint + pruebas; obligatorio antes de cada commit |
| `npm test` | pruebas con Vitest |
| `npm run e2e` | Playwright contra el build de producción local (o contra `E2E_BASE_URL`) |
| `npm run e2e:reset` | vacía la base `migra_e2e` (`npm run e2e` lo hace solo; a mano, para probar la imagen Docker) |
| `npm run build` | compila cliente y servidor en `dist/` |
| `npm start` | sirve `dist/` en http://localhost:3001 |
| `npm run format` | formatea con Biome |
| `npm run icons` | rehace los iconos de la app a partir de `public/favicon.svg` |

Con Claude Code, di «trabaja» para avanzar issue por issue y «despliega» para publicar `main`.
