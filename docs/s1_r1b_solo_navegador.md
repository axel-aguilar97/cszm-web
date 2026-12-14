# Zombie Levels Web — Sesión 1 · Ronda 1b — ¿Qué cambia si el juego es SOLO para navegador?

> Pregunta: si no hace falta que se conecten clientes de Steam, no-Steam ni otros clientes de CS 1.6, y **el único cliente es el del navegador**, ¿cambia el panorama de herramientas, requerimientos y límites?
>
> Datos verificados el 14/12/2026 en el código fuente (`engine/common/protocol.h` de xash3d-fwgs, `reapi/src/api_config.cpp` de ReAPI y el repositorio FWGS/metamod-fwgs).

---

## 0. Respuesta corta

**Sí, cambia bastante, pero no todo.**

- **Lo que cambia:** ya no estamos atados al **protocolo GoldSrc (48)**. ReHLDS solo hacía falta para hablar el idioma de los clientes de Steam. Si el único cliente es nuestro Xash3D en WASM, podemos usar el **servidor dedicado del mismo motor (`xashds`, protocolo 49)**. Así cliente y servidor salen **del mismo código**, sin traducción, y con **límites mucho más altos**.
- **Lo que no cambia:** la lógica de juego (ReGameDLL), AMXX como lenguaje del mod, la regla "el servidor decide", las licencias (GPL y recursos de Valve), el tope de 32 jugadores y las restricciones propias del navegador.

---

## 1. Escenarios que comparamos

| | **Escenario 1** (plan de la Ronda 1) | **Escenario 2A** (solo navegador + ReHLDS) | **Escenario 2B** (solo navegador + xashds) |
|---|---|---|---|
| Clientes aceptados | Navegador (y la puerta abierta a Steam/no-Steam) | Solo navegador | Solo navegador |
| Servidor | ReHLDS + ReUnion | ReHLDS + ReUnion | **xashds** (Xash3D FWGS dedicado) |
| Protocolo de red | GoldSrc 48 (el cliente en modo `gs`) | GoldSrc 48 | **Xash 49 (nativo del cliente)** |
| Lógica de juego | ReGameDLL_CS | ReGameDLL_CS | ReGameDLL_CS |
| Plugins | Metamod-R + AMXX + ReAPI completo | Metamod-R + AMXX + ReAPI completo | **Metamod-FWGS** + AMXX + ReAPI (solo la parte de ReGameDLL) |
| Puerto UDP del juego | Público | **Cerrado** (solo lo ve el proxy) | **Cerrado** (solo lo ve el proxy) |

---

## 2. Límites: GoldSrc vs. protocolo Xash (verificado en el código)

| Límite | GoldSrc / ReHLDS (Escenarios 1 y 2A) | Xash protocolo 49 (Escenario 2B) | Impacto para un Zombie mod |
|---|---|---|---|
| Modelos precacheados | **512** | **4096** | 🔥 Muchas clases zombie, armas, skins y *hats* sin el clásico "precache limit exceeded". |
| Sonidos precacheados | **512** | **2048** | 🔥 Sonidos por clase, habilidad, ambiente y música. |
| Archivos genéricos | 512 | **1024** | Sprites del HUD, *configs*, etc. |
| Eventos (`precache_event`) | 1024 (en GoldSrc ya era alto) | 1024 | Sin cambio. |
| Entidades (edicts) | 900 por defecto; con ReHLDS sube a ~2048 (11 bits) | **8192** (13 bits) | Más entidades: drops, items, efectos, props. |
| Entidades visibles por paquete | **256** | **2048** | Menos entidades "que desaparecen" en mapas cargados. |
| Armas predecibles | 32 | **64** | Más armas nuevas con predicción del cliente. |
| *User messages* registrables | ~ (64–255) | 197 para el juego | Similar. |
| *Lightstyles* | 64 | **256** | Más luces animadas en los mapas. |
| Formatos de mapa | **BSP30** (el servidor lo tiene que cargar) | BSP30, **BSP30ext** (más *clipnodes*) y **BSP2** (tipos de 32 bits) | Mapas más grandes y complejos. |
| Jugadores por servidor | 32 | 32 | ⚠️ **Sin cambio.** ReGameDLL y la lógica de CS están diseñados para 32. |

