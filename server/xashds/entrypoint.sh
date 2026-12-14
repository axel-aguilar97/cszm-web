#!/usr/bin/env bash
# Arma los directorios del juego en cada arranque:
#   /game/valve, /game/cstrike  -> recursos de Valve montados en solo lectura (assets/ local)
#   /opt/zpl/overlay            -> ReGameDLL, addons, configs y plugins propios (encima)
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
cp -r --remove-destination /opt/zpl/overlay/. "$szInstall/"
# Algunos tar traen directorios sin permiso de escritura/ejecución (ej. yapb/data/train)
chmod -R u+rwX "$szInstall/cstrike/addons"
mkdir -p "$szInstall/cstrike/logs" "$szInstall/cstrike/addons/amxmodx/logs"

szBinary="$szInstall/xash"
[[ -x "$szBinary" ]] || szBinary="$(find "$szInstall" -maxdepth 1 -type f -perm -u+x -name 'xash*' | head -n1)"
# Secreto compartido con zpl-proxy (IP real de los jugadores web); no se imprime
listExtra=()
if [[ -n "${ZPL_PROXY_SECRET:-}" ]]; then
	listExtra+=(+sv_zpl_proxy_secret "$ZPL_PROXY_SECRET")
fi
bProxy=$([[ ${#listExtra[@]} -gt 0 ]] && echo si || echo no)
# rcon (también llega por el proxy desde la consola del juego); no se imprime
listExtra+=(+rcon_password "${ZPL_RCON_PASSWORD:-}")
echo "Iniciando $szBinary $* (IP real por proxy: $bProxy, rcon: $([[ -n ${ZPL_RCON_PASSWORD:-} ]] && echo si || echo no))"
exec "$szBinary" -dedicated -game cstrike -port 27015 "${listExtra[@]}" "$@"
