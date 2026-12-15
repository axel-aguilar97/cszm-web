# Sesión 2 · Ronda 1 — Errores, FPS, aceleración de hardware y consola

Hecho el 14/12/2026 sobre la rama `ronda-2`: motor `xash3d-fwgs f31b8c3b` + parches, `cs16-client 78601ea`, servidor xashds local con ReGameDLL/AMXX/YaPB en de_dust2. Las pruebas en vivo se hicieron en el navegador integrado (Chromium 156, RTX 3060, pantalla de 240 Hz). Edge y Firefox **no** se probaron en esta ronda.

Fuentes de la búsqueda:
- **Pruebas en vivo:** log del motor, consola del navegador, `cmdlist`/`cvarlist` y logs de xashds y del proxy.
- **Código:** los clones de `.work/` con los parches aplicados.
- **Repositorios de origen:** issues abiertos de FWGS/xash3d-fwgs y FWGS/cs16-client.

---

## 1. Errores encontrados, del más grave al más leve

### Críticos

**1. Cada cambio de mapa echaba a todos los jugadores web al inicio** *(corregido en esta ronda y probado)*
- **Qué pasaba:** el log de xashds muestra la secuencia de las 15:52:
  1. `Loading map "de_dust2"` (el fin del mapa también ocurre con un solo mapa en el ciclo, por `mp_maxrounds`/`mp_winlimit`);
  2. 4 s después, `Prueba cerró el canal`;
  3. la página muestra "Se perdió la conexión con el servidor."
- **Por qué:** al cambiar de nivel el servidor manda `reconnect` (`SV_BuildReconnect`). En el cliente, `CL_Reconnect_f` llama a `CL_Disconnect()` si el estado es `>= ca_connected`, y nuestro parche de `CL_Disconnect` emitía siempre el evento `disconnected`, así que la página recargaba.
- **Cómo quedó:**
  - **Motor (`cl_main.c`):** `CL_Reconnect_f` marca `g_bZplWebReconnecting` alrededor de `CL_Disconnect()`. Con la marca puesta, `CL_Disconnect` emite `changelevel` en vez de `disconnected` y no abre el menú principal de mainui (que además evita el `remainder by zero`, punto 6).
  - **Página (`main.ts`):** ante `changelevel` tapa el motor con "Cambiando de mapa…" (cierra menú y opciones, suelta el puntero) y vuelve al juego con el próximo `active`. Si no vuelve a entrar en 90 s, va al inicio con "No se pudo volver a entrar después del cambio de mapa.".
  - **Salidas reales:** kick, ban, "Salir al inicio" y timeout siguen emitiendo `disconnected`. Si la reconexión falla del todo (`CL_CheckForResend` agota los intentos), también.
- **Prueba (14/12):** jugador en partida y `rcon changelevel de_dust2`. La página mostró "Cambiando de mapa…" sin recargar y a los 5 s volvió sola a la partida; en el servidor volvió a entrar en 2 s. Después `rcon kick` lo llevó al inicio (ver punto 6c).
- **Ojo:** un invitado recibe un `GUEST_<n>` nuevo en cada cambio de mapa (el servidor lo trata como una conexión nueva). Con Discord el authid no cambia.

**2. Cualquiera podía abrir la consola con `?dev`** *(corregido en esta ronda, ver §4)*
- **Qué pasaba:** `?dev` agregaba `-console` y exponía `zpl` en DevTools en cualquier despliegue.
- **Cómo quedó:** ahora `?dev` solo funciona en el servidor de desarrollo (`import.meta.env.DEV`).

**3. La consola se abría para todos en multijugador** *(corregido en esta ronda, ver §4)*
- **Qué pasaba:** `cl_parse.c` pone `host.allow_console = true` en toda partida con `maxclients > 1`, aunque el motor no arranque con `-console`.

### Altos