> La diferencia de límites es el **mayor beneficio** de ser solo-navegador. En los Zombie Mods clásicos, los 512 *precaches* son el techo con el que más se choca.

---

## 3. Todo lo que se ve afectado

### 3.1 Red y seguridad: mejora en los dos escenarios "solo navegador"

| Tema | Con clientes externos (Esc. 1) | Solo navegador (Esc. 2A / 2B) |
|---|---|---|
| Exposición del servidor | Puerto UDP 27015 público | **El puerto del juego no se expone.** Solo están abiertos HTTPS/WSS y los puertos WebRTC del proxy. |
| Quién puede conectarse | Cualquier cliente de CS que conozca la IP | **Solo quien pasa por el proxy**, y el proxy puede exigir un **token de login antes** de abrir la conexión con el juego. |
| Ataques UDP (*flood*, *spoof*, consultas A2S) | Hay que mitigarlos con ReHLDS y el firewall | Gran parte desaparece: el servidor solo escucha en la red interna de Docker. |
| Bots/clientes falsos | Posibles | Más difíciles: necesitan login más WebRTC. |
| ReUnion | Imprescindible | 2A: sigue siendo necesario (ReHLDS exige un ticket). **2B: no existe ni hace falta.** |
| Riesgo "Xash detectado como *fake client*" (advertencia oficial de FWGS) | Existe | 2A: sigue existiendo. **2B: no aplica.** |

### 3.2 Identidad de los jugadores

- En ningún escenario hay **SteamID**, así que la cuenta web es la identidad. Ya estaba previsto, pero ahora es **la única fuente de identidad**.
- **Ventaja:** el proxy valida el *token* y el servidor recibe a un jugador ya autenticado. AMXX lee el ID de la cuenta (por `setinfo` o por un mensaje del proxy) y lo usa como clave en MariaDB para los niveles.
- Ya no hace falta convivir con *nicks*, IPs ni IDs generados por ReUnion.

### 3.3 Recursos (mapas, modelos, sonidos, sprites)

| Tema | Esc. 1 | Esc. 2A | Esc. 2B |
|---|---|---|---|
| Descarga dentro del juego (`sv_allowdownload`, *fast download*) | Necesaria para los clientes externos | **Se elimina** (todo viene del CDN) | **Se elimina** |
| Compatibilidad con GoldSrc de Steam | Obligatoria | No hace falta en el cliente, **pero el servidor ReHLDS debe poder leer** los BSP (BSP30) y los MDL (hitboxes). | **No hace falta.** Solo debe funcionar en Xash. |
| Texturas | WAD clásico | WAD + **PNG/KTX2** (solo cliente) | WAD + **PNG/KTX2** |
| Sonido | WAV | WAV + **OGG/Opus** (a validar: ReHLDS solo envía el nombre) | WAV + **OGG/Opus** (soporte nativo) |
| Mapas | BSP30 | BSP30 | BSP30 / BSP30ext / **BSP2** |

> **KTX2** importa especialmente en la web: son texturas **comprimidas para la GPU**. Ocupan menos en la descarga y mucho menos en la memoria, que es justo el punto débil del navegador.

### 3.4 Código del motor y protocolo

