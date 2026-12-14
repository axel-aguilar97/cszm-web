#!/usr/bin/env bash
# Corre DENTRO de la imagen zpl-web/wasm-builder.
#   /src/engine, /src/client -> clones de trabajo (.work/)
#   /build                   -> volumen con los directorios intermedios
#   /dist                    -> salida final (dist/engine en el repo)
# Uso: build-wasm.sh [engine|client|all]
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

case "$szTarget" in
	engine) buildEngine ;;
	client) buildClient ;;
	all)    buildEngine; buildClient ;;
	*) echo "uso: $0 [engine|client|all]" >&2; exit 2 ;;
esac

echo "== salida =="
find /dist -type f \( -name '*.wasm' -o -name '*.js' -o -name '*.so' \) -printf '%10s  %P\n' | sort -k2
