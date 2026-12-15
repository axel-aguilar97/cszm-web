# Ronda 2 — Estado y cómo correrlo

Resultado: **el cliente de CS 1.6 corre en el navegador y juega contra xashds** (ReGameDLL + Metamod-FWGS + AMXX + ReAPI + YaPB) a través de WebRTC. Probado en local el 14/12/2026 en de_dust2 con bots: conexión, descarga de recursos, selección de equipo, HUD, marcador y mensajes de AMXX.

## Arquitectura en marcha

```
Navegador (127.0.0.1:5173)                          Docker (red zplnet)
┌──────────────────────────────┐   POST /rtc (SDP)  ┌──────────────┐  UDP   ┌──────────────────────┐
│ shell Vite+TS (web/)         │ ─────────────────► │ zpl-proxy    │ ─────► │ xashds :27015        │
│ xash.wasm + cs16-client .so  │ ◄═══ DataChannel ═►│ Go + Pion    │ ◄───── │ ReGameDLL/AMXX/ReAPI │
│ Module.zplNet (net.ts)       │   UDP 8443 (ICE)   │ 1 socket/jug.│        │ (sin puertos públicos)│
└──────────────────────────────┘                    └──────────────┘        └──────────────────────┘
```

- **Motor (C):** `engine/platform/emscripten/zpl_web.c` crea sockets UDP virtuales; `net_ws.c` redirige `sendto`/`recvfrom` a ese puente solo en Emscripten. También exporta `zplExecuteCommand` (consola desde JS).
- **Shell (`web/src/net.ts`):** DataChannel `game` no confiable y sin orden (`maxRetransmits: 0`). El motor cree que habla UDP con `10.27.0.1:27015`: cualquier IP sirve, el canal lleva todo al proxy.
- **Proxy (`proxy/main.go`):** señalización HTTP sin trickle, todo el ICE por **un solo puerto UDP** (8443, ICE-lite), un socket UDP por jugador hacia xashds y cupo máximo.
- **IP real (`engine/server/sv_zplweb.c`, solo xashds):** antes de cada `getchallenge`/`connect` el proxy manda `zplrealip <secreto> <ip>` desde el socket del jugador. Con `sv_zpl_proxy_secret` igual al `ZPL_PROXY_SECRET` del proxy, el servidor:
  - pasa la IP real a `ClientConnect` (la ven ReGameDLL, AMXX `get_user_ip`, geoip y el log `connected, address`);
  - identifica a cada jugador del proxy por IP:puerto (antes, dos jugadores web con la misma IP y `qport` se pisaban el slot);
  - aplica los límites por IP (rate limit, `sv_connect_max_per_ip`) y `addip` sobre la IP real.
  La IP sale del par ICE seleccionado (dirección UDP real del navegador). Un cliente no puede enviar `zplrealip` a través del proxy. Secreto de desarrollo: `dev-local-only`; en producción definir `ZPL_PROXY_SECRET` en `server/.env` (ignorado por git).
- **Slot libre al cerrar la pestaña:** al cerrarse el canal WebRTC el proxy manda `zpldrop <secreto>` y xashds desconecta al jugador en el acto (con `ClientDisconnect`), en vez de esperar `sv_timeout`.
- **Cuentas con Discord (`proxy/auth.go`):** opcionales desde el 14/12: sin sesión se juega como invitado (`GUEST_<n>`, solo baneable por IP; ver `docs/s1_r2_inicio_web.md`). El proxy hace el OAuth de Discord (scope `identify`) y guarda una sesión firmada con HMAC en una cookie `HttpOnly` (7 días); el navegador nunca ve un token. Una cuenta juega en una sola pestaña (entrar de nuevo cierra la anterior).
  - El id de la cuenta viaja a xashds dentro de `zplrealip` (firmado con el secreto) y pasa a ser el **authid**: `DISCORD_<id>`. Lo ven ReGameDLL, AMXX (`get_user_authid`), dg_accounts y los logs.
  - **Baneos por cuenta:** `banid <min> DISCORD_<id> [kick]` (y `amx_ban`, que lo usa) banea la cuenta aunque cambie de IP o navegador, comparando el id exacto, y además su IP real. `writeid` lo guarda en `banned.cfg`.
  - **Baneos por IP real:** `addip` compara contra la IP real del jugador (antes, contra la del proxy) y lo saca si está conectado. Cuidado: una IP puede ser compartida (CGNAT, wifi públicas).
  - Desarrollo: `ZPL_AUTH_DEV=1` agrega un login sin Discord (`DEV_<nombre>`); el proxy se niega a arrancar con eso si `ZPL_PUBLIC_URL` no es local.
  - Configuración de producción: `server/.env.example`. Hay que crear la app en el portal de Discord y registrar `ZPL_PUBLIC_URL/auth/discord/callback` como redirect.
