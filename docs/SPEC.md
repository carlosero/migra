# migra · especificación de la v1

> Definida el 2026-12-07. El avance se sigue en GitHub: milestone `v1`, issue #1 (mapa).
> Referencia visual: [`docs/boceto.html`](boceto.html) (descárgalo y ábrelo en el navegador).

## Qué es

migra es la lista de pendientes de una mudanza a otro país, compartida por la gente de la casa. Todo lo que hay que hacer —papeles, mascotas, vender cosas, enviar cajas, pasajes, comprar cosas allá, averiguar cosas— se apunta en cuanto a alguien se le ocurre, y la lista lo ordena sola **por temas**. Cada pendiente puede llevar una fecha («para cuándo»), notas y etiquetas.

Se instala como app desde Chrome (en el ordenador y en el teléfono) y se maneja también hablando con Claude, a través de su servidor MCP. Claude no solo apunta: con el contexto de la mudanza ayuda a pensar (qué falta, qué toca ahora, qué es lo más importante) y apunta él mismo lo que salga de la conversación, ya con su tema y sus etiquetas: «en migra, apunta que hay que vender el carro antes de marzo», «¿qué nos falta esta semana?», «¿qué es lo más importante ahora?».

Cada persona tiene su cuenta y pertenece a un **hogar**: todo lo de migra es del hogar y todos sus miembros ven y cambian lo mismo. Vive en el servidor del dueño (Coolify), en https://migra.carlosero.dev.

> «Queremos algo simple, fácil de traquear. No queremos un millón de features». Ante la duda, menos.

## Principios

1. **Apuntar es instantáneo.** Escribir y pulsar Intro, o decírselo a Claude. Nada se interpone entre acordarse de algo y apuntarlo.
2. **Se ordena sola.** Cada pendiente cae en su tema sin pensarlo; cambiarlo es un toque.
3. **Compartida.** Todos los del hogar ven y cambian lo mismo, y se ve quién apuntó y quién hizo cada cosa.
4. **Claude es de la casa.** Conoce el contexto de la mudanza, responde qué falta y qué toca, y apunta lo que sale de pensar juntos.
5. **Privada.** Cada hogar ve solo lo suyo. Sin analítica, sin terceros, sin indexación.

## Hogar y cuentas

- Cada persona tiene su cuenta: **correo y contraseña**, y nada más. Sin ningún servicio de correo: ni verificación, ni códigos, ni enlaces, ni «olvidé mi contraseña». Es decisión del dueño. Cada persona recuerda su contraseña; si alguien la pierde, el dueño la cambia en la base (receta en el README).
- Al crear la cuenta se pide además **tu nombre** (hasta 40 caracteres): es cómo te ven los demás del hogar. Se cambia en Ajustes.
- Cada cuenta pertenece a un **hogar**, y todo lo de migra es del hogar: pendientes, etiquetas, fecha y contexto de la mudanza. Todos sus miembros ven y cambian lo mismo.
- Crear una cuenta sin invitación crea un hogar nuevo, «Nuestra mudanza» (se puede renombrar; hasta 60 caracteres).
- **Invitar:** en Ajustes › Hogar está el enlace de invitación (`https://migra.carlosero.dev/unirse/<código>`), con «Copiar», «Compartir» (donde el navegador lo permita) y «Cambiar el enlace» (el anterior deja de valer). Cualquiera del hogar puede invitar. Quien abre el enlace ve el nombre del hogar, crea su cuenta (o entra con la suya) y queda dentro. Hasta **8 personas** por hogar.
- Si quien abre el enlace ya tiene cuenta y su hogar está vacío (sin nadie más y sin pendientes, ni hechos), se cambia al nuevo y el vacío se borra; si no, se le explica que no puede, sin tocar nada.
- En la v1 no hay «salir del hogar» ni «quitar a alguien»: el README trae la receta SQL, igual que la de cambiar una contraseña.
- Registro abierto por defecto. Con `MIGRA_SIGNUP=closed` no se pueden crear hogares nuevos, pero los enlaces de invitación siguen funcionando (también para crear cuenta).

## Pendientes

