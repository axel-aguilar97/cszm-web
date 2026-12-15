# Guía: arrancar todo en tu PC y probar a mano

Todo se corre en **PowerShell**, parado en la raíz del proyecto (`D:\AMXX\Mi comunidad\Zombie Levels Web`, o como se
llame la carpeta después de renombrarla). Todo queda solo en tu PC (`localhost`): nada se publica.

## 0. Lo que tiene que estar una sola vez

| Qué | Cómo saber si está |
|---|---|
| Docker Desktop abierto (la ballena en la bandeja, sin errores) | `docker version` responde *Server* |
| Node.js y Python | `node -v` y `python --version` |
| Dependencias de la página | existe `web\node_modules` (si no: `npm --prefix web install`) |
| Recursos de tu CS 1.6 | existen `assets\valve` y `assets\cstrike` (nunca van al repo) |
| Motor compilado | existe `dist\engine\xash.wasm` (si no, ver el paso 6) |
| `server\.env` | copia de `server\.env.example` con tus valores (es opcional en local; sin él se usan los de desarrollo) |

Si PowerShell no encuentra `docker`, agregalo al PATH de esa ventana:

```powershell
$env:Path = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin;$env:Path"
```

## 1. Arrancar (el día a día)

Paso a paso, en este orden:

1. Generar los servicios de los servidores desde `servers\servers.json` (solo hace falta si lo editaste, pero no molesta):

```powershell
python tools/gen_servers.py
```

