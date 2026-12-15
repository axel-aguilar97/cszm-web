#!/usr/bin/env bash
# Respaldo de la base (cuentas, baneos, progreso de los mods) en backups/cszm-<fecha>.sql.gz. Guarda los últimos
# CSZM_BACKUP_KEEP (default 14). En el VPS, una vez por día con cron (crontab -e):
#   30 5 * * * cd /opt/cszm-web && bash tools/backup_db.sh >> backups/backup.log 2>&1
# Restaurar (borra lo que haya): gunzip -c backups/cszm-....sql.gz | docker compose -f server/docker-compose.yml \
#   exec -T db sh -c 'MYSQL_PWD=$MARIADB_ROOT_PASSWORD mariadb -uroot cszm'
# Copiá los respaldos también FUERA del VPS (si se pierde la máquina, se pierden con ella).
set -euo pipefail

szRoot="$(cd "$(dirname "$0")/.." && pwd)"
szDir="$szRoot/backups"
iKeep="${CSZM_BACKUP_KEEP:-14}"
mkdir -p "$szDir"
chmod 700 "$szDir"

szFile="$szDir/cszm-$(date -u +%Y%m%d-%H%M%S).sql.gz"
docker compose -f "$szRoot/server/docker-compose.yml" exec -T db \
	sh -c 'MYSQL_PWD=$MARIADB_ROOT_PASSWORD mariadb-dump -uroot --single-transaction --routines --triggers cszm' \
	| gzip > "$szFile.tmp"
mv "$szFile.tmp" "$szFile"
echo "$(date -u +%FT%TZ) respaldo $(basename "$szFile") ($(du -h "$szFile" | cut -f1))"

# Borrar los viejos
ls -1t "$szDir"/cszm-*.sql.gz | tail -n +"$((iKeep + 1))" | xargs -r rm -f
