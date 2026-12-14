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
- **Proxy (`proxy/main.go`):** señalización HTTP sin trickle, todo el ICE por **un solo puerto UDP** (8443, ICE-lite), un socket UDP por jugador hacia xashds, cupo máximo y token opcional (stub).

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

Parámetros de URL: `?dev` (log de desarrollo del motor), `?offline` (sin red, solo menú), `?noconnect` (abre el canal pero no conecta), `?args=+map%20x` (argumentos extra). En DevTools: `zpl.cmd('status')`, `zpl.stats()`.

## Correcciones necesarias (todas en `patches/` o en el builder)

| Problema | Solución |
|---|---|
| `dlopen` de Emscripten descarga por red lo que no está en el FS (la DLL de servidor no existe en web) | `lib_posix.c`: en web solo se cargan bibliotecas presentes en el FS |
| Emscripten 7.0.5 + `MAIN_MODULE` + `ASYNCIFY=1`: los callbacks de mouse/teclado abortan ("no such functions have gotten exported") | `build/Dockerfile.wasm` parchea `makeDynCall` (en `dist/modules-*.mjs`): si no hay `dynCall_*`, usa la tabla |
| La emulación de punteros de cliente de WebGL no admite IBO enlazado (dibujo de `GL_QUADS`) | `gl2_shim.c`: en web siempre VAO + buffers (`BufferData`) |
| El navegador pedía el micrófono al conectar | Shell arranca con `+voice_enable 0` |
| cs16-client / mainui sin plataforma Emscripten, `--no-undefined` en side modules | Parches de `client` y `mainui_cpp` |

## Pendientes y problemas conocidos

1. **Rendimiento no medido todavía.** La medición dentro del panel de pruebas no es representativa (pestaña de fondo). Falta medir FPS, tiempo de carga y latencia en Chrome/Firefox normales → `docs/s1_r2_mediciones.md`.
2. **`GL_INVALID_ENUM` en `gl_rmain.c:934` y al subir algunas texturas TGA**: no rompe el render; solo se ve con `?dev`. Investigar (probable `GL_TEXTURE_ENV` / formatos de textura no válidos en WebGL2).
3. **IP real del jugador:** xashds ve la IP del proxy (`172.18.0.3`). Necesario para `geoip` y baneos → el proxy debe informarla (p. ej. mapa puerto-local → IP real consultable por un plugin, o encabezado en el primer paquete).
4. **Token del proxy:** hoy stub (`ZPL_TOKEN`). Se reemplaza cuando existan cuentas web.
5. **Voz:** desactivada. Activarla solo con un botón explícito en la UI.
6. **Recursos de Valve:** se descargan ~198 MB la primera vez (después quedan en caché). Siguen siendo solo locales; el sitio no puede publicarse con ellos.
7. **`mainui_english.txt`** faltante (algunos textos del menú sin traducir).
8. Prueba de carga con 31 bots + varios navegadores, y HUD de cs16-client para el mensaje `ZPLTest`.
