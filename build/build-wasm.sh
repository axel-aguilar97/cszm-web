#!/usr/bin/env bash
# Corre DENTRO de la imagen cszm-web/wasm-builder.
#   /src/engine, /src/client -> clones de trabajo (.work/)
#   /build                   -> volumen con los directorios intermedios
#   /dist                    -> salida final (dist/engine en el repo)
# Uso: build-wasm.sh [engine|client|all|finish]
#   finish: solo recorta cstrike/extras.pk3 y rehace manifest.json (lo hacen también los otros)
set -euo pipefail

szTarget="${1:-all}"
iJobs="$(nproc)"

buildEngine() {
	cd /src/engine
	# LINKFLAGS -O3: wasm-opt también en los side modules del motor (ref, filesystem)
	CC=emcc CXX=em++ AR=emar RANLIB=emranlib LINKFLAGS="-O3" \
		python3 ./waf configure -T release -o /build/engine --disable-werror
	python3 ./waf build -j"$iJobs"
	python3 ./waf install --destdir=/build/engine-install
	mkdir -p /dist
	# El main module no se instala (install_path=None en emscripten): se copia desde el build
	cp /build/engine/engine/xash.js /build/engine/engine/xash.wasm /dist/
	find /build/engine-install -name '*.so' -exec cp {} /dist/ \;
	mkdir -p /dist/valve
	cp /build/engine-install/valve/extras.pk3 /dist/valve/
}

buildClient() {
	emcmake cmake -S /src/client -B /build/client -G Ninja \
		-DCMAKE_BUILD_TYPE=Release \
		-DBUILD_SERVER=OFF -DBUILD_CLIENT=ON -DBUILD_MAINUI=ON -DMAINUI_USE_STB=ON \
		-DCMAKE_POSITION_INDEPENDENT_CODE=ON \
		-DCMAKE_SHARED_LINKER_FLAGS="-sSIDE_MODULE=1 -O3" \
		-DCMAKE_MODULE_LINKER_FLAGS="-sSIDE_MODULE=1 -O3"
	cmake --build /build/client -j"$iJobs"
	cmake --install /build/client --prefix /build/client-install
	mkdir -p /dist/cstrike
	cp -r /build/client-install/. /dist/
}

# cstrike/extras.pk3 de cs16-client trae cosas que el cliente web no usa: mapas y sonidos de entrenamiento,
# chatter de bots (el servidor no lo tiene: YaPB usa la radio) y addons de servidor. Se reescribe sin eso y
# comprimido (viene sin comprimir).
trimClientExtras() {
	[[ -f /dist/cstrike/extras.pk3 ]] || return 0
	python3 - /dist/cstrike/extras.pk3 <<'PY'
import os, sys, zipfile
szPath = sys.argv[1]
listDrop = ("maps/tr_", "sound/training/", "sound/radio/bot/", "addons/")
iBefore = os.path.getsize(szPath)
with zipfile.ZipFile(szPath) as zipIn, zipfile.ZipFile(szPath + ".tmp", "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zipOut:
	for info in zipIn.infolist():
		if not info.filename.lower().startswith(listDrop):
			zipOut.writestr(info.filename, zipIn.read(info))
os.replace(szPath + ".tmp", szPath)
print(f"cstrike/extras.pk3: {iBefore / 1048576:.1f} MB -> {os.path.getsize(szPath) / 1048576:.1f} MB")
PY
}

# manifest.json: tamaño y hash corto de cada archivo. La página pide /engine/<archivo>?v=<hash> y lo guarda en
# la caché del navegador; si el archivo cambia, cambia el hash y se baja de nuevo.
writeManifest() {
	python3 - /dist <<'PY'
import hashlib, json, os, sys
szRoot = sys.argv[1]
listFiles = []
for szDir, _, listNames in os.walk(szRoot):
	for szName in listNames:
		szPath = os.path.join(szDir, szName)
		szRel = os.path.relpath(szPath, szRoot).replace(os.sep, "/")
		if szRel == "manifest.json" or szRel.endswith((".br", ".gz")):
			continue
		with open(szPath, "rb") as fileIn:
			szHash = hashlib.sha256(fileIn.read()).hexdigest()[:12]
		listFiles.append({"file": szRel, "size": os.path.getsize(szPath), "hash": szHash})
listFiles.sort(key=lambda entry: entry["file"])
with open(os.path.join(szRoot, "manifest.json"), "w") as fileOut:
	json.dump({"files": listFiles}, fileOut, indent=2)
PY
}

# Copias .br y .gz del motor y los .so (no de los .pk3: ya vienen comprimidos por dentro). Caddy las sirve con
# "precompressed" (server/web/Caddyfile): una descarga nueva del motor baja de ~5,9 a ~1,6 MB y Caddy no comprime en
# cada pedido. Se rehacen siempre: una copia vieja serviría un motor que no coincide con el manifest.
compressEngine() {
	find /dist -type f \( -name '*.br' -o -name '*.gz' \) -delete
	find /dist -type f \( -name '*.wasm' -o -name '*.js' -o -name '*.so' \) -print0 | while IFS= read -r -d '' szPath; do
		brotli -q 11 -f -o "$szPath.br" "$szPath"
		gzip -9 -k -f -n "$szPath"
	done
}

case "$szTarget" in
	engine) buildEngine ;;
	client) buildClient ;;
	all)    buildEngine; buildClient ;;
	finish) ;;
	*) echo "uso: $0 [engine|client|all|finish]" >&2; exit 2 ;;
esac
trimClientExtras
writeManifest
compressEngine

echo "== salida =="
find /dist -type f \( -name '*.wasm' -o -name '*.js' -o -name '*.so' -o -name '*.br' \) -printf '%10s  %P\n' | sort -k2
