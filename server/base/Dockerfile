# Servidor dedicado xashds (32 bits, porque AMXX solo existe en x86)
# + ReGameDLL + Metamod-FWGS + AMXX + ReAPI + YaPB.
# Contexto de build: raíz del repo (docker compose lo configura).
#
# Dos imágenes desde este archivo:
#   target "base": motor + addons + plugins comunes (plugins/common). Igual para todos los mods.
#   target "mod" (build arg MOD=<id>): base + mods/<id> (plugins, configs y recursos del mod).
# Docker reutiliza las capas de la base entre mods: construir otro mod solo agrega su parte.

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

# Plugins comunes: sus includes quedan junto a los de AMXX para que los mods los usen con #include
COPY plugins/common/ /stage/common/
RUN cp /stage/common/include/*.inc addons/amxmodx/scripting/include/ \
	&& cd addons/amxmodx/scripting \
	&& for szSma in /stage/common/*.sma; do \
		szOut="../plugins/$(basename "${szSma%.sma}").amxx"; \
		rm -f "$szOut"; \
		./amxxpc "$szSma" -o"$szOut"; \
		[ -s "$szOut" ] || { echo "ERROR: no compilo $szSma"; exit 1; }; \
	done

########## 3) Imagen base (sin mod) ##########
FROM i386/debian:trixie-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends \
		libstdc++6 ca-certificates \
	&& rm -rf /var/lib/apt/lists/* \
	&& useradd -m -u 1000 xash
COPY --from=engine /out/ /opt/xashds/
COPY --from=addons /stage/cstrike/ /opt/cszm/overlay/cstrike/
COPY server/base/overlay/ /opt/cszm/overlay/
COPY server/base/entrypoint.sh /entrypoint.sh
# /var/lib/cszm/yapb-train: volumen con lo que YaPB calcula de cada mapa (ver entrypoint.sh)
RUN chmod +x /entrypoint.sh && mkdir -p /var/lib/cszm/yapb-train \
	&& chown -R xash:xash /opt/xashds /opt/cszm /var/lib/cszm
USER xash
WORKDIR /opt/xashds
EXPOSE 27015/udp
ENTRYPOINT ["/entrypoint.sh"]

########## 4) Mod: base + mods/<MOD> ##########
FROM base AS mod
ARG MOD
# Configs (plugins.ini, server.cfg, mapcycle...) y recursos propios del mod, encima de la base
COPY --chown=xash:xash mods/${MOD}/overlay/ /opt/cszm/overlay/
COPY --chown=xash:xash mods/${MOD}/content/ /opt/cszm/overlay/
# Plugins propios del mod, compilados con el mismo amxxpc (un error acá rompe solo este mod)
COPY --chown=xash:xash mods/${MOD}/plugins/ /tmp/mod-plugins/
RUN test -n "${MOD}" || { echo "ERROR: falta el build arg MOD"; exit 1; } \
	&& cd /opt/cszm/overlay/cstrike/addons/amxmodx/scripting \
	&& for szSma in /tmp/mod-plugins/*.sma; do \
		[ -e "$szSma" ] || continue; \
		szOut="../plugins/$(basename "${szSma%.sma}").amxx"; \
		rm -f "$szOut"; \
		./amxxpc "$szSma" -i/tmp/mod-plugins/include -o"$szOut"; \
		[ -s "$szOut" ] || { echo "ERROR: no compilo $szSma"; exit 1; }; \
	done \
	&& rm -rf /tmp/mod-plugins \
	&& find /opt/cszm/overlay -name .gitkeep -delete
ENV CSZM_MOD=${MOD}
