# Sesión 3 · Ronda 1 — Análisis de UI/UX y plan por rondas

Hecho el 14/12/2026 sobre la rama `ronda-2` (motor `xash3d-fwgs f31b8c3b` + parches, `cs16-client 78601ea`). Esta ronda es **solo de análisis**: qué se puede hacer, dónde se engancha cada cosa y en qué orden. No se tocó código.

Pedido original: `prmopts/s3_r1.md` (menú de ESC, menús VGUI, espectador, compras, scoreboard, MOTD, radar y HUD).

---

## 0. Conclusión corta

**Todo el pedido es viable** y casi todo sale de la misma pieza: una **capa de UI en HTML encima del canvas**, alimentada por el cliente del juego (`client.wasm`) y que responde mandando comandos al motor.

- **Del juego a la página:** ya existe el canal de eventos `Module.zplOnEvent(nombre, texto)` (`zpl_web.c`). El motor se enlaza con `MAIN_MODULE=1`, así que `client.wasm` puede llamar a `zplWebEvent()` directamente, sin tocar el motor.
- **De la página al juego:** ya existe `zplExecuteCommand` (manda `jointeam 1`, `joinclass 3`, `ak47`, `menuselect 2`…).
- **Del servidor a la página:** los mensajes de usuario (`MOTD`, `VGUIMenu`, `ScoreInfo`, `TeamScore`, `SpecHealth2`, `Health`, `Money`…) ya llegan al cliente. Basta con reenviarlos a la página en vez de dibujarlos.

Lo que se reemplaza se **apaga en el cliente** (solo en el build web, con `#ifdef __EMSCRIPTEN__`), así el resto del CS sigue igual y los mods no cambian nada del lado del servidor.

---

## 1. Cómo funciona hoy cada pieza