| Tema | Esc. 1 / 2A (ReHLDS) | Esc. 2B (xashds) |
|---|---|---|
| ¿Se puede modificar el protocolo de red? | **No.** ReHLDS habla GoldSrc 48 y el cliente debe adaptarse. | **Sí.** Cliente y servidor salen del **mismo repositorio** (`xash3d-fwgs` compila los dos). Se puede agregar un mensaje de red o subir un límite en un solo *commit*. |
| Cantidad de motores que mantener | 2 (Xash en el cliente y ReHLDS en el servidor) | **1** (Xash para los dos) |
| Madurez del servidor | ReHLDS: muy probado en miles de servidores públicos, con protecciones *anti-exploit* | xashds: estable y es lo que usaban casi todos los ports web (imagen `cs-web-server`), pero **menos probado** con 32 jugadores y muchos plugins |

### 3.5 Plugins (AMXX, ReAPI, Metamod)

| Tema | Esc. 1 / 2A | Esc. 2B |
|---|---|---|
| Metamod | Metamod-R | **Metamod-FWGS** (fork oficial de FWGS para Xash, misma documentación que Metamod-R) |
| AMXX | ✅ Total | ✅ Funciona sobre Metamod. Hay que **validar** fakemeta, hamsandwich y los módulos que usás. |
| ReAPI: hooks de ReGameDLL (`RG_*`: daño, spawn, rondas, compras, armas…) | ✅ | ✅ **Siguen funcionando.** ReAPI detecta cada API por separado y carga ReGameDLL sin necesitar ReHLDS. |
| ReAPI: hooks de ReHLDS (`RH_*`: conexión, `SV_DropClient`, cvars del motor, mensajes de red…) | ✅ | ❌ **No disponibles.** Algunos se reemplazan con *forwards* de AMXX/fakemeta o con cambios propios en xashds. |
| Plugins de la comunidad que asumen ReHLDS | ✅ | ⚠️ Algunos fallarán. Hay que revisarlos uno por uno. |

> **Corrección al documento de herramientas:** ahí escribí que con xashds "no hay ReAPI". Es **parcialmente** así: se pierden los hooks `RH_*` de ReHLDS, pero **los `RG_*` de ReGameDLL, que son los que más usa un Zombie mod, siguen funcionando.**

### 3.6 Cliente WASM (sin cambios importantes)

- Sigue siendo **nuestro fork** de xash3d-fwgs + cs16-client compilado con Emscripten.
- **Se simplifica:** no hay que mantener el modo `gs`, el *ticket generator* ni la compatibilidad con GoldSrc 48. En 2B, el cliente solo habla el protocolo 49.
- Sigue siendo **no confiable**. Que no haya otros clientes no impide que alguien modifique el nuestro desde DevTools.

### 3.7 Lo que el navegador impone igual en todos los escenarios

| Restricción | Detalle | Mitigación |
|---|---|---|
| Pestaña en segundo plano | El navegador **frena** `requestAnimationFrame` y los *timers*. El motor deja de enviar paquetes y el servidor lo desconecta por *timeout*. | Mantener la red en un *Worker* o subir el *timeout* del servidor. Avisar al jugador. |
| Memoria WASM | wasm32: máximo 4 GB teórico, ~2 GB práctico; mucho menos en móvil | Carga de recursos por demanda, KTX2, `.pk3` por mapa. |
| Sin UDP directo | Solo WebRTC/WebSocket | El proxy (ya previsto). |
| Teclas reservadas | `Ctrl+W` cierra la pestaña (agacharse + adelante), F5, etc. | Pantalla completa + *Keyboard Lock API* (Chrome/Edge) y aviso al cerrar. |
| Mouse | Requiere *Pointer Lock* (clic del usuario) | Botón "Jugar". |
| Audio | El navegador lo bloquea hasta la primera interacción | El mismo botón "Jugar". |
| Micrófono (chat de voz) | Pide permiso explícito | Opcional. Se pide solo al activar la voz. |
| Navegadores distintos | Safari/iOS tiene más limitaciones con WebGL2, memoria y WebRTC | Probar Chrome/Edge/Firefox primero. Móvil después (ya era baja prioridad). |

### 3.8 Lo legal (sin cambios)

