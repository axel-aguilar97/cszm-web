#!/bin/bash
# Usuarios de la base. La imagen de MariaDB corre esto UNA sola vez, al crear el volumen db-data vacío.
#   cszm_proxy: dueño del esquema (el proxy aplica las migraciones de server/db/migrations y mods/<id>/sql)
#   cszm_game:  servidores de juego (plugins): leer y escribir datos, sin crear, cambiar ni borrar tablas
# Las contraseñas vienen de server/.env (solo letras, números, - y _). Para cambiarlas después:
#   docker compose -f server/docker-compose.yml exec db mariadb -u root -p
#   ALTER USER 'cszm_game'@'%' IDENTIFIED BY '...';
# Se ejecuta como programa aparte (no "source"): usa el cliente mariadb contra el servidor temporal del arranque.
set -euo pipefail

for szVar in MARIADB_ROOT_PASSWORD CSZM_DB_PROXY_PASSWORD CSZM_DB_GAME_PASSWORD; do
	if [[ ! "${!szVar}" =~ ^[A-Za-z0-9_-]{12,}$ ]]; then
		echo "$szVar: hace falta, de al menos 12 caracteres y solo letras, números, - y _" >&2
		exit 1
	fi
done

MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb --protocol=socket -uroot mysql <<-EOSQL
	CREATE USER 'cszm_proxy'@'%' IDENTIFIED BY '${CSZM_DB_PROXY_PASSWORD}';
	GRANT ALL PRIVILEGES ON \`${MARIADB_DATABASE}\`.* TO 'cszm_proxy'@'%';
	CREATE USER 'cszm_game'@'%' IDENTIFIED BY '${CSZM_DB_GAME_PASSWORD}';
	GRANT SELECT, INSERT, UPDATE, DELETE ON \`${MARIADB_DATABASE}\`.* TO 'cszm_game'@'%';
	FLUSH PRIVILEGES;
EOSQL
echo "cszm: usuarios cszm_proxy y cszm_game creados"
