# Sesión 4 · Ronda 1 — Varios servidores y varios mods (análisis)

Propuesta de estructura para pasar de "un servidor de pruebas" a **cszm-web** (Counter-Strike-Zombies: Web):
una página con un selector de servidores, cada uno con su mod, sus plugins, sus bots y sus recursos.

## 0. Conclusión corta

- **Sí, se pueden tener dos o más mods en el mismo proyecto**, y es barato *si todos son mods sobre la base de CS 1.6*
  (ReGameDLL + AMXX): comparten el motor WASM, el cliente (`client`/`menu` .so), la UI de la página y los paquetes
  base. Lo que cambia por mod son los plugins del servidor y un paquete de recursos propio.
- Un mod que necesite **otro cliente** (HUD o predicción de armas en C++, u otro juego base que no sea CS) también es
  posible, pero cuesta mucho más: otro build WASM del cliente, otro gamedir y más descarga. Hoy no hace falta: el HUD,
  los menús, el chat y los modales ya se dibujan en la página y el servidor los maneja por el canal `ZplUi`.
- Estructura propuesta: **mods** (qué se juega: plugins + configs + recursos) separados de **servidores** (una
  instancia de un mod: nombre, cupo, mapa, dónde corre). Un mod puede tener varios servidores.
- La red escala por **nodos**: cada máquina con servidores tiene su propio proxy WebRTC al lado de sus xashds. El
  sitio central (página, login, API, lista de servidores) es uno solo.
- "Jugar solo" en el navegador sin servidor **no es viable** (AMXX solo existe en x86 32 bits, no compila a WASM).
  Jugar solo = un servidor con bots, o más adelante salas privadas creadas a pedido.

## 1. Cómo está hoy (lo que hay que generalizar)

| Pieza | Hoy | Atado a un solo servidor por |
|---|---|---|
| Página | `main.ts` escribe `connect 10.27.0.1:27015` y baja todo lo del `manifest.json` | un solo manifest, sin elección de servidor |
| Proxy | `ZPL_GAME_SERVER=xashds:27015`, `POST /rtc` | un destino UDP fijo |
| Paquetes | `valve-core`, `cstrike-core`, `map-*`, `map-textures`, `cstrike-zpl` | un único paquete propio y una única lista de mapas |
| Servidor | una imagen `zpl-web/xashds` que compila **todos** `plugins/*.sma` | plugins de todos mezclados en una imagen |
| Configs | `server/overlay/cstrike/...` (plugins.ini, server.cfg, mapcycle) | un solo juego de configs |
| Baneos | `banid`/`addip` en la memoria/archivos de cada xashds | cada servidor tiene su lista |
| Bots | YaPB con un volumen `yapb-train` | compartido sin separar por servidor |

La dirección `10.27.0.1:27015` es ficticia (el canal WebRTC la reemplaza), así que **puede quedar igual para todos
los servidores**: lo que elige el destino real es el proxy, según el servidor que pidió la página.

## 2. ¿Dos o más mods en el mismo proyecto? Tres niveles

| Nivel | Qué cambia por mod | Cliente WASM | Costo | Ejemplos |
|---|---|---|---|---|
| **A. Mod sobre CS** (recomendado) | plugins AMXX, configs, recursos propios (modelos, sonidos, sprites, mapas) | el mismo para todos | bajo | zombies, clásico, deathrun, gungame, jailbreak |
| **B. Mod sobre CS con gamedir propio** | además puede pisar archivos base sin afectar a otros mods | el mismo, con `-game <mod>` | medio | solo si un mod reemplaza muchos archivos base |
| **C. Otro juego base** | otro game DLL y otro `client.so` | uno por juego | alto | algo que no sea CS (HLDM, juego propio) |

**Recomendación: nivel A para todo.** Motivos:

- ReGameDLL, el módulo `cstrike` de AMXX y YaPB esperan el gamedir `cstrike`. Con un gamedir propio (nivel B) hay que
  verificar cada uno y probablemente tocar código.
- Cada servidor manda solo sus propios archivos: si el mod zombi cambia `models/v_knife.mdl`, va en su paquete y el
  navegador lo monta **solo cuando entra a ese servidor**. Al salir, la página se recarga (`leaveToHome`), así que no
  quedan recursos de un mod mezclados con los de otro.
- La caché del navegador comparte lo pesado (`valve-core` + `cstrike-core`, ~96 MB) entre todos los servidores:
  cambiar de servidor baja solo el paquete del mod y los mapas que falten.

Límite de A: las armas nuevas hechas desde AMXX no tienen predicción en el cliente (igual que en cualquier servidor
de CS 1.6 con mods). Se ven bien con `v_`/`p_`/`w_` propios; lo que no se puede es lógica de arma nueva predicha
del lado del cliente sin tocar el `client.so`. Si algún día hace falta, ese mod pasa a ser un caso especial (cliente
con cambios, compilado una vez y compartido si no rompe a los demás).

## 3. Arquitectura propuesta