- **Authid de respaldo por navegador:** ya no se usa (el servidor asigna `GUEST_<n>` a los invitados del proxy). Queda en la lista de limpieza de `docs/s1_r2_inicio_web.md`.
- **rcon:** apagado salvo que se defina `ZPL_RCON_PASSWORD`. Llega por el proxy desde la consola del juego (`rcon_address 10.27.0.1:27015` si no estás conectado). xashds no tiene puertos públicos. Ojo: el log del servidor registra la línea de rcon completa, contraseña incluida (comportamiento de upstream).
- **Bucle principal sincronizado con la pantalla:** cada vuelta del motor cede hasta el próximo `requestAnimationFrame` (`zplWebWaitFrame`). Antes cedía con `setTimeout(0)` en cada swap y entre frames esperaba girando. Sin rAF (pestaña oculta, ventana minimizada o un rAF que no llega en 100 ms) espera tics de un Worker cada 20 ms: la red y la conexión siguen a ~50 vueltas/s (antes, con `setTimeout`, ~0,4 vueltas/s y el jugador no llegaba a entrar; ver `docs/s2_r1_analisis.md`). Detalle y números en `docs/s1_r2_mediciones.md`.
- **Voz:** escuchar está siempre activo (no pide permisos). El micrófono solo se abre si el jugador lo habilita: Opciones > Voz o **F2** en el juego (ahí el navegador pide el permiso). Se habla con la tecla de voz del juego (K). Desactivarlo libera el micrófono en el acto.
- **`client_disconnected` en xashds (`plugins/zpl_web_compat.sma`):** AMXX 1.10 solo dispara `client_disconnected`/`client_remove` si puede enganchar `SV_DropClient` (ReHLDS o gamedata), y en xashds no puede. 50 de los 65 plugins de ZPL usan `client_disconnected` para guardar datos. El plugin de compatibilidad, primero en `plugins.ini`, toma `client_disconnect` (que sí llega) y despacha `client_disconnected` en todos los plugins y `client_remove` en el frame siguiente. Cvar `zpl_web_disconnect_compat` (1 por defecto).

## Cómo correrlo (local)

Requisitos ya hechos en esta ronda: `tools/import_assets.sh`, `tools/fetch_sources.sh`, imagen `zpl-web/wasm-builder:7.0.5`.

```powershell
# 1. Servidor + proxy
docker compose -f server/docker-compose.yml up -d --build
# 2. Motor y cliente WASM (si cambió algo en .work/)
#    ver build/build-wasm.sh  (engine | client | all)
# 3. Paquetes de recursos (solo local)
python tools/pack_assets.py de_dust2
# 4. Shell
npm --prefix web run dev      # http://127.0.0.1:5173 -> "Jugar"
```

En local el proxy arranca con el login de prueba (`ZPL_AUTH_DEV=1`): escribir un nombre y "Entrar".

Parámetros de URL: `?dev` (consola del motor, log con F1 y en DevTools `zpl.cmd('status')`, `zpl.stats()`, `await zpl.frameStats(10)`, `zpl.voiceStats()`), `?dev=2` (además log de desarrollo del motor), `?lang=english` (textos originales).

## Correcciones necesarias (todas en `patches/` o en el builder)

