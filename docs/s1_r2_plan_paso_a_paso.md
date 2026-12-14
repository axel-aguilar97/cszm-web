# Zombie Levels Web — Sesión 1 · Ronda 2 — Plan paso a paso (xashds)

> Decisión tomada: **solo navegador + servidor `xashds`** (Escenario 2B de `s1_r1b_solo_navegador.md`).
> Datos verificados el 14/12/2026. En la Ronda 2 todo corre **en tu PC (local)**: no se contrata VPS ni se publica nada.

---

## 0. Objetivo de la Ronda 2 ("Hito 0")

Probar de punta a punta que la base funciona:

```
Navegador (Chrome) ──WebRTC──► Proxy propio ──UDP──► xashds + ReGameDLL + Metamod-FWGS + AMXX + ReAPI
   └─ xash.wasm + client.wasm (nuestro fork)                 └─ plugin de prueba "zl_test"
```

### Criterios de éxito (todos deben cumplirse)

| # | Criterio | Cómo se comprueba |
|---|---|---|
| C1 | El motor y cs16-client compilan a WASM **con nuestra imagen Docker**, de forma reproducible. | Dos builds seguidos generan el mismo `CHECKSUMS.sha256`. |
| C2 | El navegador abre el menú del juego y la consola. | Captura de pantalla. |
| C3 | `xashds` arranca con ReGameDLL 5.30 y carga `de_dust2`. | Log del servidor. |
| C4 | Metamod-FWGS, AMXX y ReAPI cargan. ReAPI reporta ReGameDLL **OK** (ReHLDS ausente es lo esperado). | `meta list`, `amxx modules`, `amxx plugins`. |
| C5 | El navegador se conecta a través del proxy, elige equipo y juega una ronda. | Partida real. |
| C6 | El plugin `zl_test` cambia una regla (vida al reaparecer) y envía un mensaje propio que **el HUD de nuestro cliente dibuja**. | Visual en el juego. |
| C7 | 31 bots (YaPB) + 1 jugador web en el servidor, sin caídas, durante 15 minutos. | Log + mediciones. |
| C8 | Informe de mediciones: peso de la descarga, RAM del navegador, FPS, ping y CPU del servidor. | `docs/s1_r2_mediciones.md`. |

---

## 1. Stack final con versiones fijadas

| Pieza | Fuente | Versión que fijamos | Notas |
|---|---|---|---|
| Motor (cliente WASM **y** servidor) | `FWGS/xash3d-fwgs` → **fork propio** | Commit de `master` del día del fork (se anota el hash) | El mismo repositorio compila `xash.wasm` y `xashds`. |
| Cliente CS | `FWGS/cs16-client` → **fork propio** | Commit de `main` del día del fork | En la web se compila con `BUILD_SERVER=OFF`. |
| Compilador WASM | `emscripten-core/emsdk` | **7.0.5** (la última hoy) | Si falla, se baja de versión y se anota el motivo. |
| Lógica de juego (servidor) | `rehlds/ReGameDLL_CS` | **5.30.0.814** (binario Linux oficial) | `cs.so` |
| Metamod | `FWGS/metamod-fwgs` | Release `continuous` del 09/11/2026 (`linux_x86`) | Se guarda una copia del zip (es *continuous*: cambia). |
| AMX Mod X | amxmodx.org (rama 1.10) | **1.10.0-git5491** (base + cstrike, Linux) | |
| ReAPI | `rehlds/ReAPI` | **5.29.0.358** | Solo funcionan los hooks `RG_*`. |
| Bots | `yapb/yapb` | 4.4.957 | Solo para pruebas de carga. |
| Proxy WebRTC↔UDP | **Nuestro**: Go + Pion WebRTC | — | Ver la sección 6.H. |
| Shell web | Vite + TypeScript | Vite 7 / TS 5.9 | Sin framework. Astro llega después. |

### ¿Por qué un proxy propio y no `bordeux/webxash3d-proxy`?
El repositorio **no tiene licencia**. Sin licencia, legalmente no se puede hacer un fork y modificarlo. Además, el puente es chico (~300 líneas en Go) y necesitamos agregarle autenticación y límites. Lo usamos solo como **referencia del diseño**: dos *DataChannels* y señalización por WebSocket.