**4. `fps_max` que no dividía el refresco de la pantalla daba menos FPS de los pedidos** *(corregido y medido)*
- **Qué pasaba:** con `fps_max 100` en 240 Hz se medían **80 FPS**. El bucle despierta cada 4,17 ms (rAF) y el motor dibujaba solo si pasaron ≥10 ms, o sea cada 3 vueltas (12,5 ms). En 144 Hz daba 72.
- **Cómo quedó (`host.c`, solo web):** `Host_Autosleep` arrastra lo que sobró del frame anterior. Si sobra más de un frame (después de una pausa), lo descarta para no recuperar de golpe.
- **Medido:** `fps_max 100` en 240 Hz da **100 FPS**. Cuando el valor no divide el refresco, los frames quedan algo desparejos (8,3 y 12,5 ms): por eso la opción recomendada es "Sin límite".

**5. La opción "240" de Límite de FPS en realidad daba 200** *(corregido)*
- **Por qué:** `Host_CalcFPS` limita a `MAX_FPS_SOFT` (200) salvo que `fps_override 1`.
- **Cómo quedó:** la opción manda `fps_override 1` si el valor pasa de 200. Además hay una opción nueva, **"Sin límite (según la pantalla)"** (`fps_override 1` + `fps_max 1000`), que es la de fábrica. Quien ya tenía un valor guardado lo conserva.

**6. `RuntimeError: remainder by zero` (WASM) al abrirse el menú principal de mainui** *(conocido, ver `s1_r2_inicio_web.md`)*
- **Estado:** hoy no afecta porque la página recarga.
- **Riesgo:** si el arreglo del punto 1 deja al motor vivo entre mapas y algo abre mainui, puede reaparecer. Hay que buscar la división en `mainui_cpp` (probablemente un ancho o alto 0 del menú principal con `-windowed`).

**6b. Entrar a la partida tardaba 20–30 s, o no entraba** *(causa encontrada, corregido y probado)*

| Entrada | De `connected` a `entered the game` |
|---|---|
| 15:49:27 | 20 s |
| 15:51:44 | no llegó a entrar: cambio de mapa a los 24 s |
| 15:56:19 | 31 s |
| 15:50:06, 15:57:35, 15:58:23 | 3–4 s |

- **Causa:** las entradas lentas coincidían con la página **sin dibujarse** (panel o pestaña de fondo).
  - Sin dibujo no llega `requestAnimationFrame`, y el motor esperaba ese rAF en cada vuelta.
  - Medido con la pestaña de fondo: **0,4 vueltas/s**. El juego se quedó en "Connecting… retry #1" 2 minutos y terminó en "Se perdió la conexión".
  - Además, ese navegador decía `document.hidden = false` aunque no dibujaba: no alcanzaba con mirar `hidden`.
  - Pasa igual a cualquier jugador que cambie de pestaña o minimice mientras carga. Con el arreglo del punto 1, también si cambia de mapa mientras mira otra pestaña.
- **Cómo quedó (`zpl_web.c`, `zplJsWaitFrame`):**
  - Si la página está oculta, o un rAF no llega en 100 ms, cada vuelta espera un tic de un **Worker** cada 20 ms (~50 vueltas/s). Los timers de un Worker no se frenan como los de la página.
  - Queda un rAF pedido: cuando vuelve a llegar, el motor vuelve a sincronizarse con la pantalla.
- **Medido:**

  | Condición | Antes | Ahora |
  |---|---|---|
  | Pestaña de fondo: vueltas/s | 0,4 | **50** |
  | "Jugar" y cambiar de pestaña enseguida | 2 min sin entrar | entra en **4 s** |
  | Cambio de mapa con la pestaña de fondo | — | vuelve a entrar en **2 s** |
  | Pestaña al frente (240 Hz) | 240 vueltas/s | 240 vueltas/s |

**6c. Un kick tardaba ~70 s en llegar a la página** *(corregido y probado)*
- **Qué pasaba:** después de `rcon kick`, el servidor lo sacaba en el acto, pero el cliente seguía viendo la partida hasta que vencía `cl_timeout` (60 s).
- **Por qué:** `SV_DropClient` manda `svc_disconnect` solo por el canal confiable y enseguida limpia el canal. Si había un mensaje confiable sin confirmar (con bots hablando, casi siempre), el aviso no salía.
- **Cómo quedó:**
  - **Servidor (`sv_client.c`):** además del canal confiable, `svc_disconnect` sale dos veces como dato no confiable, igual que hace `SV_FinalMessage`. Hay que **reconstruir la imagen de xashds** (`docker compose build xashds`).
  - **Página (respaldo):** si llega un mensaje del servidor (evento `error`) en plena partida, vuelve al inicio a los 3 s aunque la desconexión no llegue.
  - **Traducción:** "You were kicked from the game" → "Te echaron del servidor."; con motivo → "Te echaron: …".