| Campo | Cómo es |
|---|---|
| Título | 1–120 caracteres, corto y accionable; empieza con mayúscula |
| Tema | uno de los diez de abajo; lo elige la lista sola |
| Notas | texto libre opcional, hasta 4000 caracteres; los enlaces se pueden tocar |
| Fecha | opcional: un día, sin hora, «para cuándo» (sea el límite o el día en que se hará) |
| Importante | sí o no (★) |
| Etiquetas | de 0 a 5 |
| Número | `#12`, corto, por hogar y nunca reutilizado: sirve para decirle a Claude «marca la 12 como hecha» |

- **Estado:** pendiente o hecho. Lo hecho no se borra: se queda como registro de lo avanzado, plegado al final de su tema, y se puede desmarcar.
- **Quién y cuándo:** «Apuntado por Ana el 3 dic · Hecho por Luis el 5 dic». Lo que hace Claude cuenta como de la persona que lo conectó.
- **Sin duplicados:** apuntar un título igual al de otro pendiente (sin importar mayúsculas, acentos ni signos) no lo repite: se resalta el que ya estaba. Uno igual a algo ya hecho sí se apunta: es otra vez.
- **Orden dentro de un tema:** primero los importantes; luego los que tienen fecha, la más cercana primero; luego el resto, por número. Los hechos, del más reciente al más antiguo.
- **Número:** lo pone el servidor al guardarlo. Lo apuntado sin conexión no lo tiene hasta que se envía.
- **Borrar** quita el pendiente y muestra «Borrado · Deshacer» durante 5 segundos; «Deshacer» lo devuelve con su número, su estado y quién lo apuntó.
- Un hogar tiene como mucho 2000 pendientes (contando los hechos).

## Temas

Fijos en código y en este orden. Un tema sin pendientes ni hechos no se muestra. **Otros** es el de por defecto.

| Tema | Qué va ahí |
|---|---|
| **Legal** | documentos y trámites: visas, residencia, pasaportes, apostillas, actas, poderes, notaría, abogados, licencias |
| **Dinero** | bancos, cuentas, tarjetas, transferencias, impuestos, seguros que no son médicos |
| **Salud** | médicos, citas, seguro médico, recetas, historial, vacunas, dentista |
| **Mascotas** | veterinario, vacunas, microchip, certificados, permisos y el viaje de las mascotas |
| **Ventas** | vender, regalar o donar lo que no se lleva |
| **Envíos** | cajas, empacar, mudanceros, contenedor, courier, guardamuebles |
| **Viaje** | pasajes, vuelos, equipaje, hotel, traslados |
| **Casa** | la vivienda y sus servicios: dejar la de ahora y conseguir la nueva (alquiler, contrato, luz, agua, internet, teléfono, cambio de dirección) |
| **Compras** | lo que hay que comprar, antes de irse o al llegar: muebles, electrodomésticos, ropa… |
| **Otros** | lo demás |

### Clasificación automática

Un diccionario propio de palabras y frases en español y en inglés, sin distinguir mayúsculas, acentos ni plurales, sin IA ni servicios externos:

1. Si el título habla de deshacerse de algo (vender, regalar, donar, rematar, *sell*, *donate*…) → **Ventas**.
2. Si no, decide la palabra de cosa del tema con más prioridad: **Mascotas › Salud › Viaje › Envíos › Legal › Dinero › Casa › Compras**. Una frase conocida («seguro médico», «cuenta de luz») cuenta como una sola cosa. Enviar o mandar algo de Compras es un envío («Enviar los muebles»).
3. Si solo hay un verbo genérico: comprar → **Compras**; enviar o empacar → **Envíos**; cancelar o contratar → **Casa**.
4. Si nada coincide, **Otros**.

| Título | Tema |
|---|---|
| Vender el carro | Ventas |
| Regalar la jaula vieja de los perros | Ventas |
| Certificado de salud de los perros | Mascotas |
| Comprar transportadoras para los perros | Mascotas |
| Seguro médico internacional | Salud |
| Comprar los pasajes | Viaje |
| Cotizar un contenedor | Envíos |
| Apostillar los títulos | Legal |
| Abrir una cuenta en un banco de allá | Dinero |
| Cancelar el internet | Casa |
| Comprar un colchón | Compras |

