# Sesión 3 — Optimizaciones de rendimiento y código

Hecho el 15/12/2026. Análisis de todo el proyecto (página, cliente, motor, build, paquetes, proxy y servidor) y los arreglos que salieron de él.

## Resumen

| Qué | Antes | Ahora |
|---|---|---|
| Descarga total del juego | ~232 MB | ~103 MB |
| Paquetes (`dist/packs`) | 198 MB | 94 MB |
| `engine/cstrike/extras.pk3` | 24,4 MB, sin comprimir | 0,7 MB |
| Caché del navegador tras reempaquetar | se sumaban ~200 MB por versión (llegó a 394 MB) | solo la versión actual (~98 MB) |
| Archivos del motor en cada carga | se volvían a pedir (~28 MB) | salen de la caché |
| Vistable de YaPB | se recalculaba en cada arranque (~5 min) | se guarda en un volumen |

## 1. Proxy: contador de sesiones (bug)

- **Qué pasaba:** con una oferta inválida en `POST /rtc`, `pc.Close()` dispara `OnConnectionStateChange(Closed)` y la sesión se cerraba dos veces: el contador `g_iSessionCount` quedaba negativo (probado: −3 con tres pedidos). Cualquiera podía así saltar `ZPL_MAX_SESSIONS`.
- **Además:** una oferta inválida desde una cuenta logueada cerraba la partida que esa cuenta ya tenía abierta (la cuenta se registraba antes de negociar).
- **Arreglo (`proxy/main.go`):** `createSession` es dueña del cupo y del lugar de invitado y los libera una sola vez (`closeSession`), también si falla la negociación. La cuenta se registra recién cuando la negociación salió bien.
- **Probado:** tres ofertas inválidas dejan `activas: 0`; entrar al juego sigue funcionando.

## 2. Caché del navegador y barra de descarga

- **Versiones viejas:** `pruneCache` (`web/src/assetCache.ts`) borra, después de bajar todo, lo que no está en los manifests actuales.
- **Motor con hash:** `build/build-wasm.sh` escribe `dist/engine/manifest.json` (tamaño y hash de cada archivo). La página pide `/engine/<archivo>?v=<hash>`, guarda los `.so` y `.pk3` del motor en la caché y versiona `xash.js`/`xash.wasm`. Si se recompila el motor, el manifest cambia solo.
  - Para rehacer solo el manifest (y el recorte de `extras.pk3`): `build-wasm.sh finish`.
- **Barra de descarga:** los archivos del motor entraban con tamaño 0 y se veía "224.9 / 197.4 MB". Ahora todos los tamaños salen de los manifests.
- **Memoria al descargar:** cada archivo se escribe directo en un buffer del tamaño anunciado (antes: trozos + copia, el doble de memoria por un momento).

## 3. Paquetes más chicos

- **Texturas por mapa (`tools/pack_assets.py`):** lee cada `.bsp` pedido (lista `wad` del worldspawn y texturas que no vienen dentro) y arma `map-textures.pk3` con `.wad` recortados, con el mismo nombre que el original. de_dust2: `halflife.wad` 36,2 MB → 20 KB (8 texturas), `cs_dust.wad` 1,0 → 0,7 MB. Los `.wad` de otros mapas ya no se empaquetan. Al agregar un mapa a la lista se regeneran solos.
  - Quedan completos los que no son de mapas: `decals`, `cached`, `gfx`, `fonts`, `spraypaint`, `tempdecal`.
- **Sonidos de Half-Life:** fuera los de personajes (scientist, barney, hgrunt, aliens, tren…), 32 MB. Se quedan `vox/` y `fvox/` (los usan plugins con `spk`).
- **`extras.pk3` de cs16-client:** se reescribe comprimido y sin mapas y sonidos de entrenamiento, chatter de bots (el servidor no lo tiene: YaPB usa la radio) ni `addons/` de servidor.
- **Probado:** de_dust2 se ve completo (paredes, piso, cielo, modelos) y el log no muestra texturas faltantes.

## 4. Vistable de YaPB persistente

- YaPB guarda en `addons/yapb/data/train` la vistable, la matriz de distancias y la experiencia de cada mapa. `entrypoint.sh` rearma `cstrike/` en cada arranque y eso se perdía.
- Ahora `data/train` es un enlace a `/var/lib/cszm/yapb-train`, un volumen de Docker (`yapb-train` en `docker-compose.yml`). La primera vez se copia lo que trae YaPB sin pisar nada.
- **Probado:** con `docker compose up --force-recreate` no aparece ningún "Rebuilding vistable".
- Para empezar de cero: `docker volume rm cszm-web_yapb-dev-1` (con el servidor parado).

## 5. Motor con `MAIN_MODULE=2`

- **Antes:** `-sMAIN_MODULE=1` exportaba toda la librería de C (y de C++) por si algún side module la necesitaba.
- **Ahora:** `-sMAIN_MODULE=2` con `-sEXPORTED_FUNCTIONS=@engine/platform/emscripten/cszm_main_exports.txt` (en el parche del motor): solo lo que importan los side modules (131 símbolos) y lo que llama la página.
- **Resultado:** `xash.wasm` 5,9 → 4,0 MB y `xash.js` 575 → 319 KB.
- **La lista la arma `tools/main_exports.py`** leyendo los imports de los `.so` de `dist/engine`:
  - `python tools/main_exports.py write`: la rehace (después hay que recompilar el motor).
  - `python tools/main_exports.py check`: avisa si a algún side module le falta un símbolo. Correrlo después de recompilar el cliente: si falta algo, el `.so` no carga ("failed to instantiate wasm") y el juego queda en "Entrando al servidor…".
  - `__stack_pointer` va en la lista: lo comparten todos los side modules y con `MAIN_MODULE=2` Emscripten no lo exporta solo (`-Wl,--export` no alcanza: el optimizador lo saca).