- **GPL:** igual que antes. El motor y el cliente modificados que se envían al navegador deben publicarse. En 2B el servidor también es Xash (GPL-3.0), pero **correrlo en tu VPS no es distribuirlo**, así que no obliga a publicarlo.
- **Recursos de Valve:** igual que antes. Mientras se usen los oficiales, el sitio debe ser privado.

---

## 4. Cambios en la lista de herramientas

| Herramienta | Esc. 1 | Esc. 2A | Esc. 2B |
|---|---|---|---|
| xash3d-fwgs (cliente WASM) | ✅ | ✅ | ✅ |
| xash3d-fwgs (**xashds**, Linux i386) | — | — | ✅ **Nuevo** (mismo repositorio, compilado como dedicado) |
| cs16-client | ✅ | ✅ | ✅ |
| ReHLDS | ✅ | ✅ | ❌ **Sale** |
| ReUnion | ✅ | ✅ | ❌ **Sale** |
| Steam broker / modo `gs` | Opcional | ❌ | ❌ |
| Metamod-R | ✅ | ✅ | ❌ → **Metamod-FWGS** |
| ReGameDLL_CS | ✅ | ✅ | ✅ |
| AMX Mod X | ✅ | ✅ | ✅ (a validar) |
| ReAPI | ✅ Completo | ✅ Completo | ⚠️ Parcial (`RG_*` sí, `RH_*` no) |
| Servidor *fast download* (HTTP) | ✅ | ❌ | ❌ |
| Proxy WebRTC↔UDP | ✅ | ✅ + autenticación | ✅ + autenticación |
| Caddy, coturn, MariaDB, API, Cloudflare R2/Pages | ✅ | ✅ | ✅ |

---

## 5. Comparación final

| Criterio | Esc. 1 | Esc. 2A (ReHLDS) | Esc. 2B (xashds) |
|---|---|---|---|
| Límites de contenido (*precaches*, entidades) | 🔴 Bajos | 🔴 Bajos | 🟢 **Altos** |
| Seguridad de red | 🟡 | 🟢 | 🟢 |
| Compatibilidad del cliente con el servidor | 🟡 (modo `gs` + ReUnion) | 🟡 (modo `gs` + ReUnion) | 🟢 **Nativa** |
| Madurez y robustez del servidor | 🟢 | 🟢 | 🟡 |
| Ecosistema AMXX/ReAPI | 🟢 Completo | 🟢 Completo | 🟡 Parcial |
| Libertad para cambiar el motor o el protocolo | 🔴 | 🔴 | 🟢 |
| Cantidad de piezas que mantener | 🔴 Más | 🟡 | 🟢 Menos |
| Probado en ports web existentes | 🟡 (un solo proxy lo usa) | 🟡 | 🟢 (la mayoría usaba xashds) |

## 6. Recomendación

Si el juego va a ser **solo para navegador**, recomiendo el **Escenario 2B (xashds)** como base. Por qué:
1. **Elimina el mayor techo de un Zombie mod:** los 512 modelos y sonidos pasan a 4096 y 2048.
2. Cliente y servidor salen del **mismo código y protocolo**, sin la capa de compatibilidad GoldSrc ni ReUnion.
3. La pérdida es acotada: **ReAPI sigue funcionando para ReGameDLL** (`RG_*`), que es lo central para reglas, daño, rondas y armas.

**Pero con una condición:** en la Ronda 2, antes de comprometernos, conviene armar **los dos servidores en Docker (2A y 2B)** y probar con el mismo cliente web:
- que AMXX + fakemeta + hamsandwich + ReAPI (`RG_*`) carguen sobre Metamod-FWGS;
- cuáles de tus plugins actuales dependen de hooks `RH_*`;
- estabilidad con bots (YaPB) llenando los 32 lugares.

Si 2B falla en algo crítico, 2A sigue siendo válido y no se pierde trabajo: el cliente, ReGameDLL y los plugins son los mismos en los dos.
