# Zombie Levels Web — Ronda 2 — Auditoría de plugins ZPL v5 para xashds

> Fuente: `D:\AMXX\Mi comunidad\Zombie Plague Levels v5\cstrike\addons\amxmodx\scripting` (65 plugins `zpl5_*.sma`, ~2 MB de Pawn).
> Fecha: 14/12/2026. Destino: xashds + ReGameDLL 5.30 + Metamod-FWGS + AMXX 1.10 + ReAPI 5.29 (sin ReHLDS).

## Resumen

| Resultado | Plugins |
|---|---|
| 🟢 **Deberían funcionar sin cambios** | 63 de 65 |
| 🟡 **Hay que adaptar** | 2: `zpl5_semiclip`, `zpl5_zbots` (usan `RH_SV_AllowPhysent`) |
| 🔴 **No funcionan** | 0 |

El mod depende casi por completo de **ReGameDLL** (`RG_*`, `get_member`/`set_member`), y eso **sí funciona sin ReHLDS**.

## Detalle por categoría

### Includes y módulos
| Include | Plugins | Estado en xashds |
|---|---|---|
| `amxmodx`, `amxmisc` | 65 / 42 | 🟢 |
| `reapi` | 51 | 🟢 Solo la API de ReGameDLL (ver abajo) |
| `fakemeta` | 21 | 🟢 A validar en la prueba: `FM_AddToFullPack`, `FM_CmdStart`, `FM_EmitSound`, `FM_TraceLine`, `FM_ClientKill` |
| `hamsandwich` | 14 | 🟢 Los *offsets* de ReGameDLL Linux son los mismos (el binario del juego no cambia) |
| `sqlx` | 16 | 🟢 Requiere el módulo MySQL de AMXX (i386) y acceso a la base |
| `engine` | 5 | 🟢 |
| `geoip` | 1 | 🟢 Con el proxy, **la IP que ve el servidor es la del proxy** → el proxy debe informar la IP real (ver pendientes) |
| `oldmenu`, `zpl5*`, `zpl5_dg_accounts` | — | 🟢 Includes propios |

### ReAPI
- **Hooks `RG_*` (31 distintos):** `RG_CBasePlayer_Killed`, `TakeDamage`, `TraceAttack`, `Spawn`, `ResetMaxSpeed`, `RG_CSGameRules_*`, `RG_RoundEnd`, `RG_ShowMenu`, `RG_ShowVGUIMenu`, granadas, etc. → 🟢 **Funcionan**: los aporta ReGameDLL.
- **`get_member` / `set_member` / `*_game` (199 usos):** 🟢 Miembros de ReGameDLL.
- **Natives `rh_*`:** ninguno. ✅
- **Hooks `RH_*`:** solo **`RH_SV_AllowPhysent`**, en 2 plugins → 🟡

### 🟡 `RH_SV_AllowPhysent` (semiclip)
| Plugin | Uso | Qué pasa en xashds |
|---|---|---|
| `zpl5_semiclip.sma` | Los humanos se atraviesan entre sí | `RegisterHookChain` falla → el plugin ya lo **loguea y sigue**: los humanos chocan entre sí. |
| `zpl5_zbots.sma` | Los zombies reales no chocan con los bots | Igual: se loguea y los zombies chocan con los bots. |

**No rompe el servidor** (los dos plugins ya manejan la falta del hook), pero se pierde una mecánica clave del Zombie Plague. Opciones:
1. **Semiclip clásico por AMXX** (funciona en cualquier motor): cambiar `solid` en `FM_PlayerPreThink`/`PostThink` + `FM_AddToFullPack`. Conocido y probado, aunque menos preciso que el hook.
2. **Agregar el hook al motor** (lo controlamos): un *callback* en la construcción de *physents* de xashds, expuesto con un mini-módulo de AMXX. Es el comportamiento idéntico, pero implica mantener C en el motor y en un módulo.

**Recomendación:** opción 1 para el Hito 0. Evaluar la 2 si la precisión no alcanza.

### Identidad (`get_user_authid`)
- Se usa en `zpl5_admin_modes` (solo como respaldo cuando no hay cuenta) y en `zpl5_chat` (logs).
- En xashds el formato es `ID_<hash>`, que **genera el cliente** (se puede falsificar), o `ID_BOT`/`ID_LAN`. Como el mod ya usa **cuentas propias** (`zpl5_dg_accounts`), el impacto es bajo. Con el login web, la cuenta pasa a ser la identidad principal.

### Mensajes en pantalla
- `set_dhudmessage`/`show_dhudmessage` (22 usos) y `ShowSyncHudMsg` (10). DHUD usa los mensajes *director* del protocolo: **a validar** que cs16-client los dibuje igual en la web.

## Pendientes que salen de la auditoría
1. **IP real detrás del proxy:** `geoip` y cualquier control por IP verían la IP del proxy. El proxy debe pasar la IP real del jugador (por ejemplo, en `setinfo` o en un comando de servidor). Se suma a la Fase H.
2. **Módulo MySQL** de AMXX 1.10 (i386) en la imagen del servidor.
3. **Validar en la prueba integral:** fakemeta (`AddToFullPack`, `CmdStart`), DHUD y que `zpl5_semiclip`/`zpl5_zbots` logueen la falta del hook sin errores.