| Problema | Solución |
|---|---|
| `dlopen` de Emscripten descarga por red lo que no está en el FS (la DLL de servidor no existe en web) | `lib_posix.c`: en web solo se cargan bibliotecas presentes en el FS |
| Emscripten 7.0.5 + `MAIN_MODULE` + `ASYNCIFY=1`: los callbacks de mouse/teclado abortan ("no such functions have gotten exported") | `build/Dockerfile.wasm` parchea `makeDynCall` (en `dist/modules-*.mjs`): si no hay `dynCall_*`, usa la tabla |
| La emulación de punteros de cliente de WebGL no admite IBO enlazado (dibujo de `GL_QUADS`) | `gl2_shim.c`: en web siempre VAO + buffers (`BufferData`) |
| El navegador pedía el micrófono al conectar | `voice.c`: en web la captura solo se abre si el jugador la habilita (`zplVoiceSetMicAllowed`) |
| cs16-client / mainui sin plataforma Emscripten, `--no-undefined` en side modules | Parches de `client` y `mainui_cpp` |
| `GL_INVALID_ENUM` en cada frame: cs16-client define `GL_PROJECTION_MATRIX` como `0x0BA1` (`GL_NORMALIZE`) en `particleman/CFrustum.cpp`; el culling de partículas leía una matriz sin llenar (bug también en nativo) | Corregido a `0x0BA7` en el parche de `client` |
| Dos jugadores web se pisaban el slot (misma IP de proxy y mismo `qport`) | `sv_zplweb.c`: identidad por IP:puerto para clientes del proxy |
| `banid` del motor banea por el uuid que manda el cliente (falsificable) y compara por prefijo | Cuentas del proxy: `banid` acepta `DISCORD_<id>` y compara exacto (`sv_filter.c`) |
| El motor se enlazaba sin `-O`: sin `wasm-opt` y con ASYNCIFY sin optimizar (`xash.wasm` 10,8 MB) | `-O3` también al enlazar (5,9 MB) |

## Pendientes y problemas conocidos

1. ~~Discord sin probar contra Discord real~~ **Probado (14/12):** login con la app real, sesión persistente al recargar, authid `DISCORD_<id>` en el juego, `banid ... kick` lo saca y lo rechaza al reconectar ("You are banned!"), `removeid` lo deja volver. El proxy ahora valida `ZPL_PUBLIC_URL` y rechaza `ZPL_PROXY_SECRET` de desarrollo fuera de local. Nota: el log de rcon del motor imprime la contraseña y basura de paquetes anteriores (bug de upstream).
2. **Micrófono:** probado de punta a punta (14/12) con un tono sintético en lugar del micrófono y `voice_loopback 1` (el servidor devuelve la voz al mismo jugador, por el mismo camino que a los demás): ~36 paquetes/s enviados y ~43.400 muestras/s recibidas y decodificadas (44,1 kHz en tiempo real, sin pérdidas). `zpl.voiceStats()` en la consola del navegador (con `?dev`) muestra los contadores. Falta solo oírlo con un micrófono real entre dos personas.
3. **Rendimiento en otras máquinas:** medido solo en esta PC (pantalla de 240 Hz). Falta una PC modesta y una laptop con pantalla de 60 Hz.
4. **Un único `GL_INVALID_ENUM` al arrancar** (`glGetIntegerv` de `GL_MAJOR_VERSION`/`GL_MINOR_VERSION`/`GL_MAX_TEXTURE_UNITS`, que la capa GL de Emscripten no conoce); se reporta como "while uploading *default". Inofensivo: se deja así para no tocar el renderer.
5. **Overviews** (`overviews/`) excluidos de los paquetes para ahorrar 19 MB: el radar usa valores por defecto.
6. **Recursos de Valve:** se descargan ~198 MB la primera vez (después quedan en caché). Siguen siendo solo locales; el sitio no puede publicarse con ellos.
7. **Menú en español (14/12):** `content/cstrike/resource/mainui_spanish.txt` (archivo propio, sí va al repo; `tools/pack_assets.py` lo empaqueta en `cstrike-zpl.pk3`) y el motor arranca con `-language spanish` (`?lang=english` para el original). Se carga encima del inglés: lo que no está traducido queda en inglés. Los botones del menú principal (Console, Training...) son imágenes de Valve y no se traducen. En consola quedan avisos inofensivos por `gameui_spanish`, `valve_spanish` y `cstrike_spanish`, que no existen.
8. Prueba de carga con jugadores reales (probado: 2 navegadores a la vez). La prueba de mensajes propios al HUD (`ZPLTest`) funcionó y se quitó en la limpieza; el HUD real de ZPL usará el mismo camino.
9. **Mapas:** `server/overlay/cstrike/mapcycle.txt` limita la rotación a `de_dust2`, el único mapa empaquetado. Sin él, el servidor pasaba a `de_airstrip` y el navegador fallaba con "Could not load model maps/de_airstrip.bsp". Para agregar un mapa: sumarlo al mapcycle y a `pack_assets.py`.
10. **`RuntimeError: remainder by zero` (WASM):** visto al apretar Escape después de `togglemenu` y de nuevo (14/12) al salir del servidor, las dos veces al abrirse el menú principal de mainui. Con el inicio web el motor ya no vuelve a ese menú (la página recarga). Detalle en `docs/s1_r2_inicio_web.md`.
11. **Inicio web, invitados, opciones y limpieza pendiente:** ver `docs/s1_r2_inicio_web.md`.
