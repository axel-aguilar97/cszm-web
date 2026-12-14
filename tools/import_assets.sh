#!/usr/bin/env bash
# Copia valve/ y cstrike/ de tu instalación de Steam a assets/ (SOLO uso local, git-ignored).
# Nunca modifica la carpeta de Steam.
#   ./tools/import_assets.sh ["/c/Program Files (x86)/Steam/steamapps/common/Half-Life"]
set -euo pipefail

szRoot="$(cd "$(dirname "$0")/.." && pwd)"
szSteam="${1:-/c/Program Files (x86)/Steam/steamapps/common/Half-Life}"
szDest="$szRoot/assets"

for szGame in valve cstrike; do
	if [[ ! -f "$szSteam/$szGame/liblist.gam" ]]; then
		echo "No encuentro $szSteam/$szGame/liblist.gam" >&2
		exit 1
	fi
done

mkdir -p "$szDest"
for szGame in valve cstrike; do
	echo "copiando $szGame ..."
	rm -rf "$szDest/$szGame"
	cp -r "$szSteam/$szGame" "$szDest/$szGame"
done

# Binarios nativos de Windows/Steam que no sirven ni en xashds ni en la web
rm -rf "$szDest"/cstrike/{cl_dlls,dlls}/*.dll "$szDest"/valve/{cl_dlls,dlls}/*.dll 2>/dev/null || true
du -sh "$szDest"/*