---

## 2. Lo que necesito de vos antes de empezar

| # | Qué | Por qué | Quién |
|---|---|---|---|
| P1 | **Instalar WSL2 (Ubuntu 24.04)** | Los builds (Emscripten, waf, xashds i386) corren en Linux. Hoy tu PC **no tiene WSL**. | **Vos.** Requiere administrador y reiniciar. |
| P2 | **Instalar Docker Desktop** (con el backend WSL2) | Builds reproducibles y el servidor local. Hoy **no está instalado**. | **Vos.** |
| P3 | Cuenta u organización de GitHub para los forks | Los forks del motor y del cliente tienen que ser **públicos** (GPL). El monorepo del proyecto puede ser privado. | Vos me decís el nombre. |
| P4 | Carpetas `valve/` y `cstrike/` de tu CS 1.6 de Steam | Recursos para desarrollo, **solo locales** (nunca se suben a git ni a internet). | Vos me indicás la ruta. |
| P5 | Ruta de tus plugins actuales de Zombie Levels (`.sma`) | Auditar cuáles usan hooks `RH_*` de ReHLDS, que en xashds no existen. | Vos me indicás la ruta. |
| P6 | Aceptar los tiempos de build | El primer build de Emscripten + motor tarda ~20–40 min. | — |

Ya tenés instalado: Git 2.56, Node 24, Python 3.15, VS Code y ~155 GB libres en `D:`.

---

## 3. Estructura del proyecto (monorepo)

```
Zombie Levels Web/
├─ docs/                          ← documentos de cada ronda
├─ prmopts/                       ← tus prompts
├─ engine/                        ← submódulo: fork de xash3d-fwgs (rama zl-web)
├─ client/                        ← submódulo: fork de cs16-client (rama zl-web)
├─ build/
│  ├─ Dockerfile.wasm             ← imagen builder (emsdk 7.0.5 fijo)
│  ├─ Dockerfile.xashds           ← imagen builder del servidor (i386)
│  ├─ build-wasm.sh               ← motor + cliente → dist/engine/
│  └─ CHECKSUMS.sha256
├─ server/
│  ├─ docker-compose.yml          ← xashds + proxy
│  ├─ xashds/Dockerfile           ← runtime del servidor
│  └─ cstrike/                    ← overlay del servidor (configs, addons)
│     ├─ liblist.gam
│     ├─ game.cfg / server.cfg
│     └─ addons/{metamod,amxmodx,yapb}/
├─ proxy/                         ← Go + Pion (WebRTC ↔ UDP)
├─ web/                           ← shell Vite + TS (canvas, loader, red)
├─ plugins/                       ← .sma del mod (zl_test.sma en esta ronda)
├─ assets/                        ← (git-ignored) valve/ y cstrike/ locales
└─ tools/                         ← scripts: empaquetar .pk3, auditar plugins
```

`.gitignore` excluye desde el día 1: `assets/`, `*.pk3` de Valve, `dist/` y `node_modules/`.

---

## 4. Convenciones de código (tu CLAUDE.md)

Aplican a **todo código nuevo**: Pawn (`.sma`), C/C++ de los parches, TypeScript y Go.
- Globales: `g_` + tipo → `g_iLevel`, `g_szBuffer`, `g_flPosition`, `g_bCanBuy`.
- Locales: `iPage`, `szQuery`, `flRandomNum`, `bOnChanged`.
- Funciones en camelCase sin guion bajo: `sendLevelMessage()`, `registerNetCallbacks()`.
- **Excepción:** el código *upstream* (Xash, cs16-client, ReGameDLL) se deja con su estilo original, para que los parches sean chicos y fáciles de mantener frente al upstream.

---

## 5. Orden y dependencias

```
A. Entorno ─► B. Forks/pins ─┬─► C. Builder WASM ─► D. Motor WASM ─► E. cs16-client WASM ─► F. Shell web ─┐
                             │                                                                         ├─► I. Red en el navegador ─► J. Prueba integral ─► K. Mediciones
                             └─► G. Servidor xashds (Docker) ─────────────► H. Proxy Go ──────────────┘
                 L. Auditoría de plugins (en paralelo, cuando esté P5)
```

**G y H** (servidor y proxy) se pueden hacer **en paralelo** con **C–F** (cliente).