- **Medido:** con el servidor nuevo, kick → la página en el inicio con "Te echaron del servidor." en **menos de 5 s**. El proxy cerró el canal en el mismo segundo del kick, así que lo resolvió el arreglo del servidor y no el respaldo.

**7. rcon imprime la contraseña en el log del servidor** *(upstream, ya anotado)*
- **Solución:** con rcon apagado por defecto el riesgo es bajo. Si se usa, filtrar la línea en `sv_main.c` antes de loguear.

### Medios

**8. La opción "Suavizar movimiento" no hacía nada** *(corregido)*
- **Por qué:** el cliente web usa `input_xash3d.cpp`, que no registra `m_filter`.
- **Cómo quedó:** la opción manda `look_filter` (variable del motor que promedia el movimiento de la vista).

**9. Ruido de configuración al arrancar**
- **Qué aparece:** ~40 avisos `Unknown command` (`s_refgain`, `gl_ansio`, `hisound`…) del `config.cfg` de la copia de Valve, y `hpk_maxsize is deprecated`.
- **Impacto:** inofensivo, pero tapa errores reales en el log.
- **Solución:** que `pack_assets.py` no empaquete el `config.cfg` de Valve (la página ya escribe `zplweb.cfg`) o que lo filtre.

**9b. YaPB reconstruye su vistable en cada arranque del servidor**
- **Qué pasa:** tarda ~5 minutos ("Rebuilding vistable… %"). Mientras tanto usa CPU y los bots ven peor.
- **Por qué:** el archivo se guarda (`addons/yapb/data/train/de_dust2.vis`), pero dentro del contenedor, y se pierde al recrearlo.
- **Solución:** generarlo una vez por mapa y agregarlo al overlay del servidor, o montar esa carpeta en un volumen. Ojo: el entrypoint borra y rearma `cstrike/` en cada arranque, así que un volumen ahí adentro hay que probarlo.

**10. AMXX en xashds**
- **Disconnects:** `client_disconnected forwards have been disabled`; ya lo mitiga `zpl_web_compat.sma`.
- **Variables desconocidas:** `amx_reservation`, `csstats_*`, `amx_statsx_*`… dan `Unknown command` porque los plugins que las crean no están cargados. Es solo ruido: limpiar `amxx.cfg` cuando se cierre la lista de plugins de ZPL.

**11. Issues abiertos en los repositorios de origen que pueden afectar a ZPL** *(no verificados en nuestro build)*