2. Empaquetar los recursos que baja el navegador (solo si cambiaste mapas, `content\` o `mods\<id>\content\`; si nada
   cambió, da los mismos paquetes y los jugadores no vuelven a bajar nada):

```powershell
python tools/pack_assets.py
```

3. Levantar el proxy y los servidores de juego (la primera vez, o después de tocar plugins o configs, tarda más porque
   arma las imágenes):

```powershell
docker compose -f server/docker-compose.yml up -d --build
```

4. Levantar la página (deja esa ventana abierta; se corta con `Ctrl+C`):

```powershell
npm --prefix web run dev
```

5. Abrir <http://localhost:5173> en el navegador.

## 2. Ver que todo esté vivo

Contenedores (tienen que estar `running`: `db` (además `healthy`), `proxy`, `dev-1`, `dev-2`):

```powershell
docker compose -f server/docker-compose.yml ps
```

Estado que ve la página (nombre, mapa, jugadores, `online`):

```powershell
Invoke-RestMethod http://127.0.0.1:8080/api/servers | Format-Table
```

Registro de un servidor o del proxy (`Ctrl+C` para dejar de seguirlo):

```powershell
docker compose -f server/docker-compose.yml logs -f dev-1
```

```powershell
docker compose -f server/docker-compose.yml logs -f proxy
```

En el log del servidor tienen que aparecer, al arrancar: `Iniciando ... (mod dev, "cszm-web - DEV", ...)` y
`YaPB: 1 valores del mod aplicados a yapb.cfg` y `Servidor dev-1: base de datos en db`. En el del proxy, al arrancar:
`base: conectada a db:3306/cszm`; al entrar alguien: `canal abierto -> dev-1`.

Mirar la base (consola de MariaDB con el usuario root; `exit` para salir):

```powershell
docker compose -f server/docker-compose.yml exec db sh -c 'MYSQL_PWD=$MARIADB_ROOT_PASSWORD mariadb -uroot cszm'
```

Por ejemplo: `SELECT * FROM accounts;`, `SELECT * FROM bans;`, `SELECT name FROM schema_migrations;`.

## 3. Pruebas a mano

Marcá cada una. Entre paréntesis, la ronda que la agregó.

**Inicio**
- [ ] La lista muestra los dos servidores con nombre, mod, mapa y `0/32` / `0/16` (r3).
- [ ] Elegir uno cambia la dirección a `?server=<id>`; al recargar sigue elegido (r3).
- [ ] "Invitar amigos" copia un enlace; abrirlo en otra pestaña elige ese servidor (r3).
- [ ] `http://localhost:5173/?server=nope` avisa que no existe y elige el primero; el aviso se va al elegir otro (r3).

**Entrar a jugar**
- [ ] Con un apodo, "Jugar" baja los recursos y entra al servidor elegido; el MOTD dice su nombre (r1, r3).
- [ ] En la lista (otra pestaña) ese servidor pasa a `1/32` (r3).
- [ ] No entra ningún bot (`yb_quota 0` del mod dev) (r2).
- [ ] "Salir al inicio" vuelve con el mismo servidor elegido (r3).
- [ ] La segunda vez que entrás casi no baja nada: los paquetes quedan guardados (r4). En DevTools > Red, filtro
      `packs`: los `.pk3` no deberían volver a pedirse salvo que hayas reempaquetado algo que cambió.

**Servidor caído**
- [ ] Apagá uno: `docker compose -f server/docker-compose.yml stop dev-2`. En unos 15 s la lista lo muestra
      "Fuera de línea" y "Jugar" queda deshabilitado si está elegido (r3).
- [ ] Prendelo de nuevo: `docker compose -f server/docker-compose.yml start dev-2`. Vuelve solo (r3).

**Recursos propios de un mod (r4)**
- [ ] Poné un archivo en `mods\dev\content\cstrike\` (por ejemplo `prueba.cfg` con `echo "hola desde el mod"`),
      corré `python tools/pack_assets.py` (tiene que aparecer `mod-dev.pk3`) y entrá con `?dev` (paso 4 abajo):
      `cszm.cmd('exec prueba.cfg')` escribe el mensaje en el log.
- [ ] Para que el **servidor** también lo tenga, reconstruí la imagen: `docker compose -f server/docker-compose.yml up -d --build`.
- [ ] Al terminar, borrá el archivo y volvé a empaquetar (`mod-dev.pk3` se borra solo).

**Base de datos y baneos (r6)**
- [ ] Iniciá sesión con Discord: en la base aparece tu cuenta (`SELECT * FROM accounts;`).
- [ ] Baneá tu IP de invitado solo en `dev-1` (cerrá sesión antes):
      `INSERT INTO bans (ip, server_id, reason) VALUES ('172.18.0.1', 'dev-1', 'prueba');`
      (es la IP con la que te ve el proxy en local; en el log del proxy figura como `ip real`).
      Al jugar en `dev-1` la página dice "Estás baneado de este servidor. Motivo: prueba. Es permanente."; en `dev-2`
      entrás normal.
- [ ] Desbaneo: `UPDATE bans SET revoked_at = UTC_TIMESTAMP() WHERE reason = 'prueba';` y ya entrás.

**Modo depuración**
- [ ] Entrar con `http://localhost:5173/?server=dev-1&dev` agrega: consola del motor, log con F1 y el objeto `cszm` en
      DevTools (`cszm.cmd('status')`, `cszm.stats()`, `cszm.frameStats()`). Solo funciona con `npm run dev`, nunca en el
      sitio publicado.

## 4. Cambios típicos y qué volver a correr

| Cambiaste... | Volvé a correr |
|---|---|
| `servers\servers.json` (agregar o editar un servidor) | `python tools/gen_servers.py` y `docker compose ... up -d --build` (el proxy relee la lista al arrancar: `docker compose -f server/docker-compose.yml restart proxy`) |
| un plugin `.sma` (`plugins\common` o `mods\<id>\plugins`) o un cfg de `overlay\` | `docker compose -f server/docker-compose.yml up -d --build` |
| `mods\<id>\mod.json` (mapas) | `python tools/pack_assets.py` y `gen_servers.py` (valida que el mapa inicial esté en la lista) |
| `content\` o `mods\<id>\content\` | `python tools/pack_assets.py` (página) y `up -d --build` (servidor) |
| `web\src\` | nada: Vite recarga solo |
| `proxy\*.go` | `docker compose -f server/docker-compose.yml up -d --build proxy` |
| tablas: un `.sql` nuevo en `server\db\migrations\` (común) o `mods\<id>\sql\` (del mod) | `docker compose -f server/docker-compose.yml restart proxy` (aplica las migraciones nuevas; nunca editar una ya aplicada) |
| el motor (`.work\engine`, `.work\client`, `patches\`) | el paso 6 |

Para agregar un servidor: copiá un bloque en `servers\servers.json` con otro `id` (minúsculas, números y guiones),
`name`, `mod`, `maxPlayers` (1–32) y `map` (tiene que estar en el `mod.json` de ese mod), y seguí la primera fila de
la tabla.

## 5. Apagar

Página: `Ctrl+C` en su ventana. Servidores y proxy:

```powershell
docker compose -f server/docker-compose.yml down
```

`down` no borra nada guardado: ni la **base de datos** (volumen `db-data`: cuentas, baneos, progreso) ni la experiencia
de los bots (volúmenes `yapb-*`). Con `-v` se borra **todo eso**: no lo uses salvo que quieras empezar de cero.

## 6. Recompilar el motor (solo si lo tocaste)

Tarda varios minutos. Usa el volumen `cszm-wasm-build` como caché:

```powershell
$sRoot = (Get-Location).Path
```

```powershell
docker run --rm -v "$sRoot\.work\engine:/src/engine" -v "$sRoot\.work\client:/src/client" -v cszm-wasm-build:/build -v "$sRoot\dist\engine:/dist" -v "$sRoot\build:/scripts:ro" cszm-web/wasm-builder:7.0.5 bash /scripts/build-wasm.sh all
```

## 7. Problemas comunes

| Síntoma | Causa probable |
|---|---|
| `npm run dev` dice que el puerto 5173 está ocupado | ya hay otra página corriendo (otra ventana o una sesión de Claude): cerrala o usá esa |
| La lista dice "No se pudo obtener la lista de servidores" o sale vacía | el proxy no está corriendo: `docker compose ... ps` y `logs proxy` |
| Un servidor queda "Fuera de línea" | mirá `logs dev-1`: suele ser un plugin que no compiló o un mapa que falta en `assets\cstrike\maps` |
| "Faltan los recursos del mod ..." al jugar | no corriste `python tools/pack_assets.py` después de agregar el mod |
| Entran bots que no esperabas | el `yb_quota` va en `mods\<id>\overlay\cstrike\addons\yapb\conf\mod_overrides.cfg`, no en `server.cfg` |
| `docker` no se reconoce | el PATH del paso 0 |
| El proxy se reinicia solo y el log dice `base: no responde` o `Access denied` | la base no terminó de arrancar, o cambiaste una contraseña de la base en `server\.env` después de crear el volumen (ver la Ronda 6 en `docs\s4_r1_multiservidor.md`) |