---

## 6. Paso a paso

### Fase A — Entorno de desarrollo
1. Instalar WSL2 + Ubuntu 24.04 (**P1**) y Docker Desktop con integración WSL (**P2**).
2. En Ubuntu: `git`, `python3`, `build-essential`, `gcc-multilib`, `g++-multilib`, `cmake`, `ninja-build`, Go 1.25 y Node 24 + pnpm.
3. Trabajar **dentro del sistema de archivos de WSL** (`~/zl-web`) y no en `/mnt/d`: compila 5–10 veces más rápido. VS Code abre la carpeta con la extensión *WSL*.
4. ✅ **Listo cuando:** `docker run hello-world` funciona dentro de WSL.

### Fase B — Forks y versiones fijas
1. Fork de `FWGS/xash3d-fwgs` y de `FWGS/cs16-client` en tu cuenta (**P3**), con una rama `zl-web` en cada uno.
2. Agregarlos como submódulos (`engine/`, `client/`) con `--recursive`. Los submódulos internos se descargan (mainui_cpp, etc.; **nunca** usar el ZIP de GitHub, como advierte el README del motor).
3. Anotar en `docs/versiones.md` los hashes exactos: motor, cliente, mainui_cpp, emsdk, ReGameDLL, Metamod-FWGS, AMXX, ReAPI, YaPB.
4. Bajar y archivar los binarios de terceros (ReGameDLL, Metamod-FWGS, AMXX, ReAPI, YaPB) en `build/vendor/` con su SHA-256, para no depender de que sigan publicados.
5. ✅ **Listo cuando:** `git submodule status` muestra los commits fijados.

### Fase C — Imagen *builder* de WASM
1. `build/Dockerfile.wasm`: base `emscripten/emsdk:7.0.5`, más `python3`, `cmake` y `ninja`.
2. `build/build-wasm.sh`: compila el motor y luego el cliente, y copia el resultado a `dist/engine/`.
3. ✅ **Listo cuando:** la imagen construye y `emcc --version` da 7.0.5.

### Fase D — Motor a WASM (fork `engine/`)
El motor **ya trae** una base de Emscripten en `engine/wscript` (`ASYNCIFY`, memoria y `--preload-file rodir`). Hay que agregarle estos parches, tomando como referencia el diseño de los PRs #2198 y #2242 (no se copian tal cual):

| Parche | Qué hace | Referencia |
|---|---|---|
| D1. Flags de enlace web | `-sMODULARIZE=1 -sEXPORT_NAME=Xash3D`, WebGL2 (`-sMIN/MAX_WEBGL_VERSION=2 -sFULL_ES3=1`), exportar `ccall`/`cwrap`. Se **quita** `--preload-file rodir`: los recursos se montan en tiempo de ejecución desde JS. | PR #2198 (`engine/wscript`) |
| D2. Renderer WebGL2 | Compilar `ref_gl` con `gl2_shim` para WebGL2 → `libref_webgl2.wasm`. | PR #2242 (`ref/gl/*`) |
| D3. Red por *callbacks* | En `engine/common/net_ws.c`, en lugar de sockets: `registerSendCallback()` / `registerRecvCallback()` exportadas. JS entrega y recibe los paquetes por WebRTC. | PR #2198 (diseño `sendto`/`recvfrom` callback) |
| D4. Exportar comandos | `Cmd_ExecuteString` con `EMSCRIPTEN_KEEPALIVE`, para que la web pueda ejecutar comandos (`connect`, `name`, etc.). | PR #2198 |
| D5. Carga dinámica | `filesystem_stdio`, `ref_webgl2`, `client` y `menu` como *side modules* (`-sSIDE_MODULE=1`), cargados con `dlopen` desde el sistema de archivos virtual. | Nombres finales confirmados en `kreedzcom/xash-cs-demo` |
| D6. Sincronizar el FS | Aviso a JS cuando el motor escribe `config.cfg`, para persistirlo en IndexedDB. | PR #2242 |

**Configuración del build** (dentro del *builder*): `emconfigure ./waf configure -T release` con destino emscripten, y luego `./waf build`.
**Archivos esperados:** `xash.js`, `xash.wasm`, `filesystem_stdio.wasm`, `libref_webgl2.wasm`.
✅ **Listo cuando:** C1 se cumple solo para el motor.