```
                         ┌───────────────── Sitio central ─────────────────┐
 Navegador ──HTTPS──────►│ página (web/)  ·  login Discord  ·  API          │
   │                     │ lista de servidores + estado  ·  base de datos  │
   │                     └──────────────────────────────────────────────────┘
   │  1) GET /api/servers  (nombre, mod, mapa, jugadores, nodo)
   │  2) baja paquetes base + paquete del mod + mapas de ese servidor
   │  3) POST https://<nodo>/rtc {server, ticket}
   ▼
 ┌──────────── Nodo (una máquina) ────────────┐
 │ proxy WebRTC ──UDP──► xashds "zm-1"  (mod zombie)  │
 │              ──UDP──► xashds "zm-2"  (mod zombie)  │
 │              ──UDP──► xashds "pub-1" (mod clasico) │
 └────────────────────────────────────────────┘
```

- **Un proxy por nodo, con varios destinos**: `/rtc` recibe el id del servidor y el proxy lo busca en su lista
  (`id -> host:puerto`, secreto propio). Ventaja: un solo puerto UDP de WebRTC por máquina y nada de latencia extra
  (el proxy está al lado del servidor).
- **Al principio todo vive en un solo nodo y el sitio central es el mismo proxy** (como hoy). La separación sitio /
  nodo se hace cuando haya una segunda máquina: el sitio entrega un **ticket** firmado y corto (cuenta, servidor,
  vencimiento de ~60 s) y el proxy del nodo lo valida con un secreto compartido. Así la cookie de sesión no tiene que
  viajar a otros dominios.
- **Estado de los servidores**: el proxy consulta cada xashds cada pocos segundos (consulta `info` de GoldSrc/Xash:
  mapa, jugadores, cupo) y el sitio lo muestra en el inicio. Un servidor que no responde aparece como "fuera de línea".

## 4. Estructura del repositorio propuesta

```
cszm-web/
├─ engine/                  # hoy: build/, patches/, tools/fetch_*, versions.env (sin cambios de fondo)
├─ web/                     # página: selector de servidores en el inicio
├─ proxy/                   # varios destinos, /api/servers, tickets
├─ server/
│  ├─ base/                 # imagen base: xashds + ReGameDLL + Metamod + AMXX + ReAPI + YaPB
│  │  ├─ Dockerfile
│  │  └─ entrypoint.sh
│  └─ compose/              # docker-compose de desarrollo (y luego uno por nodo)
├─ plugins/
│  └─ common/               # para todos los mods: zpl_web_compat, include/zpl_web_ui.inc, ...
├─ mods/
│  ├─ classic/              # mod de referencia: CS normal con la UI web (sirve de prueba)
│  │  ├─ mod.json           # id, nombre, descripción, mapas, plugins comunes que usa
│  │  ├─ plugins/*.sma      # plugins propios del mod
│  │  ├─ overlay/cstrike/   # plugins.ini, server.cfg, mapcycle.txt, configs de AMXX y de YaPB
│  │  └─ content/cstrike/   # recursos propios (models/, sound/, sprites/, gfx/, resource/)
│  └─ zombie/
│     └─ ...
├─ servers/
│  └─ servers.json          # instancias: qué mod, nombre visible, cupo, mapa inicial, nodo, visible o no
├─ assets/  dist/  .work/   # locales, ignorados (como hoy)
└─ docs/
```

Ejemplo de `servers.json`:

```json
[
  { "id": "zm-1",  "name": "Zombies #1", "mod": "zombie",  "node": "local", "maxPlayers": 32, "map": "zm_base", "visible": true },
  { "id": "pub-1", "name": "Clásico",    "mod": "classic", "node": "local", "maxPlayers": 20, "map": "de_dust2", "visible": true }
]
```

### 4.1 Imágenes de Docker por capas

- `cszm/xashds-base`: motor + addons + plugins comunes. Se reconstruye poco.
- `cszm/mod-<id>` (`FROM cszm/xashds-base`): compila **solo** los `.sma` de ese mod y copia su overlay. Un error de
  un plugin rompe solo ese mod, no todos.
- Cada servidor es un contenedor de la imagen de su mod con variables propias (puerto, nombre, cupo, mapa, secreto,
  volumen de YaPB **por servidor**). Dos servidores zombi usan la misma imagen.
- El `docker-compose.yml` de cada nodo se puede **generar** desde `servers.json` con un script, para no mantener la
  lista en dos lugares.

### 4.2 Paquetes de recursos

`tools/pack_assets.py` pasa a leer `mods/*/mod.json`:

- base compartida: `valve-core.pk3`, `cstrike-core.pk3`, `map-textures.pk3` (texturas de todos los mapas), `map-<x>.pk3`;
- por mod: `mod-<id>.pk3` con su `content/`;
- `manifest.json` con una entrada por mod: sus paquetes y sus mapas.

La página baja **base + paquete del mod + mapas del servidor elegido**. Mapas que se agreguen después al ciclo de un
servidor requieren que la página los conozca antes de entrar: hoy no hay descarga de mapas durante la partida (el
cliente los tiene todos desde el inicio). Con pocos mapas por servidor alcanza; con muchos, habrá que bajar el mapa
cuando el servidor lo cambie (pendiente para más adelante).

## 5. Cuentas, baneos y datos entre servidores

