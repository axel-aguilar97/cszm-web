#!/usr/bin/env bash
# Descarga los binarios oficiales del servidor (versiones de versions.env) a vendor/
# y verifica/genera vendor/SHA256SUMS.
#   ./tools/fetch_vendor.sh          -> descarga lo que falte y verifica contra SHA256SUMS
#   ./tools/fetch_vendor.sh --pin    -> (re)genera SHA256SUMS con lo descargado
set -euo pipefail

szRoot="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck disable=SC1091
source "$szRoot/versions.env"
szVendor="$szRoot/vendor"
mkdir -p "$szVendor"

downloadFile() {
	local szUrl="$1"
	local szFile="$szVendor/$(basename "$szUrl")"
	if [[ -s "$szFile" ]]; then
		echo "ya existe: $(basename "$szFile")"
		return
	fi
	echo "descargando: $szUrl"
	curl -fL --retry 3 -o "$szFile.part" "$szUrl"
	mv "$szFile.part" "$szFile"
}

for szUrl in "$REGAMEDLL_URL" "$REAPI_URL" "$METAMOD_FWGS_URL" "$AMXX_BASE_URL" "$AMXX_CSTRIKE_URL" "$YAPB_URL"; do
	downloadFile "$szUrl"
done

cd "$szVendor"
if [[ "${1:-}" == "--pin" || ! -f SHA256SUMS ]]; then
	sha256sum -- *.zip *.tar.gz *.tar.xz > SHA256SUMS
	echo "SHA256SUMS generado:"
	cat SHA256SUMS
else
	sha256sum -c SHA256SUMS
fi
