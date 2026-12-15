# cszm-web

**Counter-Strike-Zombies: Web**: mods de Counter-Strike 1.6 que se juegan desde el navegador, sin instalar nada.

- Motor: Xash3D FWGS compilado a WebAssembly, con el cliente de CS 1.6 (`cs16-client`).
- Servidores: xashds + ReGameDLL + Metamod + AMXX + ReAPI + YaPB, en Docker.
- Red: el navegador habla con el servidor por WebRTC a través de un proxy (Go + Pion) que reenvía a UDP.
- Página: inicio con apodo (Discord opcional), opciones, HUD, menús, chat y modales propios.

Varios servidores, cada uno con su mod, en el mismo proyecto: ver `docs/s4_r1_multiservidor.md`.

## Carpetas

| Carpeta | Qué hay |
|---|---|
| `web/` | página (Vite + TypeScript) |
| `proxy/` | proxy WebRTC ↔ UDP, login y API |
| `server/` | `base/`: imagen del servidor (motor + addons) y su `entrypoint.sh`; `docker-compose.yml` de desarrollo |
| `plugins/common/` | plugins AMXX e includes que usan todos los mods |
| `mods/<id>/` | cada mod: `mod.json`, `plugins/`, `overlay/` (configs) y `content/` (recursos propios) |
| `servers/servers.json` | lista de servidores (id, nombre, mod, cupo, mapa). Después de editarla: `python tools/gen_servers.py` |
| `build/`, `patches/`, `tools/` | build del motor y del cliente a WebAssembly, parches y utilidades |
| `content/` | archivos propios del juego (van al repositorio) |
| `docs/` | análisis, estado y decisiones de cada sesión |

`assets/` (recursos de Valve), `dist/` y `.work/` son locales y no van al repositorio.