- **Login**: uno solo para todo el sitio (ya funciona así). La cuenta (`DISCORD_<id>`) es la misma en todos los servidores.
- **Baneos**: hoy cada xashds guarda los suyos. Para una comunidad con varios servidores conviene una **lista central**
  en la base: el proxy rechaza en `/rtc` (antes de abrir el canal) y el servidor sigue aplicando `banid`/`addip` como
  respaldo. Permite banear "de un servidor" o "de todos".
- **Base de datos** (todavía no existe): una sola base con tablas comunes (cuentas, baneos, admins) y tablas por mod
  (niveles, estadísticas del zombi, etc.). Los plugins no hablan directo con la base pública: lo hacen por el módulo
  SQL de AMXX contra la misma base o por la API, a decidir cuando se arme la primera tabla.
- **Admins**: por servidor o globales, guardados en la base, nunca a ids `GUEST_*` (sigue valiendo la regla de hoy).

## 6. Bots

- YaPB por servidor, con su configuración en `mods/<id>/overlay/.../yapb` y su volumen `yapb-train` propio (los mapas
  de cada mod son distintos).
- "Bots más inteligentes" depende del mod: en clásico alcanza con subir dificultad, personalidades y cupos; en zombis
  YaPB no sabe que hay zombis, hay que enseñárselo desde un plugin (cambiar equipos, armas, objetivos) o con las
  opciones de modo que traiga la versión de YaPB que usemos. Es trabajo de cada mod, no de la estructura.
- Los bots gastan CPU del servidor: el cupo (`yb_quota`, llenar hasta N y salir cuando entran humanos) se define por
  servidor en `servers.json` o en el `server.cfg` del mod.

## 7. Jugar con amigos o solo

| Opción | Cómo | Ventajas | Desventajas |
|---|---|---|---|
| Servidores fijos con bots | lo de esta propuesta | simple, sin costo extra | no es privado |
| "Invitar" a un servidor fijo | enlace `?server=zm-1` que lleva al mismo servidor | casi gratis | si está lleno no entran |
| Salas privadas a pedido | el sitio crea un contenedor del mod con contraseña y lo borra al vaciarse | privado, para jugar solo o en grupo | orquestador, límite de CPU por nodo, abuso |
| Servidor dentro del navegador | — | — | **no viable**: AMXX y sus módulos son x86 32 bits |

Recomendación: servidores fijos + enlace para invitar ahora; salas a pedido más adelante, cuando haya nodos de
producción y se sepa cuánto consume cada servidor.

## 8. Cambio de nombre a cszm-web

Qué toca, de más visible a más interno:

| Qué | Dónde | Riesgo |
|---|---|---|
| Repo de GitHub `zpl-web` → `cszm-web` | GitHub (redirige el remoto viejo) | bajo |
| Carpeta local | `D:\AMXX\Mi comunidad\Zombie Levels Web` | bajo, pero lo hacés vos con las sesiones cerradas |
| Título, README, textos de la página | `web/index.html`, `README.md`, docs nuevos | bajo |
| Proyecto de compose, imágenes, redes, volúmenes | `name: zpl-web`, `zpl-web/xashds`, `zplnet`, `zpl-wasm-build` | medio: hay que reconstruir; el volumen de YaPB se pierde salvo que se copie |
| Variables `ZPL_*`, cvar `sv_zpl_proxy_secret`, paquetes `pkt zplrealip` | proxy, entrypoint, motor | medio: requiere rebuild del motor y del servidor juntos |
| Funciones `zplWeb*`, `ZplUi`, `zpl_web_*.sma/inc` | motor, cliente, plugins | medio-alto: mucho código, sin beneficio para el jugador |
| Claves `zpl-*` del navegador | `localStorage` | sin migración, los jugadores pierden opciones y teclas |

Propuesta: **renombrar ya lo visible** (repo, README, títulos, compose, imágenes) y dejar los prefijos internos
(`ZPL_`, `zplWeb`, `ZplUi`, `zpl-*`) para una ronda aparte o dejarlos como están. "ZPL" pasa a ser el nombre del mod
zombi de la comunidad dentro de cszm-web, así que esos nombres internos siguen teniendo sentido. Si se renombran,
hacerlo todo junto, con la migración de `localStorage` en la página.

## 9. Ventajas y desventajas de la estructura

**Ventajas**
- Agregar un mod = una carpeta en `mods/`; agregar un servidor = una línea en `servers.json`.
- Un plugin roto afecta solo a su mod; la base se prueba una vez.
- Descarga compartida en caché; cambiar de servidor es rápido.
- Escala de una máquina a varias sin cambiar la página (solo la URL del nodo en la lista).

**Desventajas / riesgos**
- Más piezas que mantener: build por mod, lista de servidores, consultas de estado.
- Todos los mods comparten la versión del motor y del cliente: actualizar el motor es para todos a la vez.
- Recursos base de Valve: siguen siendo un bloqueo para publicar el sitio, con uno o con diez servidores. Los
  recursos propios de cada mod ayudan, pero `valve-core`/`cstrike-core` siguen siendo de Valve.
- Con varios servidores en una máquina hay que medir CPU (los bots son lo que más gasta) y ancho de banda del proxy.
- Baneos y admins centrales requieren la base de datos, que todavía no existe.