### Fase E — cs16-client a WASM (fork `client/`)
1. `emcmake cmake -S client -B out/client -DBUILD_SERVER=OFF -DBUILD_CLIENT=ON -DBUILD_MAINUI=ON -G Ninja`. El servidor no va en la web: ReGameDLL corre en xashds.
2. Ajustar CMake donde haga falta (`-fPIC`, `-sSIDE_MODULE=1`, nombre `client_emscripten_wasm32.wasm` / `menu_emscripten_wasm32.wasm`).
3. **Debe usar la misma emsdk** que el motor (ABI de los *side modules*).
4. ✅ **Listo cuando:** existen `cstrike/cl_dlls/client_emscripten_wasm32.wasm` y `menu_emscripten_wasm32.wasm`, y C1 se cumple completo.

### Fase F — Shell web mínimo (`web/`, Vite + TS)
1. Página con `<canvas>` y un botón **"Jugar"**: ese clic desbloquea el audio y el *Pointer Lock*.
2. Cargador de recursos (local, en esta ronda):
   - `tools/packAssets` arma `valve-core.pk3` y `cstrike-core.pk3` desde `assets/` (**solo local**);
   - Xash lee `.pk3` nativamente, así que se montan **sin descomprimir** en el FS virtual (menos RAM que extraer un ZIP);
   - se guardan en IndexedDB con versión (`?v=hash`).
3. Arranque: `-game cstrike -console -windowed` más los argumentos de prueba.
4. Bloqueo de teclas peligrosas (`Ctrl+W`): aviso `beforeunload` y pantalla completa.
5. ✅ **Listo cuando:** se cumple C2 (menú + consola en Chrome).

### Fase G — Servidor `xashds` en Docker (`server/`)
1. `build/Dockerfile.xashds`: compilar el **mismo fork** del motor como dedicado de 32 bits: `./waf configure -T release -d` y luego `./waf build install`. Es de 32 bits porque **AMXX es solo x86**.
2. Imagen runtime (`server/xashds/Dockerfile`, `linux/386`) con:
   - `cstrike/dlls/cs.so` ← ReGameDLL 5.30;
   - `cstrike/addons/metamod/` ← Metamod-FWGS (`linux_x86`);
   - `cstrike/addons/amxmodx/` ← AMXX 1.10 git5491 (base + cstrike);
   - `cstrike/addons/amxmodx/modules/reapi_amxx_i386.so` ← ReAPI 5.29;
   - `cstrike/addons/yapb/` ← YaPB 4.4 (pruebas).
3. `liblist.gam`: `gamedll_linux "addons/metamod/<lib de metamod-fwgs>"`. Metamod carga `dlls/cs.so` según su `config.ini`.
4. `plugins.ini` de Metamod: `amxmodx_mm_i386.so` y `yapb.so`.
5. Red: el puerto 27015/udp **no se publica**. Solo es visible dentro de la red de Docker (`zlnet`), donde lo ve el proxy.
6. Configs: `sv_lan 0`, `sv_allowdownload 0`, `sv_timeout 120` (tolera la pestaña en segundo plano durante las pruebas) y `mp_*` de ReGameDLL en `game.cfg`.
7. ✅ **Listo cuando:** se cumplen C3 y C4. Resultado esperado en ReAPI: *ReGameDLL API: OK* y *ReHLDS API: no disponible* (sin error fatal).

### Fase H — Proxy propio (`proxy/`, Go + Pion)
1. HTTP + WebSocket (`/signal`): intercambio de SDP y candidatos ICE.
2. Un **DataChannel no confiable y desordenado** (`ordered:false, maxRetransmits:0`): se comporta como UDP.
3. Por cada jugador, un socket UDP propio hacia `xashds:27015`. Así el servidor ve un "cliente" distinto por jugador.
4. Ganchos para el futuro, que en esta ronda quedan solo como *stubs*:
   - `validateToken()`: en la Ronda 2 acepta un token fijo de desarrollo;
   - límites por IP (conexiones y paquetes por segundo).
5. Logs: conexiones, bytes y paquetes por segundo por jugador (sirven para las mediciones).
6. ✅ **Listo cuando:** un cliente de prueba en Go/Node envía un paquete `getinfo` por WebRTC y recibe la respuesta de `xashds`.

