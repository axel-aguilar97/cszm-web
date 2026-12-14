# Zombie Levels Web — Sesión 1 · Ronda 1 — Herramientas

> Investigación hecha el 13/12/2026 sobre el estado real de cada repositorio. En esta ronda solo se elige el stack, sin armar nada todavía.

---

## 0. Hallazgos que cambian el plan

1. **El port web "oficial de la comunidad" desapareció.** `yohimik/webxash3d-fwgs`, la base de casi todos los ports de CS 1.6 al navegador, **ya no existe** (GitHub devuelve 404). Además:
   - en npm, `xash3d-fwgs@1.2.2` está **deprecado** ("will be removed");
   - en npm, `cs16-client` y `hlsdk-portable` fueron **despublicados** (08/09/2026).

   No se sabe el motivo. **Consecuencia:** no podemos depender de un paquete de terceros. Tenemos que ser dueños de toda la compilación a WebAssembly (motor y cliente).
2. **FWGS (el motor oficial) no mantiene el port web.** En su tabla de ports, Emscripten figura como *"Old Engine"*. Los PRs de soporte web (#2198 de yohimik y #2242 de ololoken) se cerraron **sin mergear**. Esos PRs y forks activos como `kreedzcom/xash-cs-demo` sirven como **referencia de parches**.
3. **Corrección a mi respuesta anterior:** cs16-client **sí tiene licencia**: GPL-2.0 o posterior, con una excepción que permite enlazarlo con el motor. Xash3D FWGS es GPL-3.0. ReGameDLL_CS y ReHLDS son MIT.
4. **El cliente web ya demostró que puede conectarse a servidores GoldSrc reales** (ReHLDS + ReUnion) a través de un proxy WebRTC↔UDP (`bordeux/webxash3d-proxy`). Esto nos deja usar **AMX Mod X en el servidor**, que es donde está tu experiencia.

---

## 1. Arquitectura propuesta

```
 NAVEGADOR (jugador)                          VPS LINUX (tu servidor)
┌───────────────────────────────┐            ┌──────────────────────────────────────┐
│ Sitio web (Astro + TS)         │            │ Caddy  (HTTPS / WSS, certificados)     │
│  └─ Página del juego           │  WSS       │   │                                   │
│      ├─ xash.wasm (motor)      │◄──────────►│ Proxy WebRTC↔UDP (Rust)                │
│      ├─ client.wasm (cs16)     │  WebRTC    │   │  UDP local                        │
│      ├─ menu.wasm (mainui)     │◄══════════►│ ReHLDS 3.15 + ReUnion                 │
│      └─ Loader de recursos     │ DataChannel│   ├─ ReGameDLL_CS 5.30 (reglas)       │
│         (pk3 + IndexedDB)      │            │   ├─ Metamod-R 1.3                    │
└──────────────┬────────────────┘            │   ├─ AMX Mod X + ReAPI (tu mod)       │
               │ HTTPS (CDN)                  │   └─ MariaDB (niveles, cuentas)        │
┌──────────────▼────────────────┐            │ coturn (TURN, para NAT estrictos)      │
│ Cloudflare R2 + CDN            │            └──────────────────────────────────────┘
│ (mapas, modelos, sonidos .pk3) │
└───────────────────────────────┘
```

**Principio rector:** el **servidor manda** (reglas, daño, dinero, niveles). El **cliente web lo controlamos nosotros** (HUD, menús, predicción), cosa que en el CS de Steam es imposible.

---

## 2. Lista de herramientas

### 2.1 Juego: cliente (lo que ve el jugador)

| Herramienta | Versión / estado | Para qué | Decisión |
|---|---|---|---|
| **FWGS/xash3d-fwgs** | Activo (push 12/2026), GPL-3.0 | Motor compilado a WASM: render WebGL2, sonido, red, sistema de archivos. | ✅ **Usar**, en un **fork propio** con los parches de Emscripten. |
| **FWGS/cs16-client** | Activo (push 12/2026), GPL-2.0+ | `client.wasm`: HUD, armas del cliente, predicción, efectos. | ✅ **Usar**, en un **fork propio**. Es la base del cliente del mod. |
| **FWGS/mainui_cpp** | Submódulo de cs16-client | Menú principal del motor. | ⚠️ Mantener al mínimo y **reemplazar por menús HTML** del sitio. |
| **Emscripten SDK** | 7.0.x (fijar la versión exacta) | Compilador C/C++ → WASM. | ✅ Obligatorio. Motor y cliente **deben compilarse con la misma versión**. |
| **Docker** | — | Compilación reproducible a WASM. | ✅ Una imagen *builder* propia. |
| **Python 3 + Waf** | Incluidos en xash3d-fwgs | Sistema de build del motor. | ✅ |
| **CMake 3.2x+** | — | Sistema de build de cs16-client. | ✅ |
| Referencias de parches web | PR #2198, PR #2242, `kreedzcom/xash-cs-demo`, `swtkiptr/webxash3d-fwgs` (copia del código de 06/2025) | Recuperar el trabajo del port web desaparecido. | 📚 Solo como referencia, no como dependencia. |
| `xash3d-fwgs@1.2.2` (npm) | Deprecado | Binarios ya compilados. | ⚠️ **Guardar una copia ya** (antes de que lo borren) para prototipar. No sirve como base definitiva: los binarios de cs16-client que lo acompañaban fueron despublicados y no hay receta de build. |

### 2.2 Juego: servidor (reglas, armas, rondas)

| Herramienta | Última versión | Para qué | Decisión |
|---|---|---|---|
| **ReHLDS** | 3.15.0.896 (05/2026), MIT | Servidor dedicado GoldSrc mejorado. | ✅ **Usar.** |
| **ReGameDLL_CS** | 5.30.0.814 (05/2026), MIT, muy activo | Lógica de CS: reglas, armas, rondas, dinero. | ✅ **Usar** la versión oficial (`rehlds/ReGameDLL_CS`). El fork que usa cs16-client como submódulo (`Vladislav4KZ`) no tiene cambios propios (está 3 commits atrás). |
| **ReUnion** | 0.2.0.25, GPL-3.0 | Permite clientes sin Steam (el cliente web no tiene Steam). | ✅ **Imprescindible.** |
| **Metamod-R** | 1.3.0.149 | Carga de plugins. | ✅ |
| **AMX Mod X** | 1.9 estable / 1.10 dev | Tu mod: zombies, niveles, tienda. | ✅ Se reutiliza tu experiencia en AMXX y tus plugins actuales. |
| **ReAPI** | 5.29.0.358 | Hooks de ReGameDLL/ReHLDS desde AMXX. | ✅ La herramienta más potente para cambiar reglas sin tocar C++. |
| **YaPB** | 4.4 (activo) | Bots. | ➕ Opcional, para pruebas y para servidores vacíos. |
| **MariaDB** | 11.x | Cuentas, niveles y estadísticas. | ✅ Compartida con la API del sitio. |

**Alternativa descartada por ahora:** el servidor dedicado del propio Xash3D (`xashds`), que es lo que usaba la imagen Docker de yohimik.
- A favor: mismo protocolo que el cliente (49), sin ReUnion y con límites más altos.
- En contra: ReAPI queda **parcial** (funcionan los hooks `RG_*` de ReGameDLL, pero no los `RH_*` de ReHLDS) y usa Metamod-FWGS en lugar de Metamod-R. *(Corregido; ver `s1_r1b_solo_navegador.md`.)*
- Solo sería el plan B si la conexión del cliente web con ReHLDS diera problemas.

### 2.3 Red (multijugador en el navegador)

| Herramienta | Para qué | Decisión |
|---|---|---|
| **WebRTC DataChannel** (no confiable y desordenado) | Transporte del juego. Se comporta como UDP, sin el bloqueo de TCP. | ✅ **Transporte principal.** |
| **WebSocket (WSS)** | Señalización de WebRTC y respaldo si WebRTC falla. | ✅ |
| **bordeux/webxash3d-proxy** (Rust) | Puente WebRTC↔UDP hacia ReHLDS + ReUnion. | ✅ Base inicial, **en un fork propio**. El proyecto es chico (1 estrella), así que conviene asumir su mantenimiento. |
| **Caddy 2** | HTTPS/WSS automático. Una página HTTPS no puede abrir `ws://`. | ✅ |
| **coturn** | Servidor TURN para jugadores detrás de NAT estricto (redes móviles, empresas). | ✅ Desde el primer despliegue público. |

### 2.4 Sitio web y hosting

| Capa | Elección | Por qué (rendimiento) |
|---|---|---|
| Sitio (landing, rankings, cuentas) | **Astro 5 + TypeScript** | HTML estático y cero JavaScript por defecto: carga casi instantánea. La página del juego es una "isla" que solo carga el motor cuando el jugador entra a jugar. |
| Página del juego (*shell*) | **TypeScript + Vite** (sin framework pesado) | El motor ya ocupa la CPU y la GPU. La UI del juego (menús, tienda, HUD extra) en HTML/CSS liviano. |
| Hosting del sitio | **Cloudflare Pages** | Sitio estático en CDN global, gratis. |
| Recursos del juego (cientos de MB) | **Cloudflare R2 + CDN** | **Sin costo de egreso.** En un juego que descarga 100–300 MB por jugador nuevo, ese es el costo que más pesa. Vercel/Netlify cobran el ancho de banda y no convienen para esto. |
| Caché en el navegador | **IndexedDB + Service Worker** y `.pk3` con versión en el nombre | Solo la primera visita descarga todo. Después se cargan desde caché los paquetes por mapa. |
| API (login, niveles, rankings) | **Node 22 + Fastify** en el mismo VPS | Lee la misma MariaDB que AMXX. Al conectarse, emite un *token* que el cliente pasa al servidor (`setinfo`) y AMXX lo valida. |
| Servidor de juego | **VPS Linux con IPv4 y UDP abierto**, cerca de los jugadores (ej.: São Paulo o Santiago para LATAM) | Plataformas *serverless* como Vercel o Cloudflare Workers **no pueden** correr un servidor UDP persistente. |
| Orquestación | **Docker Compose** (rehlds, proxy, caddy, coturn, mariadb, api) | Un solo `docker compose up`. Se puede replicar para abrir más servidores. |

### 2.5 Herramientas de contenido (para reemplazar los recursos de a uno)

| Recurso | Herramientas |
|---|---|
| Mapas `.bsp` | **J.A.C.K.** o **TrenchBroom** (editores) + **VHLT / SDHLT** (compiladores BSP30) |
| Texturas `.wad` | **Wally**, HLTexture |
| Modelos `.mdl` y animaciones | **Blender** + exportador SMD, **Half-Life Asset Manager** (ver y compilar), **Crowbar** (descompilar) |
| Sprites `.spr` | **Sprite Wizard**, Half-Life Asset Manager |
| Sonidos | **Audacity** (WAV PCM mono, 22050 Hz). El motor también acepta `.ogg`/`.opus`, que pesan menos para la web. |
| Empaquetado web | Script propio en Node: carpetas → `.pk3` (zip) por mapa y uno *core*, con hash de versión |

---

## 3. Qué agregar, quitar y modificar

### ➕ Agregar
- **Puente JS↔WASM** (Emscripten `EM_JS` / `ccall`) para que el sitio y el juego se hablen: abrir menús HTML, mostrar el nivel o la XP, notificaciones y el login.
- **Cargador de recursos por demanda.** Sin esto, el motor carga todos los recursos en RAM; el autor del port mencionó unos 1,5 GB para CS completo, y en móvil se cuelga.
- **Sistema de cuentas propio.** No hay Steam, y sin SteamID la persistencia de niveles por nick o IP es débil.
- **Lista de servidores desde la API**, en lugar del navegador de servidores del motor (el *master server* no aplica en la web).
- **Pipeline de CI** (GitHub Actions) que compile motor + cliente a WASM y publique en R2.

### ➖ Quitar
- Contenido de Half-Life que CS no usa (mapas, modelos y sonidos de `valve/`). Un port ya bajó `valve.zip` a unos **210 MB** solo con esto.
- Steam broker, VGUI de Steam y el navegador de servidores (no aplican en la web).
- Partes de `mainui_cpp` que reemplace la UI HTML (opciones de video y teclas, por ejemplo).

### ✏️ Modificar
- **cs16-client:** HUD del mod (niveles, XP, zombies), nuevos *user messages* y armas nuevas con su predicción.
- **ReGameDLL:** primero **solo por cvars** (`game.cfg`) y ReAPI desde AMXX. Al código C++ solo si ReAPI no alcanza.
- **Motor:** lo mínimo posible (parches web y de rendimiento). Cada cambio al motor hay que mantenerlo contra el upstream.

---

## 4. Riesgos principales

| Riesgo | Impacto | Mitigación |
|---|---|---|
| El port web no tiene mantenedor oficial | Alto | Fork propio, build reproducible en Docker, versiones fijas de Emscripten y de los commits upstream. |
| **Distribuir recursos oficiales de Valve en la web** | **Alto (legal)** | Mientras se usen recursos oficiales, el sitio debe ser **privado** (localhost, LAN o staging con contraseña). Antes de abrirlo al público se reemplaza el 100 %. |
| GPL: el cliente WASM se distribuye a cada jugador | Medio | Publicar el código del motor y del cliente modificados. Los plugins AMXX y los cambios en el servidor **no** se distribuyen, así que pueden ser privados. |
| Compatibilidad del cliente Xash con ReHLDS + ReUnion | Medio | Es lo primero a validar en la Ronda 2. El plan B es `xashds`. |
| Trampas: el cliente web se puede inspeccionar | Medio | Toda la autoridad en el servidor y bloqueo de *wallhack* por PVS en el servidor (ver el análisis de límites). |
| Peso de la descarga inicial | Medio | `.pk3` por mapa, Opus/OGG, texturas comprimidas y caché persistente. |

---

## 5. Qué se valida primero en la Ronda 2 (propuesta)

1. Compilar motor + cs16-client a WASM con nuestra imagen Docker y abrir `de_dust2` en el navegador, en local.
2. Levantar ReHLDS + ReGameDLL + ReUnion + Metamod-R + AMXX + ReAPI en Docker.
3. Conectar el navegador al servidor a través del proxy WebRTC y medir el ping y la estabilidad.
4. Correr un plugin AMXX de prueba que cambie una regla y un mensaje en el HUD del cliente modificado.