## 10. Plan por rondas (sugerido)

1. **Renombre visible** a cszm-web (repo, README, títulos, compose, imágenes).
2. **Reorganizar el repo**: `server/base`, `plugins/common`, `mods/classic` (lo de hoy pasa a ser el mod clásico de
   prueba), imagen por mod. Sin cambios para el jugador.
3. **Varios servidores en local**: `servers.json`, compose con dos servidores (dos mods), proxy con varios destinos,
   `/api/servers` con estado, selector en el inicio, enlace `?server=`.
4. **Paquetes por mod** en `pack_assets.py` y en la página.
5. **Mod zombi desde cero** en `mods/zombie` (plugins base, recursos propios, bots).
6. Base de datos: cuentas, baneos y admins centrales.
7. Producción: nodo real, tickets entre sitio y nodo, medición de carga.

## Ronda 1 — renombre visible, hecha (15/12/2026)

- Página: título, encabezado del inicio, título por defecto de los modales y del scoreboard: "Counter-Strike-Zombies: Web".
  La ventana emergente del login de Discord también.
- `README.md` nuevo; `web/package.json` y `.claude/launch.json`: `cszm-web`; módulo Go
  `github.com/axel-aguilar97/cszm-web/proxy` (no hay imports internos que dependan de él).
- Docker: proyecto `cszm-web`, imágenes `cszm-web/xashds:dev` y `cszm-web/proxy:dev`, red `gamenet`. La imagen de
  build se etiquetó `cszm-web/wasm-builder:7.0.5` y su caché se copió al volumen `cszm-wasm-build`, así que el comando
  de build pasa a ser:
  ```
  docker run --rm -v "$sRoot\.work\engine:/src/engine" -v "$sRoot\.work\client:/src/client" -v cszm-wasm-build:/build -v "$sRoot\dist\engine:/dist" -v "$sRoot\build:/scripts:ro" cszm-web/wasm-builder:7.0.5 bash /scripts/build-wasm.sh all
  ```
- Vistable de YaPB: copiada de `zpl-web_yapb-train` a `cszm-web_yapb-train` (el servidor la cargó sin recalcular).
- `hostname` del servidor de desarrollo: `cszm-web - DEV`.
- Sin cambiar a propósito: `ZPL_*`, `sv_zpl_proxy_secret`, `zplWeb*`, `ZplUi`, `zpl_web_*.sma/inc`, claves `zpl-*` del
  navegador, la caché `zpl-web-assets-` (cambiarla haría bajar otra vez ~100 MB a cada jugador) y los parches
  `0001-zpl-web.patch`.
- Probado: inicio con el nombre nuevo, entrar como invitado (`GUEST_1`), el MOTD muestra `CSZM-WEB - DEV`, sin errores
  en la consola; `tsc --noEmit`, `go vet` y `gofmt` limpios.
- Quedan del nombre viejo, para borrar cuando se confirme que todo anda: imágenes `zpl-web/*`, volúmenes
  `zpl-web_yapb-train` y `zpl-wasm-build`. Fuera del repositorio: el nombre del repo en GitHub y la carpeta local.
- Visto al probar: mientras se juega, la pestaña dice "Counter-Strike" (lo pone el motor con el nombre del juego).

## Ronda 2 — repositorio por mods, hecha (15/12/2026)

Decidido: el mod de pruebas se llama `dev` y la demo de la UI queda fuera de su `plugins.ini`.

| Antes | Ahora |
|---|---|
| `server/xashds/Dockerfile`, `entrypoint.sh` | `server/base/Dockerfile`, `server/base/entrypoint.sh` |
| `server/overlay/cstrike/liblist.gam`, `addons/metamod/plugins.ini` | `server/base/overlay/...` (iguales para todos los mods) |
| `server/overlay/cstrike/server.cfg`, `mapcycle.txt`, `addons/amxmodx/configs/` | `mods/dev/overlay/cstrike/...` |
| `plugins/*.sma`, `plugins/include/` | `plugins/common/*.sma`, `plugins/common/include/` |
| — | `mods/dev/mod.json`, `mods/dev/plugins/`, `mods/dev/content/` (vacías por ahora) |

**Imágenes** (un solo `server/base/Dockerfile`):
- target `base`: motor + ReGameDLL + Metamod + AMXX + ReAPI + YaPB + plugins comunes compilados. Los `.inc` de
  `plugins/common/include` se copian a `scripting/include` de AMXX: un mod los usa con `#include <zpl_web_ui>`.
- target `mod` con `--build-arg MOD=<id>`: base + `mods/<id>/overlay` + `mods/<id>/content` + los `.sma` de
  `mods/<id>/plugins` compilados (con `mods/<id>/plugins/include` para includes propios). Deja `ZPL_MOD=<id>`.
- Las capas de la base se reutilizan entre mods: construir `mod-dev` con la base en caché tarda segundos.
- Probado con un mod temporal `_prueba` con un plugin que incluye `zpl_web_ui`: compiló y quedó en `plugins/`.