- **Rendimiento:** sin diferencia medible. Con el panel de pruebas el tiempo de trabajo por cuadro dio 1,5–3,1 ms con el build anterior y 1,9–2,8 ms con el nuevo, alternando los dos; la variación es de la escena.

## 6. Errores que afectan el juego

| Qué | Estado |
|---|---|
| **Menús de radio (Z/X/C) no se veían** ([cs16-client #87](https://github.com/FWGS/cs16-client/issues/87)): la variable `_extended_menus` (1 por defecto) los reemplazaba por menús táctiles (`exec touch/radioa.cfg`) | Corregido: en web vale 0 por defecto (`cl_dll/menu.cpp`). Probado: Z muestra el menú y "1" manda "Cover Me!" |
| Chat superpuesto con `client_print_color` ([xash3d-fwgs #2771](https://github.com/FWGS/xash3d-fwgs/issues/2771)) y espectadores fuera de la tabla ([cs16-client #341](https://github.com/FWGS/cs16-client/issues/341)) | Ya no aplican: chat y tabla los dibuja la página |
| Líneas de chat arriba a la izquierda | Solo con `?dev` (notificaciones de la consola del motor); sin `?dev` no aparecen |
| `Error: Decal has invalid texture!` en el log | Ya aparecía antes; sin efecto visible |
| FPS trabado a 90 al cambiar de vista tras morir ([xash3d-fwgs #2838](https://github.com/FWGS/xash3d-fwgs/issues/2838)) | Sin verificar: el panel de pruebas dibuja ~1,5 cuadros/s y no permite medir FPS reales |

## 7. Rendimiento medido

- **Servidor (xashds):** ~20% de un núcleo con 14 bots y un jugador; 254 MB de RAM. **Proxy:** ~4% y 10 MB.
- **Navegador:** 1,5–3 ms de trabajo por cuadro (motor + cliente) en esta PC; sin paquetes perdidos (`cszm.stats()`).
- **Audio:** SDL usa un búfer de 1024 muestras (23 ms) en el hilo principal y el motor mezcla por adelantado: solo se cortaría con cuadros de más de ~100 ms. Pasarlo a `AudioWorklet` queda para cuando se pruebe una PC modesta.

## 8. Producción: secretos, logs y descarga del motor (15/12/2026)

Análisis de todo el proyecto después de las rondas 4 a 7 (paquetes por mod, varios servidores, base de datos,
producción). Juego, página, puente cliente → página, proxy y base no necesitaban optimización: la página pesa 24 KB
comprimida, el puente solo manda lo que cambió, los servidores vacíos usan 0,2% de CPU, la base tiene índices y los
plugins consultan en hilo aparte. Lo que se cambió:

| Qué | Antes | Ahora |
|---|---|---|
| Secreto proxy ↔ servidor y rcon | En la línea de comandos de xashds: cualquier usuario del VPS los veía con `ps` | `server/base/entrypoint.sh` los escribe en `cstrike/cszm_secrets.cfg` (permisos 600) y el servidor arranca con `+exec cszm_secrets.cfg`. Probado: la línea de comandos ya no los tiene y la IP real por proxy sigue andando |
| Logs de Docker | Sin tope: en un VPS el driver por defecto (`json-file`) crece sin límite | Driver `local`, 5 archivos de 20 MB comprimidos, en todos los servicios (proxy, base, web y los servidores que genera `tools/gen_servers.py`) |
| Descarga del motor en producción | Caddy no comprimía los `.so` (1,6 MB enteros) y comprimía `xash.wasm` en cada pedido | `build-wasm.sh` arma copias `.br`/`.gz` (fuera del manifest) y Caddy las sirve con `precompressed`: 5,9 → 1,6 MB con brotli. La imagen del builder suma `brotli` en una capa al final |
| Caché del motor | `no-cache`: dos revalidaciones en cada carga | Con `?v=<hash>` (siempre, desde la página): `max-age` de un año e `immutable`. Sin `?v=`, `no-cache` |

Probado con la imagen `web` en local: `Content-Encoding: br`, `Vary: Accept-Encoding`, el contenido descomprimido
coincide con el archivo (mismo hash) y el juego entra y juega en `dev-1`.

## Pendiente (sugerido, en orden)

| Qué | Por qué |
|---|---|
| Servidor de archivos de producción | brotli para `.wasm`/`.js` y caché permanente para lo que lleva `?v=` |
| ASYNCIFY → JSPI | código más chico y rápido; ver antes qué navegadores lo soportan |
| Ajustes menores de la página | binds leídos de localStorage en cada tecla, `teamTone` repetida, barra de progreso animando `width` |
| Carga diferida de recursos | cambio grande; después de lo anterior |
| Pruebas en Edge, Firefox, PC modesta y notebook de 60 Hz | siguen pendientes; ahí también se mide #2838 (FPS al morir) y el audio |
