# Ronda 2 — Inicio web, invitados y limpieza pendiente

Cambio del 14/12/2026: la página pasa a ser la entrada al juego. El menú principal del motor (mainui) ya no se ve.

## Qué hace ahora la página (`web/`)

- **Inicio:** campo de nombre y **Jugar**. Se descargan los recursos, se abre el canal con el proxy y el motor arranca directo al servidor. El inicio queda tapando el motor hasta que el motor avisa que entró a la partida (evento `active`): nunca se ve el menú del motor.
- **Cuenta opcional (arriba a la derecha):** "Invitado · Iniciar sesión" o el nombre de Discord con "Cerrar sesión". Con sesión, el nombre de Discord se propone como nombre en el juego. El último nombre usado queda en `localStorage`.
- **Barra (arriba a la izquierda):**
  - Pantalla completa **estricta**: `requestFullscreen` + `navigator.keyboard.lock(['Escape'])`. Escape va al juego; para salir hay que **mantener Escape** (lo resuelve el navegador). Sin Keyboard Lock (Firefox, Safari) Escape sale enseguida, como siempre.
  - Silencio: pone `volume`, `MP3Volume` y `voice_scale` en 0 sin tocar los valores guardados en Opciones (al quitarlo vuelven). Se recuerda entre visitas. Las voces de los jugadores también se silencian.
  - Menú: en partida abre el menú del juego; en el inicio, las opciones.
- **Menú en partida:** Escape (o el botón de menú) abre "Volver al juego / Opciones / Pantalla completa / Salir al inicio". El motor ya no abre mainui con Escape en partida: avisa a la página (evento `menu`). Los menús del juego (compra, equipos, chat) siguen siendo del motor. Mientras hay una ventana de la página abierta, las teclas no llegan al juego.
- **Opciones** (`settings.ts` + `options.ts`): Mouse, Video, Sonido, Voz, Mira, Armas y HUD, Teclas. Se guardan en `localStorage` y se aplican como comandos de consola al arrancar (`zplweb.cfg`, escrito en el FS del motor antes de arrancar) y en cada cambio. Teclas: se hace clic y se aprieta la tecla o botón del mouse (Escape cancela); una tecla queda en una sola acción.
- **Salir:** "Salir al inicio", un kick, un ban o una caída del servidor vuelven al **inicio de la página** (recarga; los recursos quedan en caché) con el motivo en español ("Estás baneado de este servidor.", "Te echaron: …").

### Eventos del motor a la página (`zpl_web.c`: `zplWebEvent` → `Module.zplOnEvent`)

| Evento | Dónde | Uso |
|---|---|---|
| `active` | `CL_CheckClientState` (entra a la partida) | ocultar el inicio |
| `disconnected` | `CL_Disconnect` (salvo cambio de mapa) | volver al inicio |
| `error` + texto | `CL_ErrorMsg` (motivo del servidor) | mostrar el motivo |
| `menu` | `UI_SetActiveMenu(true)` en partida | abrir el menú de la página |
| `changelevel` | `CL_Disconnect` llamado desde `CL_Reconnect_f` (cambio de mapa) | tapar el motor con "Cambiando de mapa…" hasta el próximo `active` (máx. 90 s) |

`zplWebSetMenuOverride(0)` devuelve el comportamiento original (mainui con Escape). `zplWebIsInGame()` dice si el jugador está jugando sin consola, chat ni menús del motor: la página lo usa para decidir si perder el puntero fue un Escape.

## Invitados y baneos

| | Invitado | Con Discord |
|---|---|---|
| authid | `GUEST_<n>` (único por conexión, cambia al reconectar) | `DISCORD_<id>` |
| `banid <min> <authid> [kick]` / `amx_ban` | banea **solo la IP real** (`addip`) | banea la **cuenta y la IP real** |
| Límite | `ZPL_MAX_GUESTS_PER_IP` partidas de invitado por IP (4 por defecto; 429 si se pasa) | una pestaña por cuenta |

- `amx_ban` hace `kick` y **después** `banid`: el servidor recuerda la IP de los últimos 128 ids que entraron (`sv_zplweb.c`, `zplWebFindIdAdr`), así el ban por IP funciona aunque el jugador ya no esté.
- A un jugador del proxy con la IP baneada el servidor le responde "You are banned!" (antes ignoraba los paquetes y el jugador esperaba hasta agotar los intentos). Solo a los del proxy: esa dirección es un canal del proxy, no se puede falsificar para reflejar tráfico.
- **Nunca dar admin ni privilegios a un `GUEST_*`**: el número se reutiliza en cada reinicio del servidor y no identifica a nadie.
- **IP compartida:** un ban por IP alcanza a todos los que salen por esa IP (CGNAT de celulares, wifi públicas, cibers). Banear con Discord a los jugadores habituales y usar tiempos cortos para invitados.
- Los ids de AMXX que guardan datos por authid (dg_accounts) no deben guardar progreso de `GUEST_*`: se pierde al reconectar.

## Limpieza (14/12)

Hecho:

| Qué | Cómo quedó |
|---|---|
| Id por navegador (`identification.c` web, `getBrowserId` / `XASH3D_WEB_ID`) | Quitado. El motor vuelve al comportamiento de upstream; el authid lo pone el servidor (`GUEST_`/`DISCORD_`) |
| Campo `required` de `/auth/me` | Quitado (proxy y página) |
| `?offline`, `?args`, `?noconnect` | Quitados |
| `-console`, log de la página (F1) y `zpl` en DevTools | Solo con `?dev`. `?dev=2` agrega el log de desarrollo del motor (`-dev 1`, más lento). Los errores van siempre a la consola del navegador |
| Plugin y HUD de prueba `ZPLTest` | Quitados (`plugins/zpl_test.sma`, `plugins.ini` y el parche de `cl_dll`) |

Se mantiene, a propósito:

| Qué | Por qué |
|---|---|
| mainui (`menu_emscripten_wasm32.so`) | Además del menú principal (que ya no se ve) dibuja menús del juego, MOTD y cuadros de mensaje. Solo se dejó de usar su menú principal |
| `content/cstrike/resource/mainui_spanish.txt` | Hasta saber exactamente qué textos usan los menús del juego, recortarlo puede dejar textos en inglés. Revisar cuando se reemplacen los menús del juego |
| Login de desarrollo (`ZPL_AUTH_DEV`) | Permite probar baneos de cuenta sin Discord. El proxy se niega a arrancar con él fuera de localhost |
| `?lang=english` | Sirve para comparar textos con el original |
| Cuadros de mensaje de mainui al desconectar | Inofensivos: la página recarga enseguida |

## Problemas vistos

- **`RuntimeError: remainder by zero` (WASM):** apareció de nuevo al salir del servidor, justo cuando el motor vuelve a su menú. Todo apunta a mainui (las dos veces se abría el menú principal). Con la página nueva no afecta: el motor se descarta y la página recarga. Si se quita el uso del menú principal desaparece la causa.
- **`listip` mostraba mal el tiempo** (imprimía el instante absoluto de vencimiento en segundos como si fueran minutos): corregido, ahora muestra los minutos que faltan.
- **`CL_ErrorMsg` con el paquete `disconnect`** usaba un mensaje sin inicializar (basura en el cuadro de mensaje y en el evento): corregido.
