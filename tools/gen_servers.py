"""Genera server/servers.compose.yml desde servers/servers.json (la lista de servidores es una sola).

Cada servidor es un servicio de Docker con la imagen de su mod (server/base/Dockerfile, target "mod"):
nombre visible, cupo y mapa inicial por variables (ver server/base/entrypoint.sh) y un volumen de YaPB propio.
server/docker-compose.yml incluye el archivo generado; el proxy lee servers/servers.json directamente.

Uso:  python tools/gen_servers.py          (después de editar servers/servers.json)
      python tools/gen_servers.py --check  (sale con error si el archivo generado está desactualizado)
"""
import json
import re
import sys
from pathlib import Path

g_szRoot = Path(__file__).resolve().parent.parent
g_szServersFile = g_szRoot / "servers" / "servers.json"
g_szModsDir = g_szRoot / "mods"
g_szOutFile = g_szRoot / "server" / "servers.compose.yml"

g_reId = re.compile(r"^[a-z0-9][a-z0-9-]{0,30}$")
g_reMap = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")


def fail(szMessage):
    print(f"ERROR: {szMessage}", file=sys.stderr)
    sys.exit(1)


def yamlString(szValue):
    # JSON es YAML válido; "$" se duplica para que docker compose no lo tome como variable
    return json.dumps(szValue, ensure_ascii=False).replace("$", "$$")


def loadServers():
    try:
        dictData = json.loads(g_szServersFile.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        fail(f"no se pudo leer {g_szServersFile}: {error}")

    listServers = dictData.get("servers")
    if not isinstance(listServers, list) or not listServers:
        fail("servers.json necesita una lista \"servers\" con al menos un servidor")

    setIds = set()
    for dictServer in listServers:
        szId = dictServer.get("id", "")
        if not isinstance(szId, str) or not g_reId.match(szId):
            fail(f"id inválido {szId!r}: minúsculas, números y guiones (hasta 31)")
        if szId in setIds:
            fail(f"id repetido: {szId}")
        setIds.add(szId)

        szMod = dictServer.get("mod", "")
        szModFile = g_szModsDir / str(szMod) / "mod.json"
        if not isinstance(szMod, str) or not g_reId.match(szMod) or not szModFile.is_file():
            fail(f"{szId}: el mod {szMod!r} no existe (falta mods/{szMod}/mod.json)")
        listModMaps = json.loads(szModFile.read_text(encoding="utf-8")).get("maps", [])

        szName = dictServer.get("name", "")
        if not isinstance(szName, str) or not szName.strip() or len(szName) > 63 or re.search(r'["\\;\x00-\x1f]', szName):
            fail(f"{szId}: name vacío, de más de 63 caracteres o con comillas, barras, ';' o caracteres de control")

        iMaxPlayers = dictServer.get("maxPlayers", 0)
        if not isinstance(iMaxPlayers, int) or not 1 <= iMaxPlayers <= 32:
            fail(f"{szId}: maxPlayers entre 1 y 32")

        szMap = dictServer.get("map", "")
        if not isinstance(szMap, str) or not g_reMap.match(szMap):
            fail(f"{szId}: map inválido {szMap!r}")
        if szMap not in listModMaps:
            fail(f"{szId}: el mapa {szMap} no está en los mapas de mods/{szMod}/mod.json")

        if not isinstance(dictServer.get("visible", True), bool):
            fail(f"{szId}: visible tiene que ser true o false")
    return listServers


def buildCompose(listServers):
    listLines = [
        "# GENERADO por tools/gen_servers.py desde servers/servers.json: no editar a mano.",
        "# Un servicio por servidor (imagen de su mod) + la red y los volúmenes que usan. Lo incluye docker-compose.yml.",
        "",
        "services:",
    ]
    setBuiltMods = set()
    for dictServer in listServers:
        szId = dictServer["id"]
        szMod = dictServer["mod"]
        listLines.append(f"  {szId}:")
        if szMod not in setBuiltMods:
            # La imagen de cada mod se construye una vez; los demás servidores del mismo mod la reutilizan
            setBuiltMods.add(szMod)
            listLines += [
                "    build:",
                "      context: ..",
                "      dockerfile: server/base/Dockerfile",
                "      target: mod",
                "      args:",
                f"        MOD: {yamlString(szMod)}",
            ]
        else:
            listLines.append("    pull_policy: never   # imagen del mod, construida por el primer servidor de ese mod")
        listLines += [
            f"    image: cszm-web/mod-{szMod}:dev",
            "    platform: linux/386",
            "    restart: unless-stopped",
            "    # Logs de Docker con tope (en un VPS el driver por defecto crece sin límite): 5 x 20 MB comprimidos",
            "    logging:",
            "      driver: local",
            "      options:",
            "        max-size: \"20m\"",
            "        max-file: \"5\"",
            "    environment:",
            f"      CSZM_SERVER_NAME: {yamlString(dictServer['name'])}",
            f"      CSZM_MAX_PLAYERS: \"{dictServer['maxPlayers']}\"",
            f"      CSZM_START_MAP: {yamlString(dictServer['map'])}",
            "      # Secreto proxy <-> servidor (IP real y cuenta) y rcon: de server/.env (rcon vacío = apagado)",
            "      CSZM_PROXY_SECRET: \"${CSZM_PROXY_SECRET:-dev-local-only}\"",
            "      CSZM_RCON_PASSWORD: \"${CSZM_RCON_PASSWORD:-}\"",
            "      # Id de este servidor (baneos y admins por servidor) y base de datos para los plugins (cszm_db.inc)",
            f"      CSZM_SERVER_ID: {yamlString(szId)}",
            "      CSZM_DB_HOST: \"db\"",
            "      CSZM_DB_NAME: \"cszm\"",
            "      CSZM_DB_USER: \"cszm_game\"",
            "      CSZM_DB_PASSWORD: \"${CSZM_DB_GAME_PASSWORD:-dev-local-only-db-game}\"",
            "    volumes:",
            "      # Recursos de Valve: solo lectura, nunca dentro de la imagen",
            "      - ../assets/valve:/game/valve:ro",
            "      - ../assets/cstrike:/game/cstrike:ro",
            "      # Vistable y experiencia de YaPB de este servidor",
            f"      - yapb-{szId}:/var/lib/cszm/yapb-train",
            "    networks: [gamenet]",
            "    # Sin \"ports\": solo el proxy lo alcanza por la red interna",
            "",
        ]
    listLines += ["networks:", "  gamenet: {}", "", "volumes:"]
    listLines += [f"  yapb-{dictServer['id']}: {{}}" for dictServer in listServers]
    return "\n".join(listLines) + "\n"


def main():
    szCompose = buildCompose(loadServers())
    if "--check" in sys.argv[1:]:
        szCurrent = g_szOutFile.read_text(encoding="utf-8") if g_szOutFile.is_file() else ""
        if szCurrent != szCompose:
            fail("server/servers.compose.yml está desactualizado: correr python tools/gen_servers.py")
        print("servers.compose.yml al día")
        return
    g_szOutFile.write_text(szCompose, encoding="utf-8", newline="\n")
    print(f"{g_szOutFile.relative_to(g_szRoot)}: {szCompose.count('CSZM_SERVER_NAME')} servidores")


if __name__ == "__main__":
    main()
