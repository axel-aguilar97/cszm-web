#!/usr/bin/env bash
# Arma los directorios del juego en cada arranque:
#   /game/valve, /game/cstrike  -> recursos de Valve montados en solo lectura (assets/ local)
#   /opt/cszm/overlay            -> ReGameDLL, addons, configs y plugins propios (encima)
set -euo pipefail

szInstall=/opt/xashds

for szGame in valve cstrike; do
	if [[ ! -f "/game/$szGame/liblist.gam" ]]; then
		echo "Falta /game/$szGame (montar assets/$szGame en solo lectura)" >&2
		exit 1
	fi
	rm -rf "${szInstall:?}/$szGame"
	mkdir -p "$szInstall/$szGame"
	# Árbol de enlaces simbólicos: no copia 700 MB en cada arranque
	cp -rs "/game/$szGame/." "$szInstall/$szGame/"
done

# El overlay reemplaza los enlaces por archivos reales (copia, no enlace)
cp -r --remove-destination /opt/cszm/overlay/. "$szInstall/"
# Algunos tar traen directorios sin permiso de escritura/ejecución (ej. yapb/data/train)
chmod -R u+rwX "$szInstall/cstrike/addons"
mkdir -p "$szInstall/cstrike/logs" "$szInstall/cstrike/addons/amxmodx/logs"

# YaPB guarda en data/train lo que calcula de cada mapa (vistable, matriz de distancias, experiencia). Como
# cstrike/ se rearma en cada arranque, sin esto la vistable se reconstruía siempre (~5 min de CPU y bots que ven
# peor mientras tanto). Se guarda en un volumen (docker-compose.yml) y data/train pasa a ser un enlace a él.
szYapbTrain="$szInstall/cstrike/addons/yapb/data/train"
szYapbStore=/var/lib/cszm/yapb-train
if [[ -d "$szYapbStore" && -w "$szYapbStore" ]]; then
	if [[ -d "$szYapbTrain" && ! -L "$szYapbTrain" ]]; then
		cp -rn "$szYapbTrain/." "$szYapbStore/" # lo que trae YaPB, sin pisar lo ya calculado
		rm -rf "$szYapbTrain"
	fi
	ln -sfn "$szYapbStore" "$szYapbTrain"
else
	echo "Aviso: sin volumen en $szYapbStore, YaPB va a recalcular la vistable en cada arranque" >&2
fi

# Bots del mod: yapb.cfg (el que trae YaPB) se ejecuta después de server.cfg y pisa sus yb_*. Cada mod guarda solo
# los valores que cambia en addons/yapb/conf/mod_overrides.cfg ('yb_cvar "valor"' por línea) y acá se aplican sobre
# yapb.cfg: se reemplaza la línea de ese cvar o, si no está, se agrega al final.
szYapbConf="$szInstall/cstrike/addons/yapb/conf"
if [[ -f "$szYapbConf/mod_overrides.cfg" && -f "$szYapbConf/yapb.cfg" ]]; then
	awk '
		NR == FNR {
			if ($1 ~ /^yb_[A-Za-z0-9_]+$/) { mapValue[$1] = $0; listOrder[++iCount] = $1 }
			next
		}
		($1 in mapValue) { print mapValue[$1]; mapDone[$1] = 1; next }
		{ print }
		END { for (i = 1; i <= iCount; i++) if (!(listOrder[i] in mapDone)) print mapValue[listOrder[i]] }
	' "$szYapbConf/mod_overrides.cfg" "$szYapbConf/yapb.cfg" > "$szYapbConf/yapb.cfg.tmp"
	mv "$szYapbConf/yapb.cfg.tmp" "$szYapbConf/yapb.cfg"
	echo "YaPB: $(grep -c '^[[:space:]]*yb_' "$szYapbConf/mod_overrides.cfg") valores del mod aplicados a yapb.cfg"
fi

# Datos de esta instancia (docker-compose.yml): nombre visible, cupo y mapa inicial. server.cfg es del mod y se
# ejecuta en cada cambio de mapa; termina con "exec instance.cfg", así el nombre de la instancia gana siempre.
szServerName="${CSZM_SERVER_NAME:-cszm-web}"
szServerName="${szServerName//[\"\\;]/}" # sin comillas, barras ni ";" (romperían el cfg)
printf '// Generado por entrypoint.sh en cada arranque\nhostname "%s"\n' "$szServerName" > "$szInstall/cstrike/instance.cfg"
# Id del servidor y base de datos para los plugins propios (plugins/common/include/cszm_db.inc). Archivo solo legible
# por el usuario del servidor; la contraseña no se imprime ni pasa por cvars (cvarlist no la muestra).
szServerConfig="$szInstall/cstrike/addons/amxmodx/configs/cszm_server.ini"
(
	umask 077
	printf '; Generado por entrypoint.sh en cada arranque (variables CSZM_* de docker compose)\n' > "$szServerConfig"
	for szPair in "server_id=${CSZM_SERVER_ID:-}" "db_host=${CSZM_DB_HOST:-}" "db_name=${CSZM_DB_NAME:-}" \
		"db_user=${CSZM_DB_USER:-}" "db_password=${CSZM_DB_PASSWORD:-}"; do
		printf '%s\n' "${szPair//[$'\r\n']/}" >> "$szServerConfig"
	done
)
echo "Servidor ${CSZM_SERVER_ID:-?}: base de datos $([[ -n ${CSZM_DB_HOST:-} ]] && echo "en ${CSZM_DB_HOST}" || echo "apagada")"
listInstance=(+maxplayers "${CSZM_MAX_PLAYERS:-32}" +map "${CSZM_START_MAP:-de_dust2}")

szBinary="$szInstall/xash"
[[ -x "$szBinary" ]] || szBinary="$(find "$szInstall" -maxdepth 1 -type f -perm -u+x -name 'xash*' | head -n1)"
# Secreto compartido con cszm-proxy (IP real de los jugadores web) y rcon: van en un cfg solo legible por el
# servidor y se cargan con +exec. En la línea de comandos cualquier usuario del VPS los veía con "ps".
# Vacíos = IP real por proxy y rcon apagados. No se imprimen.
szSecretsConfig="$szInstall/cstrike/cszm_secrets.cfg"
(
	umask 077
	szProxySecret="${CSZM_PROXY_SECRET:-}"
	szRconPassword="${CSZM_RCON_PASSWORD:-}"
	printf '// Generado por entrypoint.sh en cada arranque: no editar ni copiar\nsv_cszm_proxy_secret "%s"\nrcon_password "%s"\n' \
		"${szProxySecret//[$'\r\n\"']/}" "${szRconPassword//[$'\r\n\"']/}" > "$szSecretsConfig"
)
listExtra=(+exec cszm_secrets.cfg)
bProxy=$([[ -n ${CSZM_PROXY_SECRET:-} ]] && echo si || echo no)
echo "Iniciando $szBinary (mod ${CSZM_MOD:-?}, \"$szServerName\", ${listInstance[*]}) $* (IP real por proxy: $bProxy, rcon: $([[ -n ${CSZM_RCON_PASSWORD:-} ]] && echo si || echo no))"
exec "$szBinary" -dedicated -game cstrike -port 27015 "${listExtra[@]}" "${listInstance[@]}" "$@"
