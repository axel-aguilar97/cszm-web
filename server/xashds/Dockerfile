# Servidor dedicado xashds (32 bits, porque AMXX solo existe en x86)
# + ReGameDLL + Metamod-FWGS + AMXX + ReAPI + YaPB.
# Contexto de build: raíz del repo (docker compose lo configura).

########## 1) Compilar xashds desde el mismo commit del motor ##########
FROM i386/debian:trixie-slim AS engine
RUN apt-get update && apt-get install -y --no-install-recommends \
		build-essential python3 pkg-config ca-certificates git \
	&& rm -rf /var/lib/apt/lists/*
COPY .work/engine /src/engine
WORKDIR /src/engine
RUN python3 ./waf configure -T release --dedicated --enable-bundled-deps --disable-werror \
	&& python3 ./waf build \
	&& python3 ./waf install --destdir=/out

########## 2) Preparar addons (binarios oficiales verificados) ##########
FROM i386/debian:trixie-slim AS addons
RUN apt-get update && apt-get install -y --no-install-recommends \
		unzip xz-utils ca-certificates coreutils \
	&& rm -rf /var/lib/apt/lists/*
COPY vendor/ /vendor/
WORKDIR /vendor
RUN sha256sum -c SHA256SUMS
WORKDIR /stage/cstrike
RUN unzip -q /vendor/regamedll-bin-*.zip -d /tmp/regamedll \
	&& cp -r /tmp/regamedll/bin/linux32/cstrike/. . \
	&& unzip -q /vendor/metamod-fwgs_linux_x86.zip -d . \
	&& tar xzf /vendor/amxmodx-*-base-linux.tar.gz \
	&& tar xzf /vendor/amxmodx-*-cstrike-linux.tar.gz \
	&& unzip -qo /vendor/reapi-bin-*.zip -d . \
	&& tar xJf /vendor/yapb-*-linux.tar.xz

# Compilar los plugins propios con el amxxpc de esta misma versión de AMXX
COPY plugins/ /stage/plugins/
RUN cd addons/amxmodx/scripting \
	&& for szSma in /stage/plugins/*.sma; do \
		szOut="../plugins/$(basename "${szSma%.sma}").amxx"; \
		rm -f "$szOut"; \
		./amxxpc "$szSma" -i"/stage/plugins/include" -o"$szOut"; \
		[ -s "$szOut" ] || { echo "ERROR: no compilo $szSma"; exit 1; }; \
	done

########## 3) Imagen final ##########
FROM i386/debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
		libstdc++6 ca-certificates \
	&& rm -rf /var/lib/apt/lists/* \
	&& useradd -m -u 1000 xash
COPY --from=engine /out/ /opt/xashds/
COPY --from=addons /stage/cstrike/ /opt/zpl/overlay/cstrike/
COPY server/overlay/ /opt/zpl/overlay/
COPY server/xashds/entrypoint.sh /entrypoint.sh
# /var/lib/zpl/yapb-train: volumen con lo que YaPB calcula de cada mapa (ver entrypoint.sh)
RUN chmod +x /entrypoint.sh && mkdir -p /var/lib/zpl/yapb-train \
	&& chown -R xash:xash /opt/xashds /opt/zpl /var/lib/zpl
USER xash
WORKDIR /opt/xashds
EXPOSE 27015/udp
ENTRYPOINT ["/entrypoint.sh"]
CMD ["+maxplayers", "32", "+map", "de_dust2"]