**Instancia** (`server/docker-compose.yml`):
- Servicio `dev-1`, imagen `cszm-web/mod-dev:dev`. El proxy apunta a `dev-1:27015`.
- `ZPL_SERVER_NAME`, `ZPL_MAX_PLAYERS`, `ZPL_START_MAP` en vez del `command`. `entrypoint.sh` escribe
  `cstrike/instance.cfg` con el `hostname` y `server.cfg` del mod termina con `exec instance.cfg`, así el nombre de la
  instancia gana aunque el mod defina otro.
- Volumen de YaPB por servidor: `yapb-dev-1` (copiado del anterior; YaPB cargó la vistable sin recalcular).
- Borrados: la imagen `cszm-web/xashds:dev` y el volumen `cszm-web_yapb-train`.

**Probado:** el servidor arranca con `mod dev`, carga `zpl_web_compat` (la demo está compilada pero no cargada), entrar
como invitado (`GUEST_1`) por el proxy, MOTD con "CSZM-WEB - DEV", sin errores en la consola.

**Arreglo: bots por mod.** Entraban 9 bots aunque `server.cfg` decía `yb_quota 0` (ya pasaba antes de esta ronda):
el `yapb.cfg` que trae YaPB pone `yb_quota "9"` y se ejecuta después de `server.cfg`.
- Cada mod guarda solo los valores de YaPB que cambia en `mods/<id>/overlay/cstrike/addons/yapb/conf/mod_overrides.cfg`
  (`yb_cvar "valor"`, uno por línea). `entrypoint.sh` los aplica sobre `yapb.cfg` en cada arranque: reemplaza la línea
  de ese cvar o la agrega al final. Así no se copia el `yapb.cfg` entero al repo y una versión nueva de YaPB trae sus
  valores de fábrica para todo lo demás.
- `mods/dev`: `yb_quota "0"`; se sacó `yb_quota` de su `server.cfg`.
- Probado: el log dice "YaPB: 1 valores del mod aplicados a yapb.cfg", `yapb.cfg` queda con `yb_quota "0"` y no entra
  ningún bot.

## Ronda 3 — varios servidores en local, hecha (15/12/2026)

**Lista única: `servers/servers.json`** (`id`, `name`, `mod`, `maxPlayers`, `map`, `visible`).
- `python tools/gen_servers.py` genera `server/servers.compose.yml` (un servicio por servidor, la red `gamenet` y un
  volumen de YaPB por servidor); `server/docker-compose.yml` lo incluye (`include:`). Valida ids, que el mod exista,
  que el mapa esté en su `mod.json`, cupo 1–32 y que el nombre no tenga comillas, barras ni `;`.
  `--check` falla si el archivo generado quedó viejo.
- La imagen de cada mod la construye el primer servidor de ese mod; los demás la reutilizan (`pull_policy: never`).
- El id es también el nombre del servicio de Docker: el proxy lo usa como destino (`<id>:27015`).
- Hoy: `dev-1` (32 lugares) y `dev-2` (16), los dos del mod `dev`. `dev-2` arrancó con la vistable copiada de `dev-1`.
- `node` (en qué máquina corre) todavía no existe: todos los servidores van en el mismo `docker compose`.

**Proxy** (`proxy/servers.go`):
- Lee `servers.json` y el `name` de cada `mods/<id>/mod.json` (montados en solo lectura). Sin lista válida no arranca.
- `POST /rtc` recibe `server` con el id; uno desconocido da 404 "ese servidor no existe". `ZPL_GAME_SERVER` ya no existe.
- Cada 5 s consulta a cada servidor con "TSource Engine Query" (lo responde el motor, `sv_query.c`): nombre, mapa,
  jugadores, bots y cupo. Sin respuesta por 15 s figura fuera de línea.
- `GET /api/servers`: estado de los servidores visibles (`players` sin bots, `bots` aparte).
- Sigue siendo una partida por cuenta entre todos los servidores (entrar en otro cierra la anterior).

**Página** (`web/src/servers.ts`):
- El inicio muestra "Elegí un servidor": nombre, mod, mapa, jugadores/cupo (+ bots) o "Fuera de línea"; se actualiza
  cada 5 s mientras se está en el inicio.
- Servidor elegido: `?server=<id>` en la URL, si no el último usado (`zpl-server` en el navegador), si no el primero en
  línea. Al elegir, la URL cambia (al volver del juego sigue elegido). Un id que no existe muestra un aviso.
- "Jugar" solo se habilita con un servidor en línea elegido. Al iniciar sesión en partida se vuelve a entrar al mismo.
- "Invitar amigos" copia el enlace `…/?server=<id>`.

**Probado:** `/api/servers` con los dos en línea; entrar a `dev-2` (el proxy registra `canal abierto -> dev-2`, la
lista muestra 1/16, el MOTD "CSZM-WEB - DEV 2"); salir al inicio con `dev-2` todavía elegido; `dev-2` apagado aparece
"Fuera de línea" con "Jugar" deshabilitado y vuelve solo al prenderlo; `?server=nope` avisa y elige el primero; sin
errores en la consola. `tsc`, `go vet` y `gofmt` limpios.

**Pendiente para la ronda 4:** todos los servidores bajan los mismos paquetes; el paquete propio de cada mod todavía no
se usa.

## Ronda 4 — paquetes por mod, hecha (15/12/2026)

