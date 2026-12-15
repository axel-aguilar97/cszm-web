# Ronda 2 — Mediciones de rendimiento

Medido el 14/12/2026 en la PC de desarrollo (pantalla de 240 Hz), de_dust2 con bots, jugador vivo en CT, `fps_max 72` (valor por defecto). 10 s por medición.

## Cómo medir

En la consola del navegador, ya en el juego:

```js
await zpl.frameStats(10)
// loopsPerSec: vueltas del bucle (= refresco de la pantalla)
// framesPerSec: frames que el motor dibujó (tope fps_max)
// workMsP50 / P95 / Max: ms de CPU por frame
```

Si `workMsP95` se acerca al intervalo de la pantalla (16,7 ms a 60 Hz), esa máquina va a perder frames.

## Resultados

| | Antes | Después |
|---|---|---|
| Cómo cede el motor | `setTimeout(0)` en cada swap + espera girando entre frames | `requestAnimationFrame` una vez por vuelta |
| Trabajo por frame, mediana | 6,2 ms (incluye la espera girando) | **2,2 ms** |
| Trabajo por frame, p95 | 7,3 ms | **3,0 ms** |
| Peor frame (p99,9) | 11,0 ms | 11,9 ms |
| Hilo principal ocupado | 57 % | ~18 % |
| `xash.wasm` | 10,8 MB | **5,9 MB** |
| Frames dibujados por segundo | ~94 ciclos/s (sin sincronía con la pantalla) | ~80, alineados con el refresco |

## Qué cambió

1. **`-O3` al enlazar** el motor (`engine/wscript`) y los side modules (`build/build-wasm.sh`). Antes se enlazaba sin `-O`: Emscripten no pasaba `wasm-opt` y el código que agrega ASYNCIFY quedaba sin optimizar.
2. **Bucle sincronizado con la pantalla** (`zplWebWaitFrame` en `platform/emscripten/zpl_web.c`): los frames se presentan al ritmo del monitor, sin tirones por desfase entre `setTimeout` y el refresco.
3. **Sin espera girando** (`Host_CalcSleep` devuelve 0 en web) y **SDL no cede en cada swap** (`SDL_EMSCRIPTEN_ASYNCIFY=0`).

## Notas

- El tope de FPS sigue siendo `fps_max`. Con una pantalla de 60 Hz el juego dibuja como máximo 60 FPS.
- Con la pestaña oculta el navegador frenaba el bucle a ~1 vuelta/s o menos (medido: 0,4) y la conexión no avanzaba. Desde la Sesión 2 · Ronda 1 el bucle usa tics de un Worker sin rAF: ~50 vueltas/s de fondo.
- Desde la Sesión 2 · Ronda 1, `fps_max` que no divide el refresco da el valor pedido (antes `fps_max 100` daba 80 en 240 Hz) y la opción de fábrica es "Sin límite (según la pantalla)".
- Falta medir en máquinas más lentas.
