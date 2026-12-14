# Zombie Levels Web — Sesión 1 · Ronda 1 — Límites: modificar reglas en cliente y servidor

> Contexto: cliente = **Xash3D FWGS + cs16-client compilados a WASM** (lo servimos nosotros desde el sitio).
> Servidor = **ReHLDS + ReGameDLL_CS + ReUnion + Metamod-R + AMXX + ReAPI**.

---

## 1. La diferencia clave con el CS 1.6 de Steam

| | CS 1.6 de Steam | Zombie Levels Web |
|---|---|---|
| `client.dll` | Es de Valve y no se puede tocar. | **Es nuestro.** Lo compilamos y se lo enviamos a cada jugador. |
| Motor del cliente | GoldSrc cerrado | Xash3D, código abierto (GPL-3.0) |
| Servidor | ReHLDS + ReGameDLL + AMXX | **Igual.** Todo tu conocimiento sigue sirviendo. |
| Recursos | Se descargan del servidor al conectar | Los sirve nuestro CDN en `.pk3` antes de conectar. |

En el CS clásico, todo lo "visual" había que forzarlo desde el servidor con trucos: mensajes de HUD, sprites y reemplazo de `v_` models. **Acá también podemos programar el cliente.** Esto abre muchas posibilidades, pero trae una regla de oro:

> **El servidor decide, el cliente muestra.** Todo lo que corre en el navegador puede ser leído y modificado por el jugador (DevTools, memoria del WASM). El cliente nunca debe tener autoridad sobre el resultado del juego.

---

## 2. Lado del SERVIDOR

### 2.1 Qué se puede hacer

| Capa | Ejemplos | Dificultad |
|---|---|---|
| **Cvars de ReGameDLL** (`game.cfg`) | Tiempos de ronda, dinero inicial y máximo, *friendly fire*, compra libre, reglas de equipos, respawn, bots. | Muy baja |
| **AMXX + ReAPI** | Modos de juego (zombies, infección, *nemesis*), niveles/XP, tienda, clases, daño, velocidad, gravedad, armas extra (sobre las existentes), menús, rankings con MariaDB. | Baja–media (es lo que ya sabés hacer) |
| **Código C++ de ReGameDLL** | Cambiar la lógica interna: nuevas condiciones de victoria, nuevas entidades, armas nuevas "de verdad", cambios en `pm_shared` (movimiento). | Alta |
| **ReHLDS** (motor del servidor) | Límites del servidor y optimizaciones. | Muy alta. No se recomienda tocarlo. |

### ✅ A favor
- **Es la fuente de verdad:** lo que se decide en el servidor no se puede trucar desde el navegador.
- **Reutilizás tus plugins AMXX** y todo el ecosistema (ReAPI, hamsandwich, fakemeta, SQL).
- Los plugins y los cambios en el servidor **no se distribuyen** a los jugadores, así que el código puede quedar privado (la GPL no obliga a publicar lo que solo corre en tu servidor).
- Se cambian en caliente: alcanza con reiniciar el mapa o el servidor, sin que el jugador vuelva a descargar nada.

### ❌ En contra / límites
- Los **límites del protocolo GoldSrc** siguen vigentes, porque usamos ReHLDS (ver la sección 4).
- Todo lo que el servidor quiera *mostrar* tiene que viajar por la red: *user messages* de hasta unos **192 bytes**, entidades y eventos. Abusar de esto genera lag y *overflow*.
- Si cambiás cómo **se comporta un arma** (cadencia, balas por cargador, *spread*) **solo en el servidor**, la **predicción del cliente** muestra otra cosa: animaciones que no coinciden, balas "fantasma" o recargas dobles. Hay que cambiar ambos lados (ver la sección 3).
- Lo mismo con el **movimiento** (`pm_shared`): se ejecuta en los dos lados. Si lo cambiás solo en el servidor, el jugador siente tirones (*prediction errors*). Los cambios por cvar (`sv_gravity`, `maxspeed`) sí se sincronizan solos.

---

## 3. Lado del CLIENTE (cs16-client y motor en WASM)

### 3.1 Qué se puede hacer

| Capa | Ejemplos | Dificultad |
|---|---|---|
| **HUD de cs16-client** | Barra de XP y nivel, contador de zombies/humanos, indicadores de habilidades, mira propia, *killfeed* con íconos nuevos. | Media |
| **Nuevos *user messages*** | El servidor (AMXX/ReAPI) envía datos y el cliente los dibuja de forma nativa, sin depender de `ShowSyncHudMsg`/DHUD. | Media |
| **Predicción de armas** | Armas nuevas con cadencia, *spread* y animaciones propias, en sincronía con el servidor. | Alta |
| **Efectos del cliente** | Partículas, *tracers*, *muzzle flash*, efectos de pantalla (visión nocturna zombie, sangre en pantalla). | Media |
| **UI en HTML/CSS** (vía puente JS↔WASM) | Tienda, selección de clase, menú de niveles, login, ajustes. Mucho más vistosa y fácil de mantener que los menús de texto. | Baja–media |
| **Motor Xash3D** | Renderer (WebGL2), sonido, carga de recursos, red. | Muy alta. Solo parches puntuales. |