- Claude, por el MCP, indica siempre el tema (lo hace mejor que el diccionario); si no lo indica, se usa la misma clasificación.
- La app la usa para pintar el pendiente en su tema al instante, también sin conexión; el servidor tiene la última palabra.
- Cambiar el tema a mano es un toque en la ficha. En la v1 la lista no aprende de esas correcciones: los títulos casi nunca se repiten.

## Etiquetas

- Libres y del hogar, para lo que cruza temas: de qué lado de la mudanza es («acá», «allá»), «urgente», quién se encarga, «averiguar».
- Se escriben con `#` al añadir (`#urgente`) o en la ficha, que sugiere las que ya existen. Se comparan sin mayúsculas, acentos, espacios ni signos («Acá», «aca» y «ACÁ» son la misma) y se conserva cómo se escribió la primera.
- Hasta 5 por pendiente, de hasta 24 caracteres. Al añadir, una etiqueta lleva al menos una letra: `#12` es un número de pendiente, no una etiqueta.
- Van en chips neutros: el color es de los temas.
- Tocar una etiqueta filtra la lista por ella («#urgente ✕» arriba para quitar el filtro).
- No tienen pantalla propia: existen mientras algún pendiente (o algo hecho) las use.

## Fecha e importante

- En la fila, la fecha se lee sola: «Hoy», «Mañana», «vie 11 dic» (con el año si queda a más de seis meses: «vie 14 ene 2028») y lo vencido, «Atrasado · 5 dic», en color de aviso (con la palabra, nunca solo el color). Lo hecho no se marca como atrasado.
- «Hoy» es el de la zona horaria del hogar: la del navegador de quien lo crea, y se cambia en Ajustes. Así los dos ven lo mismo aunque uno esté de viaje.
- Importante: ★ en la fila y arriba en su tema. Para lo que bloquea la mudanza o no se puede olvidar.

## La mudanza

- **Fecha de la mudanza** (opcional, del hogar): la cabecera dice «Faltan 84 días» («Falta 1 día», «Es hoy»). Pasada la fecha, ya no se muestra.
- **Sobre la mudanza** (opcional, del hogar, hasta 4000 caracteres): el contexto para Claude, en texto libre: de dónde a dónde, cuándo, quiénes van, mascotas y lo que deba tener en cuenta. Claude lo lee al empezar (`get_overview`) y lo actualiza si se lo piden. Se edita en Ajustes.

## Pantallas

`/entrar`, `/registro` (con nombre), `/unirse/<código>`, `/` (la lista), `/ajustes` y `/conectar`. Sin sesión solo se ven `/entrar`, `/registro` y `/unirse/<código>`.

### Entrar (`/entrar`) y Crear cuenta (`/registro`)

- **Entrar:** correo y contraseña, y un enlace a «Crear cuenta» (si el registro está abierto). El mismo mensaje sirve para un correo sin cuenta y para una contraseña equivocada.
- **Crear cuenta:** tu nombre, correo, contraseña (al menos 10 caracteres) y repetirla. Avisa de que no hay forma de recuperarla. Al crearla, entras directamente a tu lista vacía, en un hogar nuevo «Nuestra mudanza» (o en el de la invitación, si vienes de un enlace). No se envía ningún correo. Si el registro está cerrado y no traes invitación, lo dice y enlaza a «Entrar».

### Unirse (`/unirse/<código>`)

- «Te invitaron a «Nuestra mudanza» (Ana y 1 persona más)», con «Crear cuenta» y «Entrar».
- Con sesión: «Unirme a «Nuestra mudanza»». Si ya estás en ese hogar, lo dice y lleva a la lista; si tu hogar no está vacío, explica que no puedes cambiarte sin tocar nada; si el hogar ya tiene 8 personas, lo dice.
- Un enlace que no vale (cambiado o mal copiado) lo dice y lleva a «Entrar».

### La lista (`/`)

```
┌───────────────────────────────────────────────┐
│ Migra                     Faltan 84 días   ⋯  │
│ ████████░░░░░░░░░░░░░░░░  21 de 55 hechos     │
│ ┌─────────────────────────────────────┐   ＋  │
│ │ Añadir… (#etiqueta · para el 15/1)  │       │
│ └─────────────────────────────────────┘       │
│ [ Por tema | Por fecha ]                  🔍  │
│ ● LEGAL · 3                             2/5   │
│   ○ ★ Apostillar los títulos  dom 20 dic  #4  │
│   ○ Renovar los pasaportes  #allá         #9  │
│   ○ Averiguar requisitos de residencia   #11  │
│   ▸ Hechos · 2                                │
│ ● MASCOTAS · 2                          0/2   │
│   ○ Certificado de salud  Atrasado · 5 dic #2 │
│   ○ Comprar transportadoras               #7  │
│ ● VENTAS · 4                            3/7   │
│   …                                           │
└───────────────────────────────────────────────┘
```

- **Cabecera:** «Migra», la cuenta atrás si hay fecha de mudanza y el progreso del hogar («21 de 55 hechos», con una barra).
- **Añadir…** arriba, siempre a mano. Intro añade (Mayús+Intro, una línea nueva). Una línea es un pendiente; si pegas varias líneas, se añaden todas (las comas no separan: los títulos las llevan), sin las viñetas de una lista pegada («- », «• », «1. », «[ ] »). Las `#etiquetas` y una fecha al final se separan solas (`parseEntry`, tabla abajo).
- **Por tema** (por defecto): los temas en su orden, cada uno con su color, cuántos pendientes le quedan y su progreso (hechos de total). Lo hecho, plegado al final de su tema («▸ Hechos · 2»), cada uno con quién lo hizo y cuándo («Luis · 5 dic»).
- **Por fecha**, solo lo pendiente: **Atrasados**, **Hoy**, **Esta semana** (de mañana al domingo), **Más adelante** y **Sin fecha** (plegado), cada fila con el color y el nombre de su tema. Dentro de cada grupo, por fecha; a igual fecha, primero los importantes y luego por número.
- La vista elegida se recuerda en el dispositivo.
- **Buscar** (🔍): por título, notas, etiqueta o número (`#12`), sin importar mayúsculas ni acentos. Filtra la vista en la que estás; en «Por tema» abre los «Hechos» que coinciden.
- **Fila:** casilla, ★, título (hasta dos líneas), etiquetas, fecha y el número en pequeño. La casilla marca como hecho («Hecho · Deshacer»); el resto de la fila abre la ficha.
- **Ficha** (hoja inferior en el teléfono, diálogo en el ordenador): título, tema (diez botones), fecha (con «Quitar»), importante, etiquetas (sugiere las que ya existen), notas (con sus enlaces debajo, para tocarlos), quién y cuándo, y «Borrar». Se guarda con «Listo» o al cerrarla; solo se envía lo que cambió.
- **Menú ⋯:** Ajustes, Atajos de teclado (con ratón o trackpad) y Salir. No hay «vaciar»: con dos personas es demasiado peligroso.
- **Lista vacía:** invita a apuntar lo primero, a invitar a tu pareja y a conectar Claude.
- **Avisos** bajo la cabecera cuando hace falta: «Sin conexión», «Sin conexión · 3 cambios por enviar», «Enviando…», «Nueva versión · Actualizar».
- **Teclado** (en el ordenador): `/` o `N` llevan a «Añadir…»; las flechas arriba y abajo recorren la lista; Espacio marca o desmarca; `E` (o Intro) abre la ficha; Supr (o ⌫) borra, con «Deshacer»; `?` muestra los atajos. Ninguna tecla suelta actúa mientras escribes en un campo, con un diálogo o un menú abierto, ni con Ctrl, Cmd o Alt.

#### `parseEntry`

En los ejemplos, hoy es el lunes 2026-12-07.

| Escrito | Título | Etiquetas | Fecha |
|---|---|---|---|
| `Vender el carro #acá para el 15/1` | Vender el carro | acá | 2027-01-15 |
| `Comprar pasajes antes del 20 de febrero` | Comprar pasajes | — | 2027-02-20 |
| `llamar al veterinario mañana` | Llamar al veterinario | — | 2026-12-08 |
| `Cita con el dentista el viernes #urgente` | Cita con el dentista | urgente | 2026-12-11 |
| `Revisar 3/4 de las cajas` | Revisar 3/4 de las cajas | — | — |
| `Llamar al banco el 31/2` | Llamar al banco el 31/2 | — | — |

- Las `#etiquetas` se quitan del título estén donde estén.
- La fecha va al final de la línea, con o sin «para el», «para», «antes del», «hasta el» o «el» delante: hoy, mañana, pasado mañana, un día de la semana (el próximo: un lunes, «el lunes» es el de la semana que viene; también «este lunes» o «el próximo lunes»), `d/m`, `d/m/aa`, `d/m/aaaa`, «15 de enero» o «15 ene» (con el año detrás, si quieres: «15 de enero de 2028»).
- Sin año, la próxima vez que llegue ese día (hoy incluido). Una fecha imposible se queda en el título, y también una unida a él por «de», «del», «al», «y», «o»… («la cuota del 20 de febrero», «hoy o mañana»). Si quitar la fecha dejara el título vacío, todo es título.
- El título empieza con mayúscula y, si pasa de 120 caracteres, se corta.

### Ajustes (`/ajustes`)

- **Tu cuenta:** correo, nombre (se puede cambiar) y «Salir».
- **Hogar:** nombre (se puede cambiar), quiénes están, enlace de invitación («Copiar», «Compartir» y «Cambiar el enlace») y zona horaria.
- **La mudanza:** fecha (con «Quitar») y «Sobre la mudanza».
- **Instalar la app:** botón «Instalar» si el navegador ofrece la instalación; si no, los pasos (Chrome en el ordenador: menú ⋮ → Enviar, guardar y compartir → Instalar página como app; Chrome en Android: menú ⋮ → Instalar app; iPhone: Safari → Compartir → Añadir a pantalla de inicio). Dentro de la app instalada, dice que ya está instalada.
- **Conectar con Claude:** la dirección del servidor MCP, `https://migra.carlosero.dev/mcp`, con «Copiar», el nombre sugerido del conector («migra») y los pasos: en Claude (web, escritorio o teléfono) → Ajustes → Conectores → Añadir conector personalizado → nombre «migra» y la dirección → Conectar → «Permitir» en migra. Cada persona conecta su cuenta.
- **Apps conectadas:** las que aprobaste (nombre, desde cuándo, último uso), cada una con «Desconectar».
- **Tokens personales** (para Claude Code u otras herramientas que dejan poner una cabecera): crear uno con un nombre (se muestra una sola vez, junto al comando listo para copiar), lista con el último uso y «Revocar».
- Los cambios de Ajustes necesitan conexión; sin ella, se dice y no se pierde lo escrito.

### Conectar una app (`/conectar`)

Cuando Claude pide acceso: «Claude quiere usar los pendientes de «Nuestra mudanza»: ver, añadir, cambiar, marcar y borrar». Botones «Permitir» y «Cancelar», y con qué cuenta entraste. Si no hay sesión, primero «Entrar» y luego vuelve aquí.

### En todas las pantallas

- Pensadas para una mano: objetivos táctiles de al menos 44 px, márgenes que respetan la muesca y la barra de inicio del iPhone, y campos con texto de 16 px o más (iOS no hace zoom al escribir). La ficha y los diálogos quedan por encima del teclado del teléfono.
- En el ordenador la lista no pasa de unos 680 px de ancho y la ficha es un diálogo centrado.
- Claro u oscuro según el sistema, con la barra del navegador a juego. Contraste AA en los dos.
- Accesible: casillas y encabezados con su nombre, foco siempre visible, y un lector de pantalla oye lo que pasa al añadir, marcar y deshacer. Si el sistema pide menos movimiento, no hay animaciones.

## Con Claude (MCP)

`POST https://migra.carlosero.dev/mcp`, con OAuth 2.1 (Claude en la web, el escritorio y el teléfono, como conector personalizado) o con un token personal (Claude Code). Cada persona conecta su cuenta y las herramientas trabajan sobre su hogar. El servidor se llama `migra` (título «Migra»). Lo que hace Claude aparece en la app de todos en unos segundos.

| Herramienta | Qué hace | Ejemplo |
|---|---|---|
| `get_overview` | el punto de partida: hoy, el hogar y sus miembros, fecha de la mudanza y días que faltan, «Sobre la mudanza», pendientes y hechos por tema, atrasados, próximos 14 días, importantes y etiquetas en uso | «¿cómo vamos?», «¿qué toca ahora?» |
| `list_tasks` | pendientes (por defecto), hechos o todos; por tema, etiqueta, texto, importantes o con fecha hasta un día; con el principio de las notas | «¿qué falta de Mascotas?», «¿qué hay para esta semana?» |
| `get_task` | un pendiente completo, con sus notas y quién y cuándo | «¿qué apuntamos de la residencia?» |
| `add_tasks` | añade uno o varios (1–50) con título, tema, notas, fecha, etiquetas e importante | «apunta vender el carro y comprar los pasajes» |
| `update_task` | cambia título, tema, fecha (o la quita), etiquetas o importante; reemplaza las notas o les añade algo al final | «ponle fecha 15 de enero», «anota en la 12 lo que averiguamos» |
| `complete_tasks` | marca como hechos, o los devuelve a pendientes | «ya compramos los pasajes» |
| `remove_tasks` | borra pendientes, solo si se pide | «quita la 7» |
| `update_move` | fecha de la mudanza, y reemplazar «Sobre la mudanza» o añadirle algo | «nos mudamos el 15 de marzo», «apunta en el contexto que el contrato de aquí vence en abril» |

- Un pendiente se nombra por su número (`12` o `#12`) o por parte del título: si coincide con varios, no cambia nada y la respuesta da los candidatos.
- Un tema que no existe, una fecha mal escrita o un pendiente que no aparece no cambian nada y responden con un error y el motivo.
- `add_tasks` con un título que ya está pendiente no lo duplica: responde con el que ya estaba, con su número.
- Las respuestas nombran los pendientes con su número y su título («#12 Vender el carro»).

## Instalable y sin conexión

- Se instala como app (nombre «Migra», icono propio: una maleta) desde Chrome en el ordenador y en Android, y desde Safari en el iPhone.
- Abre sin conexión con la última cuenta que entró en ese dispositivo y la última copia del hogar.
- Apuntar, marcar, editar y borrar funcionan sin conexión: los cambios esperan en el dispositivo (aunque se cierre la app) y se envían solos al volver la señal.
- Con la app a la vista se actualiza cada 15 s y al volver a ella: así aparece lo que apuntó tu pareja o Claude.
- Si dos personas cambian el mismo pendiente, gana el último cambio de cada campo: se envía solo lo que cambió, no la ficha entera.
- El icono de la app instalada (donde el sistema lo permite) cuenta los pendientes atrasados y los de hoy.

## Privacidad y datos

- Contraseñas con bcrypt. Sesiones de 30 días que se alargan mientras se usan. Las sesiones, los tokens personales y los de OAuth se guardan solo como hash.
- Sin correos de ningún tipo.
- Datos en un Postgres del propio servidor (Coolify), con copia diaria automática (se guardan 14).
- La web no se indexa, no tiene analítica y no hace peticiones a terceros (las fuentes son propias).
- Cada hogar ve solo lo suyo: lo de otro hogar responde como si no existiera.
- «Salir» cierra la sesión y borra del dispositivo la copia del hogar y lo que estuviera por enviar.

## Fuera de alcance en la v1 (ideas para después)

- Subtareas y tareas que se repiten.
- Recordatorios o avisos.
- Responsable como campo propio (por ahora, etiquetas).
- Temas editables.
- Varios hogares por cuenta, «salir del hogar» y «quitar a alguien» en la app.
- Adjuntar fotos o documentos.
- Presupuesto y gastos.
- Compartir a migra desde otras apps; exportar.
- Correos de cualquier tipo.
- Clasificación con IA dentro de la app (de eso se encarga Claude por MCP).