**`tools/pack_assets.py`** (sin argumentos empaqueta lo de todos los mods; los argumentos son mapas extra):
- Base para todos: `valve-core`, `cstrike-core`, `map-textures` (texturas de los mapas de todos los mods) y
  `cstrike-zpl` (archivos propios comunes, `content/`).
- Un `map-<nombre>.pk3` por mapa de algún `mods/<id>/mod.json`. Avisa si el `mapcycle.txt` de un mod nombra mapas que
  no están en su `mod.json` (esos no se empaquetan: el jugador no los tendría).
- `mod-<id>.pk3` con `mods/<id>/content/cstrike/` (sin `.gitkeep`). Un mod sin recursos propios no tiene pk3.
- `manifest.json`: `valve`, `cstrike` (base), `maps` (`{nombre: pk3}`), `mods` (`{id: {packs, maps}}`), `loose`.
- Borra de `dist/packs` los `map-*`/`mod-*` que ya no corresponden.
- **Prioridad:** el motor monta los .pk3 de cada carpeta en orden alfabético y gana el último
  (`filesystem/searchpath.c`): `mod-<id>.pk3` pisa a `cstrike-core.pk3` y a `map-*.pk3`. Un mod puede reemplazar un
  modelo, sonido o sprite original poniendo el archivo con la misma ruta en su `content/cstrike/`.
- **Arreglo (ya pasaba antes):** los archivos armados en memoria (cfg filtrados y .wad recortados) se guardaban con la
  hora actual, así que `valve-core`, `cstrike-core` y `map-textures` cambiaban de hash en cada empaquetado y cada
  jugador volvía a bajar ~92 MB. Ahora llevan fecha fija: empaquetar dos veces da los mismos hashes.

**Página:**
- Baja la base + `mod-<id>.pk3` del mod del servidor elegido (si tiene) + los mapas de ese mod. Si el manifest no tiene
  ese mod o un mapa, avisa que falta correr `tools/pack_assets.py`.
- La limpieza de la caché conserva los paquetes de **todos** los mods del manifest: cambiar de servidor no borra ni
  vuelve a bajar lo de otro mod.
- El servidor ya tenía los recursos del mod (la imagen copia `mods/<id>/content/`, ronda 2): servidor y jugador ven
  los mismos archivos.

**Probado:** con un `.cfg` temporal en `mods/dev/content/cstrike/`: se armó `mod-dev.pk3`, la página lo bajó al
entrar a `dev-1` (`/packs/mod-dev.pk3`), el motor lo montó y `exec prueba_mod.cfg` escribió su mensaje en la consola.
Sin el archivo, el empaquetado borró `mod-dev.pk3` y el mod quedó con `packs: []`. Empaquetar dos veces seguidas dio
los mismos hashes. `tsc` limpio.

**Pendiente:** bajar un mapa cuando el servidor cambia a uno que el jugador no tiene (hoy se bajan todos los del mod
al entrar); con muchos mapas por mod conviene hacerlo a pedido.

## Limpieza: nombres internos zpl → cszm y arreglos chicos (15/12/2026)

Se renombró todo lo interno (cambia lo decidido en la sección 8): `ZPL`→`CSZM`, `Zpl`→`Cszm`, `zpl`→`cszm`, y los
textos "ZPL Web" → "cszm-web". Los docs de sesiones anteriores y `prmopts/` quedan como estaban (son historia).

| Antes | Ahora |
|---|---|
| variables `ZPL_*` (proxy, compose, entrypoint, `server/.env`) | `CSZM_*` |
| cvar `sv_zpl_proxy_secret`, paquetes `zplrealip` / `zpldrop` | `sv_cszm_proxy_secret`, `cszmrealip` / `cszmdrop` |
| motor y cliente: `zplWeb*`, `zplUi*`, `ZplUi`, `Module.zplNet`, `sv_zplweb.c`, `zpl_web.c`, `zpl_web_ui.cpp` | `cszmWeb*`, `cszmUi*`, `CszmUi`, `Module.cszmNet`, `sv_cszmweb.c`, `cszm_web.c`, `cszm_web_ui.cpp` |
| parches `patches/**/0001-zpl-web.patch` | `0001-cszm-web.patch` |
| plugins `zpl_web_compat`, `zpl_web_ui_demo`, include `zpl_web_ui.inc`, cvar `zpl_web_disconnect_compat` | `cszm_web_*` |
| página: claves `zpl-*`, caché `zpl-web-assets-*`, canal `zpl-auth`, `zpl` en DevTools (`?dev`) | `cszm-*`, `cszm-web-assets-*`, `cszm-auth`, `cszm` |
| cookies `zpl_session`, `zpl_oauth_*` | `cszm_*`: hay que volver a iniciar sesión una vez |
| rutas `/opt/zpl`, `/var/lib/zpl` en la imagen; usuario y binario `zpl-proxy` | `/opt/cszm`, `/var/lib/cszm`, `cszm-proxy` |
| `cstrike-zpl.pk3` | `cstrike-cszm.pk3` |

- `web/src/migrate.ts` pasa una vez las claves `zpl-*` guardadas a `cszm-*` (opciones, teclas, apodo, servidor) y borra
  la caché vieja: los recursos se vuelven a bajar una vez. Borrarlo más adelante.