### ✅ A favor
- **Control total de la presentación:** HUD, menús y efectos sin los límites de los menús de AMXX.
- **Predicción correcta de armas y habilidades nuevas.** Se acaba el problema clásico de las armas custom de AMXX, con animaciones que no coinciden o el `v_` model reemplazado "a mano".
- **UI web moderna** encima del juego, con las herramientas del sitio (HTML/CSS/TS).
- Actualizaciones instantáneas: se publica una nueva versión del `.wasm` y el próximo jugador ya la recibe, sin parches que instalar.

### ❌ En contra / límites
- **No es confiable.** Cualquiera puede modificar el WASM o el JS. Nunca hay que validar en el cliente daño, dinero, XP, compras, *cooldowns* ni colisiones.
- **Trampas más fáciles que en Steam:** *wallhack* leyendo la memoria, *aimbot* por JS. **Mitigación:**
  - que el servidor **no envíe jugadores fuera de la visión (PVS)**, con *anti-wallhack* del lado del servidor (plugins AMXX o ReAPI);
  - validaciones de servidor (velocidad, disparos por segundo);
  - ofuscar el código ayuda poco.
- **Obligación GPL:** como el cliente WASM se **distribuye** a cada jugador, el código del motor (GPL-3.0) y de cs16-client (GPL-2.0+) **modificados debe ser público**. El código del servidor puede seguir privado.
- **Versiones sincronizadas:** el cliente y el servidor tienen que coincidir (mensajes, armas, recursos). Hace falta versionar y obligar a recargar la página cuando cambia la versión.
- **Rendimiento:** el WASM corre algo más lento que el nativo y WebGL2 limita al renderer (no hay sombras dinámicas modernas sin mucho trabajo en el motor).
- **Memoria:** sin carga por demanda, el navegador intenta cargar todos los recursos en RAM. Es un riesgo de *crash*, sobre todo en móvil.

---

## 4. Límites duros (los dos lados)

| Límite | Valor aprox. | Comentario |
|---|---|---|
| Jugadores por servidor | **32** | Límite del protocolo GoldSrc. |
| Modelos precacheados (`precache_model`) | **512** | Incluye los *brush models* del mapa. Clases zombie, armas y skins suman rápido. |
| Sonidos precacheados | **512** | |
| Recursos genéricos (`precache_generic`) | **512** | |
| Entidades (edicts) | 900 por defecto | ReHLDS permite subirlo (`-num_edicts`). **Hay que validar** cuánto acepta el cliente Xash con el protocolo GoldSrc. |
| Tamaño de un *user message* | ~192 bytes | Mandar los datos grandes en varios mensajes o pedirlos a la API web. |
| Formato de mapas | **BSP30** (límites de los compiladores VHLT/SDHLT) | Xash soporta formatos ampliados, pero **ReHLDS no**: con ReHLDS se queda en BSP30. |
| Modelos | MDL v10 (GoldSrc) | Límites de huesos y vértices por submodelo. Hay que optimizar los modelos para la web. |
| Ancho de banda del juego | `sv_maxrate`/`rate` clásicos | WebRTC agrega una pequeña sobrecarga frente a UDP puro. |

> Si en algún momento los límites de ReHLDS (32 jugadores, BSP30, 512 *precaches*) quedan chicos, la salida es el **servidor `xashds`**, que tiene límites más altos. A cambio, **se pierde ReAPI** y parte de la compatibilidad de AMXX. **No se recomienda empezar por ahí.**

---

## 5. Cómo repartir el trabajo

| Funcionalidad | Servidor (AMXX/ReAPI) | Cliente (cs16-client/HTML) |
|---|---|---|
| Infección, rondas y condiciones de victoria | ✅ Toda la lógica | Solo mostrar el estado |
| Niveles, XP y *rank* | ✅ Cálculo y guardado en MariaDB | Barra y animación de subida de nivel |
| Tienda y compras | ✅ Validar el dinero y entregar el ítem | Menú HTML que **pide** la compra (comando al servidor) |
| Clases zombie y humanas | ✅ Vida, velocidad, gravedad, habilidades | Selector HTML, íconos y efectos de las habilidades |
| Armas nuevas | ✅ Daño, cadencia, munición (ReAPI) | Predicción, animaciones y sonidos de disparo (deben coincidir) |
| Visión nocturna zombie | ✅ Habilitarla o no | Efecto de pantalla (*shader* o *overlay*) |
| Anti-trampas | ✅ Siempre | ❌ Nunca confiar en el cliente |
| Cuentas y login | API web + validación del *token* en AMXX | Formulario HTML |

---

## 6. Resumen

| | Se puede | No se puede / no conviene |
|---|---|---|
| **Servidor** | Todas las reglas del juego, con AMXX + ReAPI y cvars de ReGameDLL. C++ si hace falta. | Pasar los límites del protocolo GoldSrc (32 jugadores, 512 *precaches*, BSP30). |
| **Cliente** | HUD, menús HTML, efectos, predicción de armas nuevas y mensajes nuevos. | Validar algo importante, mantener el código privado (GPL) o hacer gráficos modernos sin reescribir el renderer. |
| **Ambos** | Armas y movimiento nuevos **si se cambian en los dos lados a la vez**. | Cambiar solo un lado de la lógica compartida (predicción y `pm_shared`). |