### Fase I — Red en el navegador (`web/`)
1. `net/rtcTransport.ts`: conecta a `/signal` y abre el DataChannel.
2. Registra los *callbacks* del parche D3:
   - envío → `dataChannel.send()`;
   - recepción → cola de paquetes que el motor consume en cada *frame*.
3. Luego ejecuta `connect` contra la dirección "virtual" del servidor.
4. ✅ **Listo cuando:** se cumple C5.

### Fase J — Prueba integral y plugin `zl_test`
**Servidor** (`plugins/zl_test.sma`, AMXX + ReAPI):
- `RegisterHookChain(RG_CBasePlayer_Spawn, "onPlayerSpawnPost", true)` → vida 200 (regla modificada) y mensaje de chat.
- `register_message`/`message_begin` de un **mensaje propio** `ZLTest` con el nivel ficticio del jugador (`g_iLevel[id]`).

**Cliente** (fork `client/`):
- Registrar `ZLTest` en el HUD de cs16-client y dibujar `"Nivel: X"` en pantalla.

**Carga:** `yb add` hasta 31 bots y 15 minutos de partida (C7).

✅ **Listo cuando:** se cumplen C6 y C7.

### Fase K — Mediciones (`docs/s1_r2_mediciones.md`)
| Métrica | Cómo |
|---|---|
| Peso de la primera descarga (motor + cliente + `.pk3`) | Pestaña Network |
| RAM del navegador | Administrador de tareas de Chrome + `performance.memory` |
| FPS en `de_dust2` | `cl_showfps 1` |
| Ping y pérdida | `net_graph`, logs del proxy |
| CPU y RAM del servidor con 32 jugadores | `docker stats` |

### Fase L — Auditoría de tus plugins (en paralelo)
1. Script `tools/auditPlugins` que recorre tus `.sma` (**P5**) y lista:
   - hooks `RH_*` (no existen en xashds);
   - natives de ReAPI que dependen de ReHLDS;
   - módulos usados (`fakemeta`, `hamsandwich`, `sqlx`, etc.).
2. Resultado: una tabla **"funciona / hay que adaptar / no funciona"** por plugin.

---

## 7. Riesgos específicos de la Ronda 2 y plan B

| Riesgo | Señal | Plan B |
|---|---|---|
| emsdk 7.0.5 rompe el build del motor | Errores de enlace o `dlopen` | Bajar a la última emsdk estable que compile, y anotarla. |
| Los *side modules* no cargan (`dlopen`) | El motor no encuentra `client`/`menu` | Enlace estático del cliente en `xash.wasm` (más simple, pero hay que recompilar todo con cada cambio). |
| Metamod-FWGS + AMXX falla en xashds | Crash al iniciar o módulos sin cargar | Probar módulo por módulo. Si AMXX no anda, volver al Escenario 2A (ReHLDS) **sin tocar el cliente**. |
| ReAPI no inicializa ReGameDLL | `RG_*` no disponibles | Revisar la versión de ReGameDLL y la API. Como alternativa, hamsandwich para la prueba. |
| WebRTC no conecta en local | ICE falla | Probar con `localhost` y la IP de la LAN. Como respaldo, transporte WebSocket en el mismo proxy. |
| Timeout al cambiar de pestaña | Desconexión | `sv_timeout` alto (ya previsto) y luego la red en un *Worker*. |

---

## 8. Fuera del alcance de la Ronda 2

- VPS, dominio, HTTPS público, coturn y Cloudflare (se ve en la Ronda 3, después del Hito 0).
- Sitio en Astro, cuentas reales, MariaDB y la API.
- Reemplazar recursos de Valve, soporte móvil y UI en HTML.

---

## 9. Checklist para arrancar

- [ ] P1 — WSL2 + Ubuntu 24.04 instalados
- [ ] P2 — Docker Desktop instalado (backend WSL2)
- [ ] P3 — Cuenta u organización de GitHub para los forks
- [ ] P4 — Ruta de `valve/` y `cstrike/`
- [ ] P5 — Ruta de tus plugins `.sma` actuales
- [ ] Confirmar emsdk 7.0.5 como primer intento