- `pack_assets.py` ahora borra de `dist/packs` cualquier `.pk3` que no esté en el manifest (antes solo `map-*`/`mod-*`).

Arreglos:
- La página cierra el canal si el motor falla al iniciar (antes el proxy guardaba el lugar hasta 2 minutos).
- El proxy rechaza cookies de cuentas de prueba (`DEV_*`) si `CSZM_AUTH_DEV` no está prendido.
- `versions.env` apuntaba a `docs/versiones.md`, que no existe: el motivo de un cambio de versión va en el commit.
- `.gitattributes`: `build/Dockerfile.wasm` se tomaba como binario por la regla `*.wasm` (sin diff en git).

## Ronda 6 — base de datos, hecha (15/12/2026)

Decisión: **MariaDB única + SQL de AMXX en los plugins + proxy para cuentas y baneos al conectar.** AMXX no habla HTTP
sin módulos de terceros (y tendrían que existir para Linux 32 bits); el módulo `mysql` viene con AMXX y las consultas
en hilo no frenan el servidor. El proxy igual necesita la base para frenar baneados antes de abrir el canal. Los
plugins oficiales de AMXX (admin, bans, etc.) **no** se usan: los plugins se hacen propios desde cero.

**Servicio `db`** (`server/docker-compose.yml`): `mariadb:11.8`, volumen `db-data`, sin puertos publicados, fechas en
UTC. Usuarios (`server/db/init/01-users.sh`, solo al crear el volumen):
- `cszm_proxy`: dueño del esquema; el proxy aplica las migraciones al arrancar.
- `cszm_game`: servidores; `SELECT/INSERT/UPDATE/DELETE`, sin `CREATE/ALTER/DROP` (probado: la base rechaza el CREATE).
- Contraseñas en `server/.env` (`CSZM_DB_ROOT_PASSWORD`, `CSZM_DB_PROXY_PASSWORD`, `CSZM_DB_GAME_PASSWORD`; solo
  letras, números, `-` y `_`). Sin ellas se usan las de desarrollo, que el proxy rechaza fuera de localhost. La de
  root no es aleatoria a propósito: MariaDB imprime la aleatoria en el log.
- Cambiarlas después de creado el volumen: `ALTER USER` dentro de la base (el script de usuarios no vuelve a correr).

**Esquema** (`server/db/migrations/001_base.sql`): `accounts` (solo `DISCORD_*`/`DEV_*`: un invitado nunca está),
`admins` (cuenta + servidor o todos + permisos en texto libre para los plugins), `bans` (cuenta, o IP para invitados;
por servidor o global; vencimiento; desbaneo guarda historial), `sanctions_log` (kicks, bans y demás, lo escriben los
plugins). Migraciones: `server/db/migrations/NNN_*.sql` (común) y `mods/<id>/sql/NNN_*.sql` (tablas de cada mod, con
su prefijo). Se anotan en `schema_migrations`; una aplicada no se edita, se agrega otra.

**Proxy** (`proxy/db.go`):
- Login (Discord o de prueba) → crea o actualiza la cuenta. Al entrar a un servidor → `last_seen_at`.
- `/rtc`: baneo vigente para ese servidor (o global) → 403 con el motivo y el vencimiento, que la página muestra tal
  cual ("No se pudo entrar: Estás baneado de este servidor. Motivo: ... Es permanente."). Si la base no responde, deja
  entrar (los plugins siguen aplicando lo suyo).
- Por pedido: el baneo por IP aplica a **invitados**; una cuenta de Discord se banea por cuenta.

**Servidores**: cada uno recibe `CSZM_SERVER_ID` y el usuario `cszm_game`; `entrypoint.sh` los escribe en
`addons/amxmodx/configs/cszm_server.ini` (permisos 600, la contraseña no pasa por cvars ni por el log).
`plugins/common/include/cszm_db.inc` para los plugins propios: `cszmDbTuple()`, `cszmServerId()`, `cszmGetAccount()`,
`cszmIsGuest()`. El **autologin** ya existe: quien entra con Discord llega al servidor con authid `DISCORD_<id>`
(firmado por el proxy); un invitado es `GUEST_<n>` y no se le guarda progreso.

**Probado:** usuarios y migración creados; plugin de prueba en `dev-1` leyó la base con `cszm_game` y no pudo crear
tablas; login de prueba guardó la cuenta; baneo global a la cuenta → 403 con el texto; desbaneado → pasa; baneo por IP
de invitado solo en `dev-1` → la página mostró el motivo y el mismo invitado entró a `dev-2`; con el login de prueba
apagado la cookie `DEV_` dejó de valer. Datos y plugin de prueba borrados. `tsc`, `gofmt` y `go vet` limpios.

**Pendiente (para las sesiones de plugins):** los plugins propios de admins, baneos en partida, expulsiones y registro;
un panel web para admins/baneos queda para más adelante. Nota: `mods/dev` todavía carga plugins oficiales de AMXX
(`menufront`, `cmdmenu`, `plmenu`, ...) en su `plugins.ini`: se reemplazan en la ronda 5.

## Ronda 7 — producción, preparada y probada en local (15/12/2026)

