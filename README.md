# cszm-web

**Counter-Strike-Zombies: Web**: mods de Counter-Strike 1.6 que se juegan desde el navegador, sin instalar nada.

- Motor: Xash3D FWGS compilado a WebAssembly, con el cliente de CS 1.6 (`cs16-client`).
- Servidores: xashds + ReGameDLL + Metamod + AMXX + ReAPI + YaPB, en Docker.
- Red: el navegador habla con el servidor por WebRTC a través de un proxy (Go + Pion) que reenvía a UDP.
- Página: inicio con apodo (Discord opcional), opciones, HUD, menús, chat y modales propios.

Varios servidores, cada uno con su mod, en el mismo proyecto: ver `docs/s4_r1_multiservidor.md`.

Arrancar todo en tu PC y probar a mano: `docs/guia_local.md`. Ponerlo en un VPS: `docs/guia_produccion.md`.

## Carpetas

| Carpeta | Qué hay |
|---|---|
| `web/` | página (Vite + TypeScript) |
| `proxy/` | proxy WebRTC ↔ UDP, login y API |
| `server/` | `base/`: imagen del servidor (motor + addons) y su `entrypoint.sh`; `db/`: usuarios y migraciones de MariaDB; `web/`: Caddy y build de la página para producción; `docker-compose.yml` (desarrollo) y `docker-compose.prod.yml` (encima, en el VPS) |
| `plugins/common/` | plugins AMXX e includes que usan todos los mods |
| `mods/<id>/` | cada mod: `mod.json`, `plugins/`, `overlay/` (configs) y `content/` (recursos propios) |
| `servers/servers.json` | lista de servidores (id, nombre, mod, cupo, mapa). Después de editarla: `python tools/gen_servers.py` |
| `build/`, `patches/`, `tools/` | build del motor y del cliente a WebAssembly, parches y utilidades |
| `content/` | archivos propios del juego (van al repositorio) |
| `docs/` | análisis, estado y decisiones de cada sesión |

`assets/` (recursos de Valve), `dist/` y `.work/` son locales y no van al repositorio.