| Issue | Qué pasa | Por qué importa en ZPL |
|---|---|---|
| [cs16-client #87](https://github.com/FWGS/cs16-client/issues/87) | Los menús de radio Z/X/C funcionan pero no se dibujan | **Confirmado y corregido** (`_extended_menus 0` en web, ver `s3_optimizaciones.md`) |
| [cs16-client #201](https://github.com/FWGS/cs16-client/issues/201) | MOTD con URL se ve como texto | ZPL usa MOTD para ayuda: conviene que la página muestre los MOTD |
| [cs16-client #341](https://github.com/FWGS/cs16-client/issues/341) | Espectadores invisibles en la tabla | Afecta la tabla de puntos |
| [xash3d-fwgs #2838](https://github.com/FWGS/xash3d-fwgs/issues/2838) | FPS trabado a 90 al cambiar vistas tras morir | Común en ZP (muertes frecuentes) |
| [xash3d-fwgs #2771](https://github.com/FWGS/xash3d-fwgs/issues/2771) | Mensajes de chat superpuestos con `client_print_color` | ZPL usa mucho `client_print_color` |
| [xash3d-fwgs #2788](https://github.com/FWGS/xash3d-fwgs/issues/2788) | Voz de los jugadores muy baja | Coincide con la prueba pendiente de micrófono real |
| [xash3d-fwgs #2758](https://github.com/FWGS/xash3d-fwgs/issues/2758) | Bots de CS quietos después de actualizar | Vigilar con YaPB al actualizar el motor |
| [cs16-client #27](https://github.com/FWGS/cs16-client/issues/27), [#20](https://github.com/FWGS/cs16-client/issues/20) | `lastinv` sin animación al sacar el arma; sonido de levantar arma tapado | Detalles visuales y de sonido |

### Leves

12. **Un `GL_INVALID_ENUM` al arrancar** (`getParameter` de enums que la capa GL de Emscripten no conoce): inofensivo, ya anotado.
13. **`ScriptProcessorNode is deprecated`:** el audio de SDL corre en el hilo principal. Funciona, pero compite con el motor. A futuro conviene un `AudioWorklet` (port de audio de SDL o un backend propio).
14. **`WrongDocumentError` de pointer lock** al recargar la página con el puntero pedido: inofensivo. Conviene ignorar el rechazo en `requestPointerLock`.
15. **Traducciones faltantes** (`valve_spanish`, `cstrike_spanish`, `gameui_spanish`) y **overviews** de de_dust2 sin empaquetar: ya anotados en `s1_r2_estado.md`.

---

## 2. Límite de FPS

### Cómo es en cada cliente

| Cliente | Tope |
|---|---|
| CS 1.6 de Steam | `fps_max` hasta 100 (más solo con `developer 1`) |
| Xash3D FWGS | hasta **200** (`MAX_FPS_SOFT`); con `fps_override 1`, hasta **1000** (`MAX_FPS_HARD`); `fps_max 0` = el máximo |
| Navegador (nuestro bucle) | el motor cede una vez por `requestAnimationFrame`: **el tope real es el refresco del monitor** |

### Medición (240 Hz)

| Configuración | Vueltas/s | Frames/s | Trabajo p50 / p95 |
|---|---|---|---|
| `fps_max 100` | 240 | **80** (punto 4 de §1) | 2,6 / 3,9 ms |
| `fps_override 1` + `fps_max 1000` | 219 | **218** (≈ refresco) | 2,6 / 4,1 ms |

**Conclusión:** sí se puede quitar el límite de 100, y la CPU sobra: ~4 ms por frame frente a los 4,17 ms de 240 Hz. Pero en el navegador **"ilimitado" significa "tantos FPS como Hz tenga el monitor"**: 60, 144, 240…

### Recomendación

1. **Opción "Sin límite (según la pantalla)"** *(hecho; es la de fábrica)*: manda `fps_override 1` y `fps_max 1000`; el bucle rAF lo deja exactamente en el refresco, sin tirones.
2. **Valores fijos** (60/100/144/240) *(hecho)*: con el arreglo del punto 4 de §1 dan el valor pedido. 240 manda `fps_override 1`.
3. **Subir la red a la par** *(hecho)*: Opciones > Conexión, "Buena" de fábrica (`cl_cmdrate 100`, `cl_updaterate 100`, `rate 100000`; el servidor permite `sv_maxupdaterate 101` y `sv_maxrate 100000`). Antes el motor usaba 30/20/25000.
4. **Más allá del refresco:** se podría con un bucle `MessageChannel` en vez de rAF. **No lo recomiendo:**
   - el navegador presenta el canvas solo en cada vsync, así que los frames extra no se ven;
   - gasta CPU y batería y compite con la red y el audio en el mismo hilo;
   - el movimiento de GoldSrc cambia con FPS altos (redondeo de `msec` del usercmd), lo que daría ventajas distintas según la pantalla.

   Si se quiere, que sea un modo experimental.

---

## 3. Aceleración de hardware

**Es obligatoria para jugar bien.** El motor dibuja con WebGL 2: en Windows, Chrome y Edge lo traducen a Direct3D 11 con ANGLE (acá: `ANGLE (NVIDIA GeForce RTX 3060 … D3D11)`).

| Navegador | Con aceleración | Sin aceleración |
|---|---|---|
| **Chrome** | GPU vía ANGLE/D3D11 | Chrome está quitando la caída automática a SwiftShader (WebGL por CPU): deprecada desde Chrome 130 y opcional desde ~139. **WebGL puede directamente no crearse y el juego no arranca** |
| **Edge** | Igual que Chrome (Chromium) | Igual que Chrome. Además, el "modo eficiencia" puede frenar pestañas en segundo plano |
| **Firefox** | GPU (WebGL sobre D3D11/ANGLE en Windows) | Render por software: el juego arranca pero con FPS muy bajos. Además Firefox no tiene Keyboard Lock (Escape sale de pantalla completa enseguida, ya contemplado) |

### Recomendación

1. **Detectar el render por software al cargar la página** *(hecho, `web/src/gpu.ts`)*:
   - lee el renderer (`WEBGL_debug_renderer_info`) y avisa en el inicio si es `SwiftShader`, `llvmpipe`, `Microsoft Basic Render` o `Software`, con el lugar exacto del ajuste según el navegador (Chrome, Edge o Firefox);
   - sin WebGL 2, avisa y deshabilita "Jugar".
   - En esta PC (GPU real) no aparece el aviso. **Falta verlo con la aceleración apagada** en cada navegador.
2. **Pedir la GPU dedicada** *(hecho)*: la página agrega `powerPreference: "high-performance"` cuando Emscripten crea el contexto. Medido: el contexto del juego ahora dice `high-performance` (antes `default`). Falta probarlo en una notebook con dos GPUs.
3. **Medir en las máquinas faltantes** con `zpl.frameStats`: PC modesta, notebook de 60 Hz, Firefox y Edge. Desde acá no se puede: el navegador integrado es Chromium y esta es la única máquina.
4. **Opción "Escala de resolución"** *(hecho)*: `r_scene_scale` 100/85/75/50 % en Opciones > Video.

---

## 4. Consola

### Hecho en esta ronda

| Cambio | Dónde |
|---|---|
| La consola ya no se habilita sola en multijugador: queda como arrancó el motor (solo con `-console`) | `cl_parse.c`, `cl_qparse.c` (solo Emscripten) |
| `ui_allowconsole` no la desbloquea si el motor no arrancó con `-console` (un bind o un cfg no alcanzan) | `cl_gameui.c` |
| `net_graph` sigue funcionando sin consola (antes dependía de `allow_console`) | `cl_netgraph.c` |
| `?dev` (consola, log F1, `zpl` en DevTools) solo funciona en `npm run dev`; en el sitio publicado se ignora | `web/src/main.ts` |

**Verificado en el navegador** (motor recompilado, parche exportado a `patches/engine/`):
- Sin `?dev` la partida funciona igual: conexión, MOTD con texto, HUD.
- Con la consola cerrada, `net_graph 1` se dibuja.

**No verificado:** que la tecla de consola no la abra. La tecla simulada por la herramienta no abre la consola ni siquiera con `?dev`, así que esa prueba no sirvió. El bloqueo se apoya en el código: `Con_ToggleConsole_f` sale enseguida si `allow_console` es falso. Hay que probarlo a mano: con `?dev` la tecla `~` debe abrirla y sin `?dev` no.

**Qué no cambia:**
- La página sigue mandando comandos por `zplExecuteCommand` (no depende de la consola).
- El chat del juego, los menús de compra y equipo y los MOTD no dependen de la consola.
- Sin consola tampoco se dibujan las líneas de aviso arriba a la izquierda (`Con_DrawNotify`), igual que en el CS original sin `developer`.

**Importante:** cerrar la consola es comodidad y prolijidad, no seguridad. Quien quiera puede modificar el JS o la memoria del WASM en su navegador. Todo lo que importa (cheats, velocidad, armas, niveles) se valida en el servidor. Desde AMXX se pueden consultar variables del cliente con `query_client_cvar` (por ejemplo `r_drawentities`, `gl_wireframe`, `fps_override`).

### Comandos del cliente: qué llevar a Opciones

Lista completa obtenida en partida: **345 comandos y 651 variables** (`cmdlist`/`cvarlist`). Agrupados:

**A. Ya están en Opciones:** `sensitivity`, `zoom_sensitivity_ratio`, `m_pitch` (invertir), `m_filter` (roto, punto 8 de §1), `gamma`, `brightness`, `fps_max`, `cl_showfps`, `net_graph`, `volume`, `MP3Volume`, `voice_enable`, `voice_scale`, `cl_crosshair_color`/`_size`/`_translucent`, `cl_dynamiccrosshair`, `cl_righthand`, `hud_centerid`, `cl_minmodels`, más 22 teclas.

**B. Recomendados para agregar** (✅ = agregado en esta ronda):

| Sección | Comando o variable | Para qué |
|---|---|---|
| Mouse | ✅ `look_filter` | Reemplaza a `m_filter` |
| Mouse | ✅ `m_rawinput` | Entrada cruda (sin aceleración de Windows) |
| Mouse | `m_yaw`, `m_side`, `m_forward` | Avanzado: sensibilidad horizontal y movimiento con mouse |
| Video | ✅ `fps_override` + `fps_max` | "Sin límite (según la pantalla)", ver §2 |
| Video | ✅ `r_scene_scale` | Escala de resolución para PCs débiles |
| Video | ✅ `gl_anisotropy`, ✅ `gl_texture_nearest`, `gl_msaa` | Calidad de texturas y antialiasing |
| Video | ✅ `r_decals` / `mp_decals`, `cl_corpsestay`, `max_shells`, `max_smokepuffs` | Rendimiento en rondas con muchos zombies |
| Video | ✅ `cl_weather`, ✅ `cl_shadows`, ✅ `r_dynamic`, `cl_gunsmoke`, ✅ `cl_weapon_sparks`, ✅ `cl_weapon_wallpuff`, `cl_fancy_nvg` | Efectos (on/off) |
| HUD | `hud_scale`, `hud_fontscale` | Tamaño del HUD (pantallas grandes o chicas) |
| HUD | `hud_color`, `hud_colored`, `cl_radartype`, ✅ `hud_fastswitch`, ✅ `hud_deathnotice_time`, `hud_saytext_time`, `hud_saytext_sound`, ✅ `scoreboard_showmoney`, ✅ `scoreboard_showhealth`, ✅ `cl_show_scoreboard_on_death`, `cl_killsound` | Apariencia y avisos |
| HUD | `cl_bob`, ✅ `cl_viewbob`, `cl_quakeguns` | Movimiento del arma |
| Mira | `xhair_enable`, `xhair_color`, `xhair_size`, `xhair_gap`, `xhair_thick`, `xhair_dot`, `xhair_t`, `xhair_pad`, `xhair_additive`, `xhair_dynamic_move`, `xhair_dynamic_scale` | Mira personalizada de cs16-client |
| Sonido | ✅ `voice_transmit_scale` (en Voz) | Volumen del micrófono propio |
| Sonido | ✅ `ambient_level`, ✅ `snd_mute_losefocus` | Ambiente; silenciar al cambiar de pestaña |
| Red | ✅ `cl_cmdrate`, ✅ `cl_updaterate`, ✅ `rate`, `ex_interp` | Hecho como preset "Conexión: buena / normal / mala" que como valores sueltos |
| Teclas | ✅ `slot1`…`slot5`, ✅ `invnext`/`invprev` (rueda), ✅ `radio1`/`radio2`/`radio3`, `+nvgadjust`, `autobuy`, `rebuy`, `+alt1`, `+graph`, `spec_menu` | Completar las teclas |

Los que quedan sin ✅ tienen valores o efectos que conviene ver en pantalla antes de ofrecerlos (`hud_scale`, `cl_radartype`, `hud_color`) o son un bloque propio: la mira personalizada `xhair_*` merece una vista previa.

**C. No exponer nunca** (la página los maneja o son peligrosos o inútiles en web):
- **Conexión y sesión:** `connect`, `retry`, `reconnect`, `disconnect`, `rcon`, `rcon_address`, `rcon_password`, `name`, `setinfo`, `userinfo`, `password`.
- **Scripts y configuración:** `exec`, `alias`, `bind`/`unbind`/`unbindall` (sí, pero solo desde la página), `toggleconsole`, `ui_allowconsole`, `developer`, `cmd_scripting`, `cl_filterstuffcmd`, `host_writeconfig`, `make_privileged`.
- **Sistema de archivos y descargas:** `fs_*`, `http_*`, `cl_allowdownload`, `cl_allowupload`, `hpk*`, `upload`, `screenshot`/`snapshot`/`envshot` (sin persistencia en el FS virtual), `record`/`playdemo`/`timedemo`.
- **Depuración y trampas:**
  - render y red: `r_*` de depuración (`r_fullbright`, `r_drawentities`, `r_lightmap`, `r_novis`, `r_nocull`, `r_showhull`, `gl_wireframe`, `gl_clear`), `cl_nopred`, `cl_nointerp`, `cl_lc`, `fakelag`, `fakeloss`, `host_framerate`, `sys_timescale`, `showtriggers`, `net_*`;
  - comandos de servidor: `noclip`, `god`, `give`, `ent_*` (el servidor los rechaza, pero no hace falta mostrarlos).
- **Sin sentido en web o en PC:** `touch_*`, `joy_*`, `gyro_*`, `vibrat*`, `vid_*`, `width`, `height`, `fullscreen`, `minimize`, `quit`/`exit`, `xrcon_*`, `cl_steam_broker_addr`, `cl_ticket_generator`, y todas las `sv_*`/`mp_*` (son del servidor).

Algunas variables de render ya tienen `FCVAR_CHEAT` (`r_fullbright`, `r_drawentities`, `r_lightmap`) y no cambian sin `sv_cheats`. `gl_wireframe`, `r_novis` y `r_nocull` están definidas con otra macro y no se pudo confirmar su bandera: revisarlas antes de confiar en eso.

---

## Pendiente

| Qué | Estado |
|---|---|
| Cambio de mapa (punto 1 de §1) | Hecho y probado |
| Kick que tardaba y su traducción (punto 6c de §1) | Hecho y probado (servidor reconstruido) |
| Ingresos lentos con la página de fondo (punto 6b de §1) | Hecho y probado |
| `fps_max` y opción "Sin límite" (puntos 4 y 5 de §1, §2) | Hecho y medido |
| `m_filter` → `look_filter` (punto 8 de §1) | Hecho |
| Aviso de render por software y `powerPreference` (§3) | Hecho; falta ver el aviso con la aceleración apagada |
| Opciones nuevas (tabla B de §4) | Hecho en parte (✅); quedan HUD, mira personalizada y efectos menores |
| Ruido de `config.cfg` (punto 9 de §1) | Hecho: `tools/pack_assets.py` filtra los comandos que Xash3D no tiene |
| Vistable de YaPB persistente (punto 9b de §1) | Hecho: volumen `yapb-train` (ver `docs/s3_optimizaciones.md`) |
| Pruebas en Edge, Firefox, PC modesta y notebook de 60 Hz | Pendiente (necesita esas máquinas y navegadores) |
| Probar a mano que `~` no abre la consola sin `?dev` | Hecho (probado por el usuario) |

## Fuentes externas

- [Chromium: Using Chromium with SwiftShader](https://chromium.googlesource.com/chromium/src/+/da170c2267b2201954efe1c8fa5d2d89ab09f7bf/docs/gpu/swiftshader.md)
- [blink-dev: Intent to Remove: SwiftShader Fallback](https://groups.google.com/a/chromium.org/g/blink-dev/c/yhFguWS_3pM)
- [Mozilla: Upgrade your graphics drivers to use hardware acceleration and WebGL](https://support.mozilla.org/kb/upgrade-graphics-drivers-use-hardware-acceleration)
- Issues de [FWGS/xash3d-fwgs](https://github.com/FWGS/xash3d-fwgs/issues) y [FWGS/cs16-client](https://github.com/FWGS/cs16-client/issues) (estado al 14/12/2026)