Sin VPS contratado todavía: todo lo necesario para desplegar quedó listo y se probó en local con el mismo compose.
Paso a paso para el VPS: `docs/guia_produccion.md`.

**Un solo nodo al principio.** Página, proxy, base y servidores en el mismo VPS. Los "tickets entre sitio y nodo"
del plan quedan para cuando haya un segundo nodo: con uno solo no hacen falta (el proxy ya es el que autentica).

**Acceso al sitio** (`proxy/access.go`, `CSZM_SITE_ACCESS`):
- `public` (default en local), `accounts` (cualquiera con sesión) o `allowlist` (solo cuentas de la tabla
  `site_access`, `002_site_access.sql`). En producción el default es `allowlist`; `public` en un sitio no local se
  niega a arrancar salvo `CSZM_ALLOW_PUBLIC=1` (para cuando los recursos sean todos propios).
- El inicio se ve igual; sin acceso, "Jugar" queda deshabilitado con el motivo, `/packs/*` responde 403 (Caddy le
  pregunta al proxy con `forward_auth` a `/auth/access`) y `/rtc` también. `/auth/me` informa `access`.

**Página en producción** (`server/web/`): imagen con el build de Vite (`npm run build` → `out/web`, sin copiar `dist/`)
y **Caddy** con HTTPS automático. `/engine` y `/packs` se sirven desde `dist/` del host (los `.pk3` nunca entran en una
imagen). Encabezados de seguridad, caché larga para `/assets/*`.

**`server/docker-compose.prod.yml`** (encima del de desarrollo): agrega `web`; el proxy pasa a publicar solo
`8443/udp` (el 8080 queda interno), sin login de prueba, `CSZM_TRUST_FORWARDED=1` (la IP del jugador sale de
`X-Forwarded-For`, solo si el pedido viene de la red privada de Docker; Caddy descarta el que mande el cliente).
Todos los secretos son obligatorios (`:?`): sin ellos no arranca.

**Respaldos:** `tools/backup_db.sh` (`mariadb-dump` comprimido en `backups/`, guarda 14; cron diario en la guía;
`backups/` está en `.gitignore`).

**Probado en local** (proyecto aparte `cszm-prodtest`, borrado después): migraciones 001 y 002; página y `/engine`
200; `/packs` sin sesión 403 con el texto, con sesión fuera de la lista 403, en la lista 200; 8080 cerrado afuera; un
`X-Forwarded-For` falso no cambia nada; partida completa por Caddy con una cuenta de la lista (entró como
`DISCORD_...` y quedó `last_seen_at`); respaldo con las 6 tablas. HTTPS: Caddy sirvió `https://localhost` con su
certificado local (el navegador integrado no lo acepta, por eso la partida se probó por HTTP); en el VPS el
certificado es de Let's Encrypt.

**Medición de carga** (Ryzen 5 5600X, 1 núcleo = 100%):

| Qué | CPU | Memoria |
|---|---|---|
| servidor con 16 bots jugando (sin hibernar) | ~27% promedio, 32% pico | ~270 MB |
| servidor con 1 jugador, sin bots | ~12% | ~300 MB |
| proxy (1 jugador) | ~4% | ~10 MB |
| base | ~2% | ~100 MB |
| Caddy | ~0% | ~22 MB |

Un vCPU de VPS rinde menos que un núcleo de este Ryzen (calcular ~el doble): un servidor con 16 bots ≈ medio vCPU.
**2 vCPU / 4 GB alcanzan para 2–3 servidores con bots** más proxy, base y Caddy; servidores sin bots consumen bastante
menos. Nota: xashds **hiberna** si solo hay bots (`sv_hibernate_when_empty 1`): con el servidor vacío los bots no
gastan CPU. Medir de nuevo en el VPS con jugadores reales.

**Pendiente:** contratar el VPS y el dominio y seguir `docs/guia_produccion.md`; protección DDoS (preguntar al
proveedor por filtrado UDP); tickets entre sitio y nodos cuando haya más de una máquina.

## Ronda 5 — pendiente para otra sesión (pedidos del usuario, 15/12/2026)

Se saltea por ahora (se hacen primero las rondas 6 y 7). Cuando se arme, tener en cuenta:
- **Bots configurables por mod, y opcionales.** Si se usa YaPB, todo tiene que poder cambiarse fácil desde cada mod
  (no solo `yb_quota`: dificultad, personalidades, armas, comportamiento, chat, etc.). Va a haber servidores **sin
  bots**: un mod (o un servidor) tiene que poder no cargar YaPB en absoluto, no solo dejarlo con cupo 0.
- **Plugins globales para todos los servidores**: algunas herramientas que trae AMXX (no todas; el usuario va a decir
  cuáles en esa sesión). Van en `plugins/common/` o como plugins de AMXX activados desde la base, con la opción de
  que un mod los desactive.
- El mod zombie (ZPL) se arma desde cero en `mods/zombie`.

## 11. Preguntas abiertas

- ¿El mod "clásico" queda como servidor real o solo como mod de prueba interno?
- ¿Los servidores de producción van a estar en una sola máquina al principio, o en varias desde el arranque?
- ¿Baneos por servidor o globales desde el comienzo?
