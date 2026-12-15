# Guía: poner cszm-web en un VPS

Todo corre en **un solo VPS**: Caddy (página y HTTPS), el proxy, la base y los servidores de juego. Los comandos de
esta guía se corren **en el VPS** por SSH (bash), salvo los marcados "en tu PC".

> **Recursos de Valve.** Para que el juego funcione en el VPS hay que subir `assets/` (tu copia de CS 1.6) y los
> `.pk3` de `dist/packs`. Hasta que todos los recursos sean propios, el sitio tiene que quedar **privado**:
> `CSZM_SITE_ACCESS=allowlist` (el default en producción) y solo cuentas invitadas por vos. Nunca los subas al
> repositorio.

## 0. Lo que tiene que estar antes

| Qué | Detalle |
|---|---|
| VPS | x86-64 (no ARM: AMXX solo existe para x86), Ubuntu 24.04, 2 vCPU y 4 GB para empezar (ver la medición en `s4_r1_multiservidor.md`, Ronda 7), cerca de los jugadores (Santiago, São Paulo o Buenos Aires) |
| Dominio | un registro DNS **A** (ej. `juego.tudominio.com`) apuntando a la IP pública del VPS. Caddy saca el certificado HTTPS solo, pero necesita que el DNS ya apunte |
| App de Discord | en <https://discord.com/developers/applications> > OAuth2 > Redirects, agregar exactamente `https://juego.tudominio.com/auth/discord/callback` |

## 1. Preparar el VPS (una vez)

Docker (instrucciones oficiales: <https://docs.docker.com/engine/install/ubuntu/>). Después:

```bash
sudo usermod -aG docker $USER   # cerrar la sesión SSH y volver a entrar
```

Firewall: solo SSH, la página y el juego.

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw allow 8443/udp
sudo ufw enable
```

Ojo: Docker abre los puertos que publica aunque ufw no los permita. Por eso `docker-compose.prod.yml` publica
solamente 80, 443 y 8443/udp; la base, la API del proxy y los servidores de juego no tienen puertos publicados.

## 2. Bajar el proyecto

```bash
sudo mkdir -p /opt/cszm-web && sudo chown $USER /opt/cszm-web
git clone https://github.com/axel-aguilar97/cszm-web.git /opt/cszm-web
cd /opt/cszm-web
bash tools/fetch_sources.sh   # motor y cliente en .work/ con los parches (la imagen del servidor compila desde ahí)
bash tools/fetch_vendor.sh    # ReGameDLL, Metamod, AMXX, ReAPI, YaPB (verificados con vendor/SHA256SUMS)
```

## 3. Subir lo que no está en el repositorio (en tu PC, PowerShell)

`assets/` (para los servidores) y `dist/` (motor ya compilado y `.pk3`, para la página). Cambiá usuario e IP:

```powershell
scp -r assets dist usuario@IP_DEL_VPS:/opt/cszm-web/
```

Después de reempaquetar o recompilar el motor en tu PC, volvé a subir `dist/` (los jugadores bajan solo lo que cambió).
`dist/engine` trae copias `.br` y `.gz` del motor (las arma `build/build-wasm.sh`): subirlas también, Caddy las sirve
ya comprimidas. Si la imagen `cszm-web/wasm-builder` es anterior a diciembre de 2026, rehacerla (le falta `brotli`):
`docker build -t cszm-web/wasm-builder:7.0.5 -f build/Dockerfile.wasm build`.

## 4. Secretos: `server/.env`

```bash
cp server/.env.example server/.env
chmod 600 server/.env
openssl rand -hex 32   # correrlo una vez por cada secreto y pegar el resultado
nano server/.env
```

| Variable | Valor |
|---|---|
| `CSZM_DOMAIN` | `juego.tudominio.com` (sin `https://`) |
| `CSZM_PUBLIC_IP` | IP pública del VPS |
| `CSZM_SITE_ACCESS` | `allowlist` |
| `CSZM_AUTH_SECRET`, `CSZM_PROXY_SECRET` | `openssl rand -hex 32` (uno distinto cada uno) |
| `CSZM_DB_ROOT_PASSWORD`, `CSZM_DB_PROXY_PASSWORD`, `CSZM_DB_GAME_PASSWORD` | `openssl rand -hex 24` (distintos) |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | de la app de Discord |
| `CSZM_RCON_PASSWORD` | vacío (apagado) o `openssl rand -hex 24` |
| `CSZM_AUTH_DEV` | `0` |

Si falta alguno, `docker compose` no arranca y dice cuál. Las contraseñas de la base se aplican al crearla: cambiarlas
después requiere `ALTER USER` dentro de la base.

## 5. Arrancar

```bash
python3 tools/gen_servers.py
docker compose -f server/docker-compose.yml -f server/docker-compose.prod.yml up -d --build
docker compose -f server/docker-compose.yml -f server/docker-compose.prod.yml ps
```

La primera vez tarda (compila el servidor). En los logs del proxy tiene que aparecer `acceso: allowlist` y
`base: conectada`; en los de `web`, el certificado obtenido para tu dominio:

```bash
docker compose -f server/docker-compose.yml -f server/docker-compose.prod.yml logs -f proxy web
```

## 6. Dar acceso a una cuenta

La persona entra al sitio e inicia sesión con Discord (así su cuenta queda en la base). Después:

```bash
docker compose -f server/docker-compose.yml exec db sh -c 'MYSQL_PWD=$MARIADB_ROOT_PASSWORD mariadb -uroot cszm'
```

```sql
SELECT id, name, last_login_at FROM accounts ORDER BY last_login_at DESC LIMIT 10;
INSERT INTO site_access (account_id, note) VALUES ('DISCORD_...', 'quién es');
```

Sin acceso, la página muestra el inicio pero "Jugar" queda deshabilitado con el motivo, y los `.pk3` responden 403.

## 7. Respaldos de la base

```bash
crontab -e
```

```
30 5 * * * cd /opt/cszm-web && bash tools/backup_db.sh >> backups/backup.log 2>&1
```

Guarda los últimos 14 en `backups/`. **Copialos también fuera del VPS** de vez en cuando (en tu PC):

```powershell
scp -r usuario@IP_DEL_VPS:/opt/cszm-web/backups .\backups-vps
```

## 8. Actualizar

```bash
cd /opt/cszm-web
git pull
bash tools/fetch_sources.sh            # solo si cambiaron patches/ o versions.env
python3 tools/gen_servers.py
docker compose -f server/docker-compose.yml -f server/docker-compose.prod.yml up -d --build
```

Y si cambiaron el motor o los recursos: volver a subir `dist/` desde tu PC (paso 3).

## 9. Comprobar que todo anda

- [ ] `https://juego.tudominio.com` abre con candado (certificado válido).
- [ ] Sin sesión: el inicio dice que el sitio es privado y "Jugar" está deshabilitado.
- [ ] Con una cuenta en `site_access`: entra y juega; en el MOTD aparece el nombre del servidor.
- [ ] `https://juego.tudominio.com/packs/manifest.json` sin sesión responde 403.
- [ ] Desde afuera, el puerto 8080 no responde y la base no es accesible.
- [ ] `bash tools/backup_db.sh` crea un archivo en `backups/`.