| Pieza | Quién la dibuja hoy | Archivo | Mensaje / comando que la dispara |
|---|---|---|---|
| Menú de ESC | **La página** (ya reemplazado) | `web/index.html` `#game-menu`, `main.ts openGameMenu()` | evento `menu` del motor |
| Selección de equipo / clase | `mainui` (menú nativo "VGUI" de cs16-client) | `cl_dll/menu.cpp` `ShowVGUIMenu()` → `g_pMenu->ShowVGUIMenu()` | mensaje `VGUIMenu` (tipos `MENU_TEAM`, `MENU_CLASS_T`, `MENU_CLASS_CT`) |
| Menú de compra | `mainui` | mismo camino | `VGUIMenu` (`MENU_BUY`, `MENU_BUY_PISTOL`…`MENU_BUY_ITEM`) y `BuyClose` |
| Menús de texto (AMXX, radio) | HUD del cliente | `cl_dll/menu.cpp` `MsgFunc_ShowMenu` | `ShowMenu` |
| Espectador | HUD del cliente: barras y cajas "Options" / "Spectate Options" | `cl_dll/hud/spectator_gui.cpp`, `hud_spectator.cpp` | `IN_DUCK` (CTRL) abre el menú; `SpecHealth`/`SpecHealth2` |
| Scoreboard | HUD del cliente | `cl_dll/hud/scoreboard.cpp` | `+showscores`; `ScoreInfo`, `TeamInfo`, `TeamScore`, `ServerName` |
| MOTD | HUD del cliente (texto plano; con URL muestra el texto, issue cs16-client #201; con HTML no muestra nada) | `cl_dll/hud/MOTD.cpp` | `MOTD` (en trozos de 60 bytes) |
| Radar | HUD del cliente | `cl_dll/hud/radar.cpp` | `Radar`, `drawradar`/`hideradar`, `cl_radartype` |
| Vida, chaleco, dinero, balas | HUD del cliente (sprites) | `health.cpp`, `battery.cpp`, `hud/money.cpp`, `ammo.cpp` | `Health`, `Battery`, `Money`, `CurWeapon`, `AmmoX` |
| HUD de texto de mods | HUD del cliente | `message.cpp` (hudmessage), `hud_spectator.cpp` (DHUD) | `TE_TEXTMESSAGE`, `svc_director` |

Hallazgos importantes:
- **El "VGUI" de cs16-client no es VGUI**: es `mainui_cpp` dibujando menús nativos (`cl_dll/menu.cpp`: *"lol, no real VGUI here"*). Ya nos dio dos crasheos (`h % charH` y `gpGlobals` pisado, ver parche de mainui). **Sacarlo de los menús de partida es también una mejora de estabilidad.**
- **El espacio para cambiar el modo de espectador ya lo maneja el servidor** (ReGameDLL procesa `IN_JUMP` del observador). Lo que hay que quitar es CTRL: en `hud_spectator.cpp`, `IN_DUCK` llama a `UserCmd_ToggleSpectatorMenu()`.
- **El ESC ya es de la página**: solo falta el bloque de invitado (§3.1).

---

## 2. La pieza común: capa de UI web

### 2.1 Del cliente a la página

Una sola función nueva en el cliente que reenvía a la página, con un JSON chico:

```cpp
// cl_dll/zpl_web_ui.cpp (solo __EMSCRIPTEN__)
extern "C" void zplWebEvent( const char *szName, const char *szText ); // está en el motor
void zplUiSend( const char *szType, const char *szJson ); // -> zplWebEvent( "ui", "<tipo>\t<json>" )
```

| Evento `ui` | Cuándo | Contenido |
|---|---|---|
| `menu.team` / `menu.class` / `menu.buy` | llega `VGUIMenu` | tipo de menú, si puede cancelar, si puede ir a espectador, equipo, dinero |
| `menu.close` | `BuyClose`, se cierra un menú | — |
| `players` | cambia `ScoreInfo`/`TeamInfo`/vida/muerto (con tope de 4 por segundo) | lista de jugadores: id, nombre, equipo, frags, muertes, ping, muerto, bomba/kit, VIP |
| `teams` | `TeamScore` | puntaje por equipo |
| `round` | `RoundTime`, `ResetHUD`, cada segundo de reloj | tiempo restante, mapa |
| `spec` | cambia el objetivo o el modo del observador, `SpecHealth2` | id del observado, modo, vida |
| `hud` | `Health`, `Battery`, `Money`, `CurWeapon`, `AmmoX` (solo cuando cambian) | vida, chaleco/casco, dinero, balas en cargador/reserva |
| `death` | `DeathMsg` | asesino, víctima, arma, headshot |
| `wlist` | se abre/cierra la lista de armas o cambia el arma marcada; recogidas | slot abierto, armas del slot con balas, arma marcada |
| `motd` | `MOTD` completo | título y texto/HTML/URL |
| `scores.show` / `scores.hide` | `+showscores` / `-showscores` | — |

Notas:
- **Solo cuando algo cambia**, nunca por frame. Un JSON de 32 jugadores son ~3 KB; a 4 por segundo es nada.
- La página guarda el estado y dibuja con DOM. Cambiar un `textContent` sin reacomodar el layout cuesta microsegundos.

### 2.2 De la página al juego

Ya existe `zplExecuteCommand`. Comandos que usará la UI:

| Acción | Comando |
|---|---|
| Elegir equipo | `jointeam 1` (T), `2` (CT), `5` (automático), `6` (espectador) |
| Elegir personaje | `joinclass 1`…`5` |
| Comprar | el alias del arma (`ak47`, `deagle`, `vesthelm`, `primammo`, `secammo`…) |
| Opción de menú de texto (AMXX) | `menuselect N` |
| Cerrar menú | `menuselect 0` / cerrar del lado de la página |

### 2.3 Teclado y mouse con un menú abierto

- Al abrir un modal de partida: se suelta el puntero (pointer lock) para usar el mouse, y las teclas `1`…`9`/`0` las atiende la página.
- Al elegir con tecla o clic: el navegador cuenta ambos como gesto del usuario, así que se puede **volver a capturar el puntero en el acto**. Escape solo cierra el modal (como CS 1.6).
- La pantalla completa ya se pide sobre `document.documentElement`, así que **los modales y el HUD HTML se ven en pantalla completa** sin cambios.

### 2.4 Lo que se apaga en el cliente

Con `#ifdef __EMSCRIPTEN__` en cs16-client (va al parche `patches/client/0001-zpl-web.patch`), y detrás de una variable `zpl_webui 1` para poder volver al dibujo original mientras se prueba:

| Qué | Dónde |
|---|---|
| Menús de equipo, clase y compra | `CHudMenu::ShowVGUIMenu()`: manda `menu.*` a la página y no llama a `g_pMenu` |
| Menú de espectador (CTRL) y sus barras | `hud_spectator.cpp` (`IN_DUCK`) y `CHudSpectatorGui::Draw()` |
| Scoreboard | `CHudScoreboard::Draw()` y `+showscores` |
| MOTD | `CHudMOTD::MsgFunc_MOTD()` reenvía y no dibuja |
| Radar | `CHudRadar::Draw()` no dibuja |
| Vida, chaleco, dinero, balas (opcional) | `Draw()` de cada uno, solo si la página toma el HUD |
| Avisos de muerte | `CHudDeathNotice::Draw()`; `MsgFunc_DeathMsg` reenvía |
| Lista de armas e historial de recogidas | `CHudAmmo::DrawWList()`, `HistoryResource::DrawAmmoHistory()` |

---

## 3. Punto por punto

### 3.1 Menú de ESC: bloque "Jugás como invitado"

- **Viable ya**, solo en la página. `getAuthState()` (`auth.ts`) dice si hay sesión (`logged`).
- Bloque entre los botones y "Salir": ícono, título, una línea de texto y **un botón "Iniciar sesión con Discord"** (hoy no hay "Crear cuenta": Discord es el único proveedor; el botón de crear cuenta se agrega cuando exista la cuenta propia de la web).
- **Ojo:** iniciar sesión hoy redirige (`location.assign('/auth/discord/login')`) y corta la partida. Opciones:
  1. avisar "Vas a salir de la partida para iniciar sesión" y volver a conectar al regresar (simple);
  2. abrir el login de Discord en una **ventana emergente** y, al volver, reconectar con la nueva sesión sin recargar la página (mejor; el proxy ya tiene la cookie de sesión). El authid cambia de `GUEST_<n>` a `DISCORD_<id>`, así que **igual hay que reconectar**.
- Recomiendo la opción 2.

### 3.2 Selección de equipo y personaje

- Se intercepta `VGUIMenu` con `MENU_TEAM` / `MENU_CLASS_T` / `MENU_CLASS_CT` (§2.4).
- Modal simple, sin imágenes: título del servidor, "Elegí tu equipo", dos botones grandes **Terroristas / Antiterroristas** con cantidad de jugadores y rondas ganadas (salen de `players`/`teams`), y abajo **5 Automático · 6 Espectador · 0 Cancelar**.
- Personaje: cinco botones con los nombres (Phoenix Connexion, Elite Crew, Arctic Avengers, Guerrilla Warfare / SEAL, GSG-9, SAS, GIGN) y **5 Automático**.
- "Espectador" y "Cancelar" se muestran según los permisos que ya calcula `ShowVGUIMenu` (`m_bAllowSpec`, `haveCancel`).
- Para mods: los textos (nombres de equipo y personajes) salen de una tabla en la página, reemplazable por mod.

### 3.3 Menú de compra

- Se intercepta `VGUIMenu` con `MENU_BUY*` y `BuyClose`.
- Modal con el dinero arriba y **6 categorías** (Pistolas, Escopetas, Subfusiles, Rifles, Ametralladoras, Equipo) + **Munición principal / secundaria / Cerrar**. Dentro de cada categoría, lista de texto: `nombre ........ $precio`, armas del otro equipo ocultas, las que no alcanzan en gris.
- **Precios:** tabla en la página con los de ReGameDLL por defecto. Si un mod cambia precios, cambia la tabla (o el servidor la manda; ver §2.1, a futuro).
- **No hay que tocar el servidor:** `ak47`, `m4a1`, etc. son comandos que ReGameDLL ya acepta, y la zona/tiempo de compra los sigue validando el servidor.

### 3.4 Espectador

- Apagar el dibujo de `CHudSpectatorGui` (cajas "Options" / "Spectate Options" y barras) y la apertura con CTRL.
- **Abajo al centro:** "OBSERVANDO" + nombre del observado en el color de su equipo, debajo una barra de vida con el porcentaje. Datos: `g_iUser2` (objetivo) y `SpecHealth2` / `players`.
- **Arriba al centro:** CT puntaje · mapa + tiempo de ronda · puntaje T. Se muestra **siempre** (no solo de espectador), y queda como widget por defecto que un mod puede reemplazar por otros textos (§3.8).
- **Espacio:** ya cambia el modo del lado del servidor. Clic izquierdo/derecho siguen cambiando de jugador. No hay nada que agregar, solo verificarlo después de sacar CTRL.

### 3.5 Scoreboard

- `+showscores` (TAB) manda `scores.show`/`scores.hide`; la página dibuja.
- Header con el nombre del servidor (`ServerName`, ya llega al cliente), dos tablas lado a lado (Jugador · estado · Dinero · K · M · Ping) y abajo la lista de espectadores.
- **Columnas configurables por mod:** nombres de equipo, mostrar u ocultar Dinero/Vida, y columnas extra (ej. Nivel en ZPL). Las extra necesitan datos del servidor: ver §3.6 (mismo canal).
- El dinero de los rivales: CS 1.6 no lo manda (solo el del propio equipo con `scoreboard_showmoney`). Se muestra lo que el cliente tenga.
- Resuelve de paso el issue cs16-client #341 (espectadores invisibles en la tabla), porque la lista la arma la página.

### 3.6 MOTD → modales

Es el punto con más diseño. Propuesta en dos capas:

**Capa 1 — compatibilidad (`show_motd` de AMXX sigue funcionando):**
- El cliente junta el `MOTD` completo y lo manda a la página.
- Si es texto plano: modal con el texto. Si es HTML: modal con el HTML en un `<iframe sandbox="allow-scripts" srcdoc=…>` (con JS, **sin** acceso a la página, cookies ni sesión). Si es una URL: se abre solo si el dominio está en una lista permitida.
- Hoy el cliente **descarta** todo MOTD que tenga `<!DOCTYPE HTML>` (`MOTD.cpp`): con esto pasaría a verse.
- Límite: el MOTD viaja en trozos de 60 bytes y del lado de AMXX `show_motd` lo corta en ~1,5 KB (el cliente no corta). Alcanza para textos, no para páginas ricas.

**Capa 2 — modales propios (lo que reemplaza al MOTD de verdad):**
- Las ventanas son **plantillas de la web** (`web/src/modals/<nombre>.ts` o `.html`) con un formato común: header con título, cuerpo, pie con botones, tamaño `sm/md/lg`, cerrar con Escape o `0`.
- El servidor no manda HTML: manda **"abrí la plantilla X con estos datos"** (JSON corto). Así no hay límite de tamaño, el contenido no se puede inyectar y el diseño es uniforme.
- Datos:
  - **del servidor** (estado del jugador en el mod): en el mismo mensaje, o en varios si no entra;
  - **de la base de datos** (rankings, cuenta, estadísticas): la plantilla los pide al proxy (`/api/...`) con la sesión del jugador. El proxy ya maneja la sesión de Discord.
- Interacción: botones de la plantilla pueden mandar comandos al servidor (`say /algo`, o un comando del mod), con una lista de comandos permitidos por plantilla.
- **Cómo lo manda el servidor:** un mensaje de usuario nuevo `ZplUi` registrado desde AMXX (`engfunc(EngFunc_RegUserMsg, "ZplUi", -1)` en `plugin_precache`) + un include `zpl_web_ui.inc` con `zplUiOpenModal(id, "ranking", "{...}")`. Los mensajes de usuario tienen tope de 192 bytes: el include parte el JSON en trozos y el cliente los junta. Hay que probar el registro desde AMXX con ReGameDLL/xashds (alternativa: registrarlo en un módulo).

**"Remover todo lo de MOTD":** `cl_hide_motd` y el dibujo del MOTD del HUD quedan apagados; el MOTD de bienvenida del servidor (`motdfile`) se muestra como modal de capa 1 o se desactiva con `motdfile ""` en el servidor.

### 3.7 Radar

- **Trivial:** `CHudRadar::Draw()` no dibuja en el build web (y `hideradar` al entrar, por las dudas). No hace falta tocar el servidor.
- Queda el código: si algún mod lo quiere, se reactiva con una variable.

### 3.8 HUD

**Vida, chaleco, dinero y balas:** dos caminos.

| | HTML encima del canvas | Dibujado en el motor (`FillRGBA` + texto) |
|---|---|---|
| Estilo pedido (fondo opacado, borde del color del HUD, redondeado) | Directo con CSS | Sin bordes redondeados ni fuentes propias; hay que dibujar a mano |
| Personalizar colores y tamaño | Variables CSS desde Opciones | Variables del juego, más código |
| Costo | Actualizaciones solo cuando cambia algo | Cero extra |
| Atraso | ≤ 1 frame (imperceptible para vida/dinero) | Ninguno |
| Íconos de armas, mira, avisos de muerte, mensajes de radio | Se quedan en el motor | — |

**Recomiendo HTML** para estos cuatro números (y el reloj de ronda).

**Avisos de muerte y lista de armas: también a HTML** (decidido el 14/12):
- **Avisos de muerte:** llegan como evento (`DeathMsg`, `death.cpp`), uno por muerte. La página los apila arriba a la derecha con estilo propio, resalta las kills propias y marca headshot. Respeta `hud_deathnotice_time`.
- **Lista de armas al cambiar de slot** (`ammo.cpp`, `DrawWList`) y el historial de recogidas (`ammohistory.cpp`): la lógica de slots, rueda y `hud_fastswitch` queda en el cliente; el cliente avisa "slot abierto, arma marcada" y la página dibuja la lista con nombre y balas.
- **Íconos de armas:** son sprites del juego. Se arranca con el nombre del arma en texto; si se quieren íconos, `pack_assets.py` puede exportar los sprites a PNG (o un mod pone los suyos).

**Se quedan en el motor:** la mira (dinámica, cambia en cada frame; se personaliza con las variables `xhair_*` existentes, fuera de este plan) y el visor del sniper.

**Más contenido en pantalla sin ShowSyncHud/DHUD:**
- `ShowSyncHudMsg`/`set_hudmessage` tienen 4 canales y se pisan entre plugins; DHUD es caro en red y tampoco tiene posición fija ni estilo.
- Con el canal `ZplUi` (§3.6), un mod declara **widgets persistentes**: `zplUiHudSet(id, "nivel", "{\"text\":\"Nivel 25\",\"pos\":\"top-left\",\"color\":\"#4caf50\"}")` y después solo actualiza el valor. La página los dibuja con la misma estética que el resto del HUD.
- Esto **no reemplaza** a `set_hudmessage`: los plugins viejos siguen funcionando igual.

---

## 4. Plan por rondas

Cada ronda deja algo jugable y probado. El orden pone primero lo que arma la base y lo más visible.

| Ronda | Qué | Toca | Depende de |
|---|---|---|---|
| **A** | Bloque de invitado en ESC + login con ventana emergente y reconexión | `index.html`, `main.ts`, `auth.ts`, `style.css` | — |
| **B** | **Base de la capa UI**: `zplUiSend` en el cliente, evento `ui` en la página, componente modal común, manejo de puntero y teclas 0–9. Radar apagado (sirve de primera prueba del parche del cliente) | parche de cs16-client, `main.ts`, nuevo `web/src/ui/` | — |
| **C** | Selección de equipo y personaje + menú de compra en HTML | `menu.cpp`, `web/src/ui/` | B |
| **D** | Estado de partida (`players`, `teams`, `round`): barra superior de puntaje y tiempo, scoreboard nuevo | `scoreboard.cpp`, `hud_msg.cpp`, `web/src/ui/` | B |
| **E** | Espectador: sin CTRL ni barras, panel inferior con nombre/vida | `hud_spectator.cpp`, `spectator_gui.cpp` | D |
| **F** | HUD HTML de vida/chaleco/dinero/balas, avisos de muerte y lista de armas + opciones de color y tamaño | `health.cpp`, `battery.cpp`, `money.cpp`, `ammo.cpp`, `ammohistory.cpp`, `death.cpp`, `options.ts` | B |
| **G** | MOTD capa 1 (compatibilidad) | `MOTD.cpp`, `web/src/ui/` | B |
| **H** | Canal `ZplUi` del servidor: modales por plantilla, widgets de HUD, include de AMXX, API del proxy para datos de la base | cliente, `plugins/include/`, `proxy/` | B, G |

Herramientas que hacen falta (todas ya están en el proyecto): Docker para recompilar `client.wasm` (`build/build-wasm.sh`), `tools/export_patches.sh` para el parche, el servidor xashds local con YaPB para probar espectador/scoreboard con jugadores, y el navegador integrado para verificar. **No hace falta ninguna dependencia nueva en la web** (DOM + CSS alcanzan; no recomiendo meter un framework para esto).

---

## 5. Riesgos y preguntas abiertas

1. **Menús de texto de AMXX (`ShowMenu`):** el pedido habla de los VGUI. Los menús de texto son el corazón de ZPL (menús de clases, extras…). Se podrían mostrar con el mismo modal (el texto llega con `\r`/`\y`/`\w` y números), pero cambia mucho la experiencia del mod. **Propuesta:** dejarlos como están en esta sesión y decidirlo aparte.
2. **Registrar `ZplUi` desde AMXX** en xashds + ReGameDLL: hay que probarlo en la ronda H; si falla, va en un módulo o en el parche de servidor.
3. **Login sin cortar la partida** (§3.1): la ventana emergente puede bloquearse si no sale de un clic; se abre desde el botón, así que no debería.
4. **Precios de compra** fijos en la página: si un mod los cambia sin actualizar la tabla, el menú muestra precios viejos (el servidor cobra lo correcto igual).
5. **Clientes nativos:** todo lo que se apaga va con `#ifdef __EMSCRIPTEN__` y la variable `zpl_webui`; un CS 1.6 normal conectado al mismo servidor sigue viendo su UI de siempre.

## Pendiente

| Qué | Estado |
|---|---|
| Análisis y plan por rondas | Hecho (este documento) |
| Ronda A | Hecho (14/12), ver abajo |
| Ronda B | Hecho (14/12), ver abajo |
| Ronda C | Hecho (14/12), ver abajo |
| Pantalla completa al tocar "Jugar" | Hecho (14/12), ver abajo |
| Ronda D | Hecho (14/12), ver abajo |
| Ronda E | Hecho (14/12), ver abajo |
| Ronda F | Hecho (14/12), ver abajo |
| Compra al instante con B | Hecho (14/12), ver abajo |
| Ronda G | Hecho (14/12), ver abajo |
| Ronda H | Hecho (14/12), ver abajo |
| Decidir si los menús de texto de AMXX pasan a modal | Pendiente (pregunta 1 de §5) |

## Ronda A — hecha (14/12/2026)

**Qué se hizo:**
- **Menú de ESC:** bloque "Jugás como invitado" con "Iniciar sesión con Discord" (y "Entrar (prueba local)" si el proxy tiene `ZPL_AUTH_DEV=1`). Solo se ve sin sesión. Archivos: `index.html`, `style.css`, `main.ts`.
- **Login en ventana emergente** (`auth.ts`, `proxy/auth.go`):
  - `/auth/discord/login?popup=1` marca el login como emergente (cookie `zpl_oauth_popup`).
  - El callback ya no redirige: responde una página mínima que avisa el resultado por `BroadcastChannel("zpl-auth")` y se cierra sola. Los errores también llegan así, con su texto.
  - Sin `popup=1` todo sigue como antes (redirección a `/`).
  - Si el navegador bloquea la ventana: en partida se avisa en el bloque (no se sale de la partida); en el inicio se va a Discord en la misma pestaña.
- **Reconexión con la cuenta sin recargar** (`main.ts`): el motor habla con un objeto de red intermedio. Al iniciar sesión en partida se abre un canal nuevo (el proxy toma la cuenta de la cookie), se cambia en caliente, el motor hace `reconnect` y el canal del invitado se cierra a 1 s (el proxy libera su lugar). Mientras tanto se ve "Entrando con tu cuenta (nombre)…".

**Probado en el navegador integrado** (proxy reconstruido, con el login de prueba encendido solo durante la prueba):
- Entró como `GUEST_1`; en el menú se vio el bloque; login de prueba → el servidor registró `GUEST_1 disconnected` y **2 s después** `DEV_prueba entered the game`, sin recargar la página.
- Aviso de error por el canal (`Login cancelado.`) y ventana bloqueada: el texto del bloque cambia y la partida sigue.
- Página de resultado del proxy con estado inválido: responde el HTML que avisa y se cierra; sin `popup=1` sigue dando 400.

**No probado:** el login real con Discord en la ventana emergente (necesita la cuenta del usuario). Hay que probarlo a mano una vez.

**Ojo:** al volver a entrar con la cuenta, el servidor lo trata como un jugador nuevo: vuelve a elegir equipo y pierde frags y dinero de esa conexión. Es inevitable con el authid nuevo; si molesta, un plugin puede devolverle el equipo.

## Ronda B — hecha (14/12/2026)

**Cliente (cs16-client, en `patches/client/0001-zpl-web.patch`):**
- `cl_dll/hud/zpl_web_ui.{h,cpp}` (solo `__EMSCRIPTEN__`): `zplUiSend(tipo, json)` manda `Module.zplOnEvent("ui", "<tipo>\t<json>")` con un `EM_JS` propio del cliente (no hace falta exportar nada del motor). `zplUiJsonString()` arma strings JSON sin cortar caracteres UTF-8.
- Variable `zpl_webui` (1 por defecto): con 0 todo lo que la página reemplace vuelve al dibujo original.
- Al iniciar el HUD manda `ready` con `{"version":1}`.
- **Radar apagado** (`CHudRadar::Draw`) mientras `zpl_webui` sea 1.
- **Ojo con `EM_JS` en side modules:** el cargador toma el nombre del último parámetro de lo que hay antes de `)`. Con un espacio (`szJson )`) el parámetro queda sin nombre y da `ReferenceError`. La lista de parámetros va sin espacios en los bordes.

**Página (`web/src/ui/`):**
- `bridge.ts`: `onUi(tipo, handler)` y `dispatchUiEvent()`. `main.ts` despacha el evento `ui` y avisa en el log si la versión del cliente no coincide.
- `modal.ts`: modal común de las ventanas del juego (encabezado, título con distintivo, opciones en tarjetas o lista, fila de acciones, cuerpo libre para MOTD/plantillas; tamaños `sm/md/lg`).
  - Teclas `1`–`9`/`0` (fila y teclado numérico) eligen; `0` sin acción propia cierra; Escape cierra. Con el modal abierto ninguna tecla llega al juego.
  - Al abrir suelta el puntero; al elegir con tecla o clic lo vuelve a pedir (es un gesto del usuario). Si la elección abre otro modal (submenú), el puntero sigue libre.
  - `close(id)` para cuando el servidor cierra el menú (sin recapturar el puntero).
  - Va debajo del menú de ESC y de Opciones (z-index 15).
- Con `?dev`: `zpl.modalTest()` abre un modal de ejemplo con submenú.

**Probado en el navegador integrado (cliente recompilado):**
- Llega `[ui] capa de UI del cliente, versión 1`.
- Vivo en partida: sin radar con `zpl_webui 1`; con `zpl_webui 0` el radar vuelve.
- Modal de prueba: `3` abre el submenú, `4` (deshabilitada) no hace nada, `3` elige y cierra (`modal: deagle` en el log), Escape cierra sin abrir el menú de ESC.

**No probado:** que el puntero se vuelva a capturar al elegir. El navegador integrado rechaza el pointer lock (`WrongDocumentError`, también sin estos cambios). Hay que probarlo a mano en Chrome/Edge: abrir `zpl.modalTest()` con `?dev`, elegir con una tecla y ver que el mouse vuelve a mover la vista sin hacer clic.

## Ronda C — hecha (14/12/2026)

**Cliente (`menu.cpp`, `hud/zpl_web_ui.cpp`, `hud.h`):**
- `CHudMenu::ShowVGUIMenu`: con `zpl_webui 1`, los menús de equipo (`MENU_TEAM`), personaje (`MENU_CLASS_T/CT`) y compra (`MENU_BUY*`) ya no los abre `mainui`: el cliente manda `menu.open` a la página con los mismos permisos que calculaba el menú nativo (cancelar, espectador, VIP en mapas `as_`).
- Datos que viajan: menú, categoría (si el servidor abre una directa), equipo, dinero, Condition Zero, jugadores y rondas ganadas por equipo, nombre del servidor.
- `BuyClose` (el servidor cierra la compra) manda `menu.close`.
- `CHudMoney::GetMoney()`: getter nuevo (el dinero era privado).
- Los menús de radio y los de texto de AMXX (`ShowMenu`) siguen como estaban.

**Página:**
- `web/src/ui/cstrike.ts`: nombres de equipos y personajes, armas por categoría y equipo, precios de ReGameDLL. **Es el archivo que reemplaza un mod.**
- `web/src/ui/menus.ts`:
  - **Equipo:** Terroristas / Antiterroristas con jugadores y rondas, VIP si corresponde, y abajo 5 Automático · 6 Espectador · 0 Cancelar según permisos. Sin "Cancelar" (primer ingreso) Escape no la cierra.
  - **Personaje:** los cuatro (cinco en CZ) + Automático, con el equipo como distintivo.
  - **Compra:** Pistolas, Escopetas, Subfusiles, Rifles, Ametralladoras, Equipo (teclas 1–5 y 8, como en CS) + 6/7 munición y 0 Cerrar. Dentro de cada categoría, lista con precio; solo las armas del equipo propio; las que no alcanzan, deshabilitadas. 0 vuelve a las categorías.
  - Comandos: `jointeam N`, `joinclass N`, alias del arma (`p228`, `vesthelm`...), `primammo`/`secammo`.
- `modal.ts`: `dismissable` (no se cierra con Escape/0) y `awaitsMenu` (después de elegir equipo no se recaptura el puntero porque llega el menú de personaje).

**Probado en el navegador integrado con bots:**
- Primer ingreso: menú de equipo con nombre del servidor ("ZPL WEB - DEV"), 4/5 jugadores y rondas; sin Cancelar y Escape no lo cierra. `2` → menú de personaje de Antiterroristas; `5` → automático.
- Compra con $800: Pistolas (CT: sin Dual Elites, con Five-SeveN) → P228: el arma en mano y la plata en $200.
- Con $200, en Equipo solo quedan habilitadas la granada cegadora y el kit.
- Con el menú abierto al terminar el tiempo de compra, el servidor mandó `BuyClose` y la página lo cerró (`menu.close` registrado 30 s después del `menu.open`).
- `chooseteam` en partida: aparece Cancelar y Escape cierra. Con `zpl_webui 0` vuelve el menú nativo.

**Pendiente:** recaptura del puntero al elegir (como en la ronda B, no se puede probar en el navegador integrado). Autobuy/rebuy (teclas A/R del menú nativo) no están: el modal solo usa números; si se quieren, se agregan como acciones.

### Arreglo: el puntero se capturaba al hacer clic fuera de un menú (14/12/2026)

- **Qué pasaba:** con un menú abierto, un clic en cualquier parte de la pantalla escondía el puntero y la cámara se movía.
- **Por qué:** el motor sigue "en juego" mientras la página muestra el menú, así que SDL (Emscripten) deja pedido el pointer lock y lo ejecuta en el próximo clic o tecla en cualquier parte de la página.
- **Cómo quedó (`main.ts`):** el `requestPointerLock` del canvas ignora los pedidos mientras haya una ventana de la página abierta (menús del juego, menú de ESC, Opciones). Con el menú abierto el puntero queda libre y la cámara quieta; al salir del menú (elegir, cerrar, "Volver al juego") la página vuelve a pedir el puntero.
- **Probado** contando los pedidos que llegan al navegador:
  - menú de equipo abierto + dos clics en el fondo: SDL pidió 1 vez, llegaron 0;
  - equipo → personaje: ningún pedido entre medio; al elegir personaje llegó 1;
  - menú de ESC: un clic afuera no captura; "Volver al juego" sí.
- Que la cámara efectivamente no gire hay que verlo a mano en Chrome/Edge (el navegador integrado no permite el pointer lock).

### Pantalla completa al tocar "Jugar" (14/12/2026)

- `main.ts`: el envío del formulario de inicio pide la pantalla completa (con el teclado bloqueado para Escape, igual que el botón de la barra) antes de descargar y conectar. Tiene que ser dentro del clic: el navegador solo la permite con un gesto del usuario. Si la rechaza, se juega en ventana y queda en el log.
- **Probado:** el pedido sale dentro del clic con el gesto activo (`navigator.userActivation.isActive` = true). El navegador integrado no entra en pantalla completa con ningún botón (tampoco con el que ya existía): hay que verlo en Chrome/Edge/Firefox.

## Ronda D — hecha (14/12/2026)

**Cliente (`hud/zpl_web_ui.cpp`, `hud_redraw.cpp`, `hud/scoreboard.cpp`, `hud/timer.cpp`, `hud.h`):**
- `zplUiThink()` en cada frame (`CHud::Redraw`): cada 250 ms arma dos JSON y los manda **solo si cambiaron**:
  - `players`: id, nombre, equipo, frags, muertes, ping, muerto, bomba, kit, VIP, dinero (`-1` si el servidor no lo manda) y vida, más el id propio (`local`);
  - `round`: segundos que quedan (`-1` sin reloj: antes del primer `RoundTime` o con la bomba plantada), puntaje T/CT, mapa, nombre del servidor e intermedio.
- `state`: avisa cuando `zpl_webui` cambia; al volver a 1 se manda todo de nuevo.
- Scoreboard: `CHudScoreboard::Draw` no dibuja; manda `scores` `{show}` cuando cambia `ShouldDrawScoreboard()` (Tab, intermedio, `cl_show_scoreboard_on_death`), así que las reglas son las de siempre.
- Reloj de ronda de abajo (`CHudTimer::Draw`) apagado: lo reemplaza la barra superior. `CHudTimer::GetSecondsLeft()` nuevo.

**Página (`web/src/ui/`):**
- `state.ts`: guarda jugadores y ronda y avisa a quien se suscriba.
- `topbar.ts`: arriba al centro **CT puntaje · mapa y tiempo · puntaje T**; el tiempo se pone rojo en los últimos 10 s y muestra "—" sin reloj. Solo en partida.
- `scoreboard.ts`: encabezado con servidor y mapa, una tabla por equipo (CT a la izquierda) con Jugador, estado, Dinero, K, M y Ping, ordenada por frags; la fila propia resaltada, los muertos atenuados; espectadores abajo.
  - **Bomba y kit solo se ven en los compañeros de equipo** (o siendo espectador). ReGameDLL manda la marca de bomba a todos y el scoreboard nativo la mostraba: un CT veía quién llevaba la bomba.
- `cstrike.ts`: orden y siglas de equipos y columnas (`SCOREBOARD.showMoney`, `showHealth`) para cada mod.

**Probado en el navegador integrado con bots:**
- Barra superior: `CT 2 · de_dust2 4:42 · 6 T`, sin el reloj de abajo.
- Tab (`+showscores`): 5 CT y 5 T, plata solo del equipo propio, Muerto/Kit, fila propia resaltada; `-showscores` lo oculta.
- Siendo CT, el terrorista con la bomba no muestra "Bomba" (el nativo sí).
- `zpl_webui 0`: vuelven el scoreboard y el reloj nativos y la página oculta los suyos; con `1` vuelven los de la página.

**No probado:** el "—" con la bomba plantada y el scoreboard en el intermedio de fin de mapa y al morir (`cl_show_scoreboard_on_death`); usan la misma lógica del cliente, pero no se dieron en la prueba.

**Detalle conocido:** si el personaje se elige por consola o con un bind (sin el menú), el menú de la página queda abierto hasta tocar una tecla: el servidor no avisa que se eligió.

## Ronda E — hecha (14/12/2026)

**Cliente** (todo bajo `zpl_webui 1`; con 0 vuelve lo original):
- `hud/spectator_gui.cpp`: no dibuja nada (ni las barras negras de arriba y abajo, ni el estado, ni el menú, ni el nombre).
- `hud_spectator.cpp`: CTRL no abre el menú de espectador y no se muestra el cartel del modo cuando cambia localmente.
- `message.cpp`: se descarta el aviso del servidor `#Spec_Duck` ("Press DUCK for Spectator Menu").
- `text_message.cpp`: se descarta el `#Spec_ModeN` que manda el servidor ("Chase Overview", etc.) porque el modo se ve en el panel.
- `zpl_web_ui.cpp`: evento `spec` con modo, id, nombre, equipo y vida del observado (la vida llega con `SpecHealth2`). Se manda solo si cambia. En cámara libre y mapa libre va sin jugador.
- ESPACIO ya cambiaba el modo: lo maneja el servidor (ReGameDLL). Clic y clic derecho cambian de jugador.

**Página:**
- `ui/spectator.ts`: panel abajo al centro con el nombre en el color del equipo, la barra de vida con %, roja con 25 o menos, y el modo con la ayuda "Espacio cambia el modo · Clic cambia de jugador". Arriba quedan el puntaje y el tiempo de la barra superior (ronda D).
- `cstrike.ts`: nombres de los modos (`SPEC_MODES`).

**Probado en el navegador integrado con bots:**
- Entré como espectador con la tecla 6 del menú: panel con "Sh0oTeR 100% · Persecución libre", en rojo de T. Sin barras negras ni menú de CTRL.
- ESPACIO recorrió Primera persona → Cámara libre → Mapa libre → Mapa con persecución, sin carteles en el centro.
- La vida del observado bajó con el daño (100 → 86 → 75) y el clic alternó entre jugadores vivos (Sh0oTeR ↔ Joe).
- `zpl_webui 0`: vuelven las barras y el texto nativos y el panel se oculta; con 1 vuelve el panel.

**Sin cambios:** el mapa de los modos 5 y 6 se ve como una grilla verde porque de_dust2 no trae imagen de overview. Es así desde antes.

## Ronda F — hecha (14/12/2026)

**Cliente** (con `zpl_webui 1`; con 0 vuelve todo lo nativo):
- Ya no dibujan: el número de vida (`health.cpp`; el indicador de daño direccional y el dolor quedan), el chaleco (`battery.cpp`), el dinero (`hud/money.cpp`), las balas, la lista de armas y el historial de recogidas (`ammo.cpp`) y los avisos de muerte (`death.cpp`). **La mira y el visor siguen en el motor.**
- Getters nuevos en `hud.h`: `CHudAmmo::GetWeapon`, `CHudBattery::GetArmor/HasHelmet`, `CHudMoney::IsBlinking`.
- `zpl_web_ui.cpp`, eventos nuevos:
  - `hud`, que se revisa **en cada frame** para que las balas bajen al instante y se manda solo si cambió: si se ve (traje, `HIDEHUD_*`, no espectador, no intermedio), qué partes oculta el servidor (vida, dinero, armas), vida, chaleco, casco, dinero, el aviso de "no alcanza", el arma, el cargador, la reserva y la munición secundaria.
  - `wlist`, también en cada frame si cambia: lista abierta o cerrada, slot activo, arma marcada y las armas de cada slot con sus balas y si están vacías. La lógica de selección (rueda, `hud_fastswitch`, clic para confirmar) sigue en `ammo.cpp`.
  - `death`, desde `DeathMsg`: asesino, víctima, nombres, equipos, arma, headshot, jugador propio, observado y `hud_deathnotice_time`.
  - `pickup`, desde el historial: munición (tipo y cantidad), arma o ítem.

**Página (`ui/hud.ts`):**
- Abajo a la izquierda, **Vida** y **Chaleco** (con "Casco"); abajo a la derecha, **dinero** (con +/− al cambiar y parpadeo si no alcanza) y **arma con cargador / reserva** (granadas: cantidad). Recuadros con fondo opacado y borde del color del HUD.
- Avisos de muerte arriba a la derecha: asesino y víctima con el color de su equipo, el arma con su nombre, "HS". El borde es del color del HUD si mataste vos (o el observado) y rojo si te mataron. Duran lo que diga la opción "Segundos que se ven las muertes".
- Lista de armas arriba a la izquierda: los 5 slots, y el activo abierto con sus armas y balas; la marcada en el color del HUD y la vacía en rojo.
- Recogidas abajo a la derecha, 5 s cada una ("+24 .45 ACP", "USP", "Cuchillo").
- **Opciones → Armas y HUD:** nuevas "Color del HUD" (6 colores), "Tamaño del HUD" (0.7–1.6) y "Fondo del HUD (opacidad)". Son de la página, no del motor; `settings.ts` ahora avisa cuando se guardan (`onSettingsChange`).
- `cstrike.ts`: nombres de armas, munición, ítems y slots (los que falten se muestran tal cual llegan).
- **Arreglo de la ronda D:** el scoreboard de la página ahora respeta "Dinero/Vida en la tabla de puntos" de Opciones (si el mod las habilita en `SCOREBOARD`).

**Probado en el navegador integrado con bots:**
- Muerto o mirando, el HUD está oculto. Al revivir: "Vida 100 · Chaleco 0 · $3.300 (+$2.500) · USP 12 / 24", sin el HUD nativo y con la mira del motor.
- Con `hud_fastswitch 0` y `slot2`, la lista mostró los 5 slots y el 2 abierto con "USP 12 / 24" marcada; al confirmar se cerró.
- Al disparar, el cargador bajó en el momento (11 → 10 → 9). Al comprar `vesthelm`: "Chaleco 100 · Casco" y "−$1.000".
- Avisos de muerte: "RaGe M4A1 HS Counter123" con colores de equipo; la kill del observado con borde del color del HUD.
- Recogidas: "Cuchillo", "USP", "+24 .45 ACP".
- Opciones: Celeste y tamaño 1.3 cambiaron el HUD en vivo (después las devolví a las de fábrica).
- `zpl_webui 0`: vuelven el HUD, los avisos y la lista nativos y la página oculta los suyos; con 1, al revés.

**No probado:** la vida en rojo con 25 o menos, el parpadeo del dinero sin plata, el aviso propio en rojo al morir, granadas y C4 en el recuadro de balas, ni ítems en el historial (chaleco, kit, visión nocturna).

### Compra al instante con B (14/12/2026)

Pedido: menos demora entre comprar y volver a abrir el menú.
- **Medición:** no había ninguna espera programada (ni en la página, ni en el cliente, ni en ReGameDLL). La demora era la ida y vuelta al servidor: B → comando `buy` → `VGUIMenu` → página, 77–123 ms en local, más con un servidor lejos.
- **Cambio:** la página abre la compra **al tocar la tecla de compra** (la de Opciones → Teclas), sin esperar al servidor, si el carrito está encendido. El carrito es la señal `SIGNAL_BUY` del servidor, la misma que decide si `buy` abre el menú.
  - Cliente: `CHudStatusIcons::HasIcon()` y `buyzone` en el evento `hud`.
  - Página: `menus.ts` (`openBuyNow`), con dinero y equipo del estado local. La tecla sigue hasta el motor, así que el servidor recibe `buy` igual (plugins que lo escuchan, `m_iMenu`). Su respuesta (~100 ms después) se ignora si la compra ya está abierta, para no volver al menú principal si ya entraste a una categoría.
  - `cstrike.ts`: `BUY_MENU_INSTANT`. Un mod con su propia tienda en `buy` lo pone en false.
- **Probado:** el menú abrió en el mismo milisegundo de la tecla (antes, 77–123 ms). Después de comprar la P228 volvió a abrir con $200, y la respuesta del servidor no lo reinició.
- **Vida en rojo con 25 % o menos:** el usuario la reportó como no visible; decidió no arreglarla.

## Ronda G — hecha (14/12/2026)

MOTD capa 1 (compatibilidad): `show_motd` de AMXX y el `motdfile` del servidor se ven en un modal de la página.

**Cliente (`hud/MOTD.cpp`, `zpl_web_ui.cpp`):** con `zpl_webui 1`, el MOTD se junta completo (llega en trozos) y se manda como evento `motd` `{title, text}`. Ya **no se descarta el HTML** ni se dibuja el MOTD nativo. El título es el último `ServerName`: `show_motd` lo manda justo antes. `cl_hide_motd 1` sigue ocultando todo.

**Página (`ui/motd.ts`):**
- Texto plano: tal cual, con sus saltos de línea.
- HTML: `<iframe sandbox="allow-scripts">` con `srcdoc`. Corre su JS pero en otro origen, sin acceso a la página, las cookies ni la sesión. Los enlaces se abren en otra pestaña.
- URL: dentro del modal solo si el dominio está en `MOTD_URL_HOSTS` (`cstrike.ts`, vacía por ahora); si no, se muestra como enlace.
- Si mientras el MOTD está abierto llega un menú (al entrar llegan el MOTD y el de equipo), el menú espera a que se cierre, como en el CS original.
- Se cierra con 0, Escape o "Cerrar". Con `?dev`: `zpl.motdTest(texto)`.
- Arreglo de estilo: `.ui-body` con `box-sizing: border-box` (se salía del modal y aparecía una barra horizontal).

**Probado en el navegador integrado:**
- Al entrar se vio el `motd.txt` del servidor, que es HTML (antes el cliente lo descartaba). Arriba "ZPL Web - DEV" y el título "Mensaje del servidor". Con 0 se cerró y recién ahí apareció "Elegí tu equipo".
- `zpl.motdTest` con HTML y `<script>`: el script corrió y no pudo leer la página ("sin acceso a la página").
- Texto con `<3` y `&`: se mostró tal cual, sin interpretarse como HTML.
- URL fuera de la lista: se mostró como enlace con `noopener noreferrer`.

**No probado:** `show_motd` de un plugin de AMXX real con su título propio (usa el mismo camino del cliente que el MOTD de bienvenida) ni una URL de la lista permitida.

**Decidido (14/12):** el `motd.txt` de bienvenida de Valve ("You are playing Counter-Strike v1.6") se deja como está; más adelante se reemplaza por una presentación del mod.

## Ronda H — hecha (14/12/2026)

Canal del servidor a la página: un plugin de AMXX abre modales por plantilla y pone widgets en el HUD, sin HTML ni `set_hudmessage`.

**Cómo viaja:**
1. El plugin registra el mensaje de usuario `ZplUi` en `plugin_precache` (`engfunc(EngFunc_RegUserMsg, "ZplUi", -1)`). En xashds + ReGameDLL **funciona** (riesgo 2 de §5 resuelto).
   - Detalle: `get_user_msgid("ZplUi")` devuelve 0 porque AMXX solo anota los mensajes que registra el juego, así que el include guarda el id que devuelve el registro.
2. El texto `"<tipo>\t<json>"` se parte en trozos de 180 bytes, por el tope de 192 de un mensaje: byte secuencia, byte banderas (1 primero, 2 último) y el trozo.
3. El cliente (`zpl_web_ui.cpp`, `__MsgFunc_ZplUi`) los junta (hasta 16 KB), valida el tipo (`a-z0-9._-`, hasta 32 caracteres) y lo manda a la página como `srv.<tipo>`. Así el servidor no puede hacerse pasar por eventos del cliente como `hud` o `menu.open`.
4. Los CS 1.6 normales ignoran el mensaje.

**AMXX: `plugins/common/include/zpl_web_ui.inc`** (stocks; sin módulo):
- `zplUiPrecache()`, `zplUiSend(id, tipo, json)` (id 0 = todos; no manda a bots).
- `zplUiOpenModal(id, plantilla, jsonDatos)`, `zplUiOpenInfo(id, título, texto)`, `zplUiCloseModal(id)`.
- `zplUiHudSet(id, widget, texto, pos, color)`, `zplUiHudRemove(id, widget)`, `zplUiHudClear(id)`.
- `zplUiJsonString()`: escapa comillas, barras y saltos de línea (en AMXX el escape es `^`).

**Plugin de demostración: `plugins/common/zpl_web_ui_demo.sma`** (compilado en la imagen base pero fuera del `plugins.ini` de `mods/dev`: para probar, agregar `zpl_web_ui_demo.amxx`).
- Widgets "Nivel N" y una ayuda al entrar.
- `/webui` abre un menú con: texto largo, ranking, mi cuenta, subir de nivel, mostrar u ocultar widgets y un comando no permitido.

**Página:**
- `ui/server.ts`: `srv.modal`, `srv.modal.close`, `srv.hud.set/remove/clear`.
  - Los botones y opciones con comando pasan por `SERVER_COMMANDS` (`cstrike.ts`): `say /…`, `say_team /…`, `menuselect N` y `zpl_…`. Cualquier otro se rechaza y queda en el log, así un servidor no puede rebindear teclas, conectar a otro lado ni cerrar el juego.
  - Widgets: hasta 16, en 5 posiciones (`top-left`, `top-right`, `bottom-left`, `bottom-right`, `center`). Toman el estilo del HUD (fondo y tamaño de Opciones) con el color que mande el servidor (`#rgb`…`#rrggbbaa`; si no, el del HUD). Se borran al cambiar de mapa, salir o reconectar.
- `ui/templates.ts`: plantillas `info` (texto), `list` (tabla con columnas y filas), `menu` (opciones con comando) y `account` (pide `/api/player` al proxy). Todo el texto va como texto, sin HTML. Un mod suma las suyas con `registerTemplate()`.

**Proxy: `proxy/api.go`:**
- `GET /api/player` devuelve la cuenta de la sesión (`logged`, `account`, `name`, `provider`), o invitado si no hay sesión.
- Cualquier otra ruta de `/api/` devuelve 404 en JSON.
- Los endpoints de la base (rankings, estadísticas) van acá con `withPlayer()`. El navegador no manda ningún id propio, así nadie puede pedir datos de otra cuenta.
- `vite.config.ts` reenvía `/api` al proxy, como `/auth`. **En producción, el servidor web tiene que reenviar `/api` igual que `/auth`.**

**Probado de punta a punta (xashds con el plugin, navegador integrado):**
- Al entrar llegaron los widgets "Nivel 1" (verde, arriba a la izquierda) y "Escribí /webui en el chat" (abajo a la izquierda, con acento).
- `/webui` abrió el menú con sus 6 opciones.
  - La opción de `quit` no hizo nada y el log dice "el servidor pidió un comando no permitido, se ignora: quit".
- Texto largo (~470 bytes, varios trozos): llegó entero, con comillas, barra y `<b>` como texto.
- Ranking desde el menú: tabla de 10 jugadores; "1 Volver" volvió al menú (comando `say /webui`).
- Mi cuenta como invitado: "Jugás como invitado…".
  - Con sesión de prueba (proxy con `ZPL_AUTH_DEV=1` un momento): `{"logged":true,"account":"DEV_prueba_api","name":"prueba_api","provider":"dev"}`. Después lo dejé como estaba (`dev false`).
- Subir de nivel: el widget pasó a "Nivel 2". `/webui_hud` los ocultó (`hud.clear`) y los volvió a mostrar.
- `/api/nada`: 404.

**No probado:** con Discord real en `/api/player` (mismo camino que la sesión de prueba), `zplUiCloseModal`, `id 0` (a todos) y un cliente de CS 1.6 nativo conectado mientras el servidor manda `ZplUi`.

## Ajustes después de la ronda H (14/12/2026)

- **HUD de vida y chaleco:** sin los textos "Vida" y "Chaleco"; solo los números (y "Casco" si lo tiene).
- **HUD de balas:**
  - Sin el nombre del arma.
  - Cargador y reserva con el mismo tamaño de letra (`12 / 24`).
  - Con armas sin balas (cuchillo), la caja de balas se vuelve invisible pero conserva su lugar (`visibility: hidden`), así el dinero no se mueve. Medido: el dinero queda en `top 820` con USP, cuchillo y USP otra vez.
- **Dos teclas por acción (Opciones → Teclas):**
  - Cada acción tiene tecla principal y secundaria (`BIND_SLOTS = 2`; `KeyBinds` pasa a `comando -> [principal, secundaria]`).
  - Lo guardado con el formato anterior (una sola tecla) se lee igual: queda como principal.
  - Con un lugar esperando tecla: Esc cancela y Supr lo deja sin tecla (manda `unbind`).
  - Una tecla sigue siendo de una sola acción: si se asigna a otra, se libera donde estaba.
  - La compra al instante (`B`) responde a cualquiera de las dos teclas de "Comprar".
  - Probado: Saltar con Espacio + F (el motor responde `"f" = "+jump"` y `"space" = "+jump"`). Al pasar F a Agacharse, Saltar quedó solo con Espacio. Con Supr, `"f" = ""`.

## Más ajustes (14/12/2026)

- **Sonido:** volumen general, música y ambiente van de a 0.01 (antes 0.05).
- **Scoreboard:** el mapa va a la derecha del encabezado, en un recuadro con borde sutil y el texto centrado.
- **La B abría la compra mientras se escribía en el chat:**
  - Causa: el chat (`messagemode`) es del motor y la página no sabía que estaba abierto. El menú de equipos no tenía el problema porque lo abre el servidor, y con el chat abierto la tecla no llega como comando.
  - Arreglo: el motor avisa a la página a dónde va el teclado (`Key_SetKeyDest` → evento `keydest`: `game`, `console`, `message`, `menu`; parche del motor). La compra al instante solo se abre con `game`.
  - Probado: con el chat abierto, escribir "hola b" no abre nada; sin chat, B abre "Comprar".
- **Teclas de movimiento trabadas al abrir menús:**
  - Causa: con una ventana del juego (compra, equipos) o el menú de ESC abierto, la página se quedaba también con el *soltar* de las teclas y el motor nunca se enteraba de que se soltó W/A/S/D.
  - Arreglo: durante la partida, el soltar de una tecla siempre llega al motor.
  - Probado: A mantenida → abrir compra → soltar A con el menú abierto → cerrar. El jugador queda quieto. Como control, con A sin soltar sí se mueve.

### Chat, textos del centro y barra de progreso: cómo están hoy

- **Chat (`print_chat`, `say`, `say_team`):** lo dibuja el cliente nativo (`saytext.cpp`):
  - 5 líneas;
  - 5 s en pantalla (`hud_saytext_time`);
  - colores de CS: `^1` normal, `^3` color del equipo, `^4` verde.
  La línea donde se escribe (`messagemode`) la dibuja el motor, con la fuente del juego. La página no lo toca.
- **Textos del centro (`print_center`):** `TextMsg` con `HUD_PRINTCENTER` → `CenterPrint` del motor. Nativo.
- **Barra de progreso (`BarTime`/`BarTime2`: desactivar la bomba, plantarla, liberar rehenes):** **sin cambios, es la de siempre** (`CHudProgressBar` en `hud/timer.cpp`: rectángulo naranja abajo al centro).

## Chat, textos del centro y barra de progreso en la página (14/12/2026)

Con `zpl_webui 1` los dibuja la página; con 0 vuelve todo lo nativo (probado).

**Chat (`ui/chat.ts`):**
- El cliente (`saytext.cpp`) manda el evento `chat`. Los mensajes de jugadores con formato conocido (`#Cstrike_Chat_*`) van en partes (`client`, `key`, `name`, `text`, `place`) y la página los arma en español:
  - `(Equipo)`, `*MUERTO*`, `(Espectador)`, `@ lugar`;
  - nombre con el color de su equipo;
  - "X ahora se llama Y".
- Lo demás (`print_chat`, `client_print_color`, radio, avisos del servidor) va ya armado, con los códigos de CS: `\x01` normal, `\x03` color del equipo de quien habla, `\x04` verde. Todo como texto, sin HTML.
- Pantalla: abajo a la izquierda, sobre el HUD, hasta 6 líneas. Cada una dura 10 s y entra con una animación corta. Se guardan 60 líneas (`CHAT` en `cstrike.ts`), y al escribir se ven todas, con la rueda para subir.
- Escribir: `messagemode`/`messagemode2` (Y/U) ya no abren la línea del motor. Con la UI web el motor avisa a la página (evento `chat` con el comando: `say`, `say_team` u otro de un bind `messagemode <comando>`; `zplWebOpenChat` en `zpl_web.c`), y la página abre su campo:
  - indica "Todos" o "Equipo" (en el color del equipo);
  - tope de 127 caracteres, con contador en los últimos 30;
  - se puede pegar texto;
  - Enter manda `say "texto"` (las comillas dobles pasan a simples), Escape cancela y un clic afuera también.
  - Mientras está abierto, ninguna tecla llega al juego (la B no compra) y el soltar de las teclas sí, para que no queden trabadas.
- La consola del motor sigue recibiendo cada mensaje (`hud_saytext_console`). Las líneas de aviso de la consola arriba a la izquierda solo aparecen con `?dev`, porque es el único modo con consola.

**Textos del centro (`ui/center.ts`):**
- `TextMsg` con `HUD_PRINTCENTER` (`print_center` de AMXX y los avisos de CS) → evento `center`.
- Caja centrada con fondo, entrada y salida suaves. Cada aviso dura 4 s.
- Avisos distintos seguidos se apilan, hasta 3, en lugar de pisarse; el mismo aviso repetido solo renueva su tiempo.

**Barra de progreso:**
- `BarTime`/`BarTime2` → evento `bar` (`duration`, `start`; duración 0 la cancela).
- Barra con el color, el tamaño y el fondo del HUD, más los segundos que faltan. Se oculta al terminar o al morir.
- El cliente no sabe para qué es la barra. La página pone título si es reconocible:
  - T con la C4 en la mano: "Plantando la bomba";
  - CT con 10 s: "Desactivando la bomba", o con 5 s: "(con kit)".
  - Las de plugins van sin título.

**Plugin de demostración:** se suman `/webui_barra` (BarTime de 4 s), `/webui_centro` (tres avisos seguidos) y `/webui_colores` (`client_print_color` con `^1 ^3 ^4`).

**Probado en el juego:**
- Y abrió "Todos". "hola "mundo" desde la web; b" se mandó entero (la B no abrió la compra) y el foco volvió al juego.
- U abrió "Equipo" y llegó "(Equipo) Prueba: solo equipo" con el nombre en rojo (T).
- Mensajes de bots con su color y la radio aparecieron bien.
- Los colores de `/webui_colores`, con `<b>` como texto.
- Tres avisos del centro apilados, con acentos.
- Barra de 4 s con cuenta regresiva.
- Escape en el chat no mandó nada ni abrió el menú.
- `zpl_webui 0`: chat, barra y centro nativos, y sin barra de la página.

**No probado:** los títulos de plantar y desactivar con una bomba real.

## Ajustes, colores, limpieza y compatibilidad (14/12/2026)

**Ajustes:**
- Plugin de demostración: al entrar ya no pone widgets ("Nivel N" ni "Escribí /webui en el chat"). `/webui_nivel` y `/webui_hud` siguen para probarlos.
- `print_center`:
  - letra más chica (0.86rem);
  - borde de 1px del color del texto (el del primer tramo si tiene colores);
  - fondo más transparente (55% de la opacidad del HUD).
- Chat:
  - más angosto (`min(30rem, 32vw)`) y con letra algo más chica;
  - historial abierto de hasta 11 líneas;
  - más abajo, donde estaba el widget de ayuda (4.6rem sobre el borde). Los widgets del servidor de abajo a la izquierda pasan al costado de vida y chaleco para no pisarse con el chat.

### Colores: qué se puede poner (probado con `/webui_colores2`)

| Cómo | Resultado |
|---|---|
| `client_print(id, print_chat, ...)` con `^1 ^3 ^4` | normal, color de equipo (sin quién habla: gris) y verde |
| `client_print_color(id, print_team_red, ...)` | `^3` en **rojo** |
| `client_print_color(id, print_team_blue, ...)` | `^3` en **azul** |
| `client_print_color(id, print_team_grey, ...)` | `^3` en **gris** |
| `client_print_color(id, print_team_default / id, ...)` | `^3` en el color del equipo de quien recibe o habla |
| Bytes `^5`…`^8` | no son colores en CS: no se ven (se descartan) |
| `client_print(id, print_center, ...)` con `^1 ^3 ^4` | ahora también con colores en la página (`^3` = equipo propio) y borde del color del primer tramo |

- En total hay 4 colores en el chat (normal, verde, rojo/azul/gris vía `^3`, más el del equipo). Es el mismo límite de CS 1.6. Para que rojo/azul/gris salieran bien:
  - El cliente manda el equipo de quien habla en ese instante (`team` en el evento `chat`).
  - AMXX cambia el equipo solo mientras dura el mensaje, y la lista de jugadores de la página (cada 250 ms) no lo alcanzaba.
- En `print_center` el CS nativo no tiene colores: con códigos, un cliente nativo los dibuja como basura. Usarlos solo si todos juegan por la web.
- Colores extra solo para la web (por ejemplo `^5`) son posibles, pero en un cliente nativo se verían como caracteres raros o nada. Mejor usar `zplUiHudSet`/modales para eso.
- El código de colores del chat y el centro quedó en un solo lugar: `ui/colors.ts`.

### Limpieza

- **Página:**
  - `tsc --noUnusedLocals --noUnusedParameters` no encontró nada.
  - Exports sin uso: se borró `clearAssetCache` (nadie la llamaba). Los tipos exportados que solo usa su archivo se dejan.
  - `TEAM_SPECTATOR` reemplaza el `3` suelto.
  - CSS sin uso: `.ui-hud-label` (quedó al sacar "Vida"/"Chaleco") y `.ui-chat-input`. Las clases `ui-cards/ui-list/ui-sm/ui-lg/ui-widgets-*` se arman en tiempo de ejecución: se usan.
- **Motor:** se borró `zplWebSetMenuOverride`/`zplWebIsMenuOverride`. Era un interruptor que nadie llamaba desde la página: el menú de ESC en partida es siempre el de la página.
- **Cliente:** todas las funciones `zplUi*` y los getters nuevos de `hud.h` se usan.
- **Proxy:** `go vet` y `staticcheck` (U1000 y otros) sin hallazgos.
- **Plugins:** el único aviso es el `client_disconnect` deprecado de `zpl_web_compat.sma`, que es a propósito (ver su comentario).

### Compatibilidad con clientes nativos (protocolo 47 / 48)

Probado desde la red interna de Docker con un script que hace el mismo apretón de manos que cada cliente:

| Prueba | Respuesta de xashds |
|---|---|
| `A2S_INFO` (navegadores de Steam/HLSW) | responde (`ZPL Web - DEV`, de_dust2, protocolo 49) |
| `info 48` | `wrong version` |
| `connect 47` (CS 1.6 no-steam viejo) | **rechazado**: `unsupported protocol (47 should be 49)` |
| `connect 48` (CS 1.6 Steam y no-steam actuales) | **rechazado**: `unsupported protocol (48 should be 49)` |
| `connect 49` (Xash3D FWGS) | aceptado (`client_connect`) |

- **Hoy:** con xashds solo entran clientes Xash3D FWGS (protocolo 49): la web y Xash3D de escritorio o Android. CS 1.6 de Steam o no-steam (47/48) no pueden entrar. Además el 27015/udp no está publicado (solo el proxy lo alcanza), así que hoy nadie entra desde afuera sin la web.
- **Alternativa para sumar 47/48:**
  - Cambiar xashds por ReHLDS + Reunion, que aceptan 47/48 y se usan en servidores no-steam.
  - El motor web es FWGS y trae cliente de protocolo GoldSrc 48 (`PROTO_GOLDSRC`, `cl_parse_gs.c`), así que podría conectarse a ese servidor por el proxy.
  - Costos a evaluar:
    - el soporte GoldSrc de FWGS es reciente;
    - la IP real por el proxy (`sv_zplweb.c`) está hecha en xashds y habría que rehacerla para ReHLDS (por ejemplo, un plugin de Reunion o de metamod);
    - el `zpl_web_compat` dejaría de hacer falta (ReHLDS tiene el hook);
    - lo de la página (`ZplUi`, eventos del cliente) no cambia, porque va en el client.dll.

## Chat con puntero libre y centro más chico (14/12/2026)

- `print_center`: letra de 0.76rem (antes 0.86rem).
- Chat abierto (Y/U) como los menús del juego:
  - suelta el puntero y la cámara queda quieta;
  - el juego no puede volver a capturarlo mientras está abierto (`isPageUiOpen` incluye el chat);
  - perder el puntero con el chat abierto no abre el menú de ESC.
- Clic en el historial (texto o barra de desplazamiento): no cierra el chat. La rueda lo desplaza.
- Enter, Escape o un clic en el juego lo cierran y vuelven a capturar el puntero; los tres son gestos del usuario.
- Probado:
  - con el chat abierto, el pedido de captura del juego se ignoró;
  - un clic en el historial lo dejó abierto con el foco en el campo;
  - la rueda llevó el historial de 147 a 0 (16 líneas);
  - un clic en el juego lo cerró y devolvió el foco al juego.
- El panel del navegador no permite capturar el puntero: falta ver en Chrome/Edge que la cámara vuelve a moverse al cerrar.
- Compatibilidad: decidido seguir con xashds (solo protocolo 49).

## Ajuste: nombre al apuntar en la página

- El texto al apuntar (StatusText/StatusValue, `statusbar.cpp`) pasa a la página como evento `aim`: `{show, relation, player, name, team, number, text}`. Relación 1 aliado, 2 enemigo, 3 rehén; `number` es la vida (-1 si el juego no la manda, como con enemigos).
- El cliente lo manda solo cuando cambia y deja de dibujarlo; con `zpl_webui 0` vuelve el texto original. Los espectadores no lo reciben (igual que el original).
- La página (`ui/aim.ts`) lo muestra debajo de la mira: relación, nombre en el color del equipo y vida. Si un plugin manda otro formato, se muestra la línea tal cual.
- Probado con bots: "Enemigo ChRoNo" (T, sin vida) y "Aliado red devil 100%" (CT).
