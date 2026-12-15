"""Empaqueta assets/ (recursos de Valve, SOLO uso local) en .pk3 para el cliente web.

Salida en dist/packs/:
  valve-core.pk3      -> valve/ sin lo que CS no usa (mapas y música de HL, overviews...)
  cstrike-core.pk3    -> cstrike/ sin mapas ni binarios
  map-<nombre>.pk3    -> cada mapa de algún mod (bsp + res/txt/wad propios si existen)
  map-textures.pk3    -> los .wad de texturas recortados: solo las que usan esos mapas
  <juego>-cszm.pk3     -> archivos propios comunes a todos los mods (content/<juego>/, sí van al repo)
  mod-<id>.pk3        -> recursos propios de cada mod (mods/<id>/content/cstrike/); si el mod no tiene, no hay pk3
  <juego>/liblist.gam -> sueltos: el motor detecta cada juego por este archivo en disco
  manifest.json       -> archivos, tamaños y hash corto (para versionar la caché del navegador), y por mod sus
                         paquetes y mapas: la página baja la base + lo del mod del servidor elegido

Prioridad en el motor: los .pk3 de una carpeta se montan en orden alfabético y gana el último, así que mod-<id>.pk3
pisa a cstrike-core.pk3 y a map-*.pk3 (un mod puede reemplazar un modelo o un sonido original).

Mapas: los de "maps" en cada mods/<id>/mod.json (avisa si el mapcycle.txt del mod nombra otros).

Uso:  python tools/pack_assets.py [mapa1 mapa2 ...]      (mapas extra, además de los de los mods)
"""
import hashlib
import io
import json
import struct
import sys
import zipfile
from pathlib import Path

g_szRoot = Path(__file__).resolve().parent.parent
g_szAssets = g_szRoot / "assets"
g_szContent = g_szRoot / "content"
g_szMods = g_szRoot / "mods"
g_szOut = g_szRoot / "dist" / "packs"

# Carpetas/archivos (relativos a cada juego) que no se empaquetan en el core
g_dictExclude = {
    "valve": ["maps/", "media/", "overviews/", "hw/", "cl_dlls/", "dlls/", "save/", "logos/"],
    "cstrike": ["maps/", "overviews/", "dlls/", "cl_dlls/", "manual/", "logos/", "classes/", "custom.hpk"],
}
# Sonidos de los personajes de Half-Life (científicos, guardias, marines, aliens, tren del inicio...): CS no los
# usa. Se quedan vox/ y fvox/ (los plugins de AMXX los usan para avisos con "spk").
g_listHalfLifeSounds = [
    "agrunt", "apache", "aslave", "babycrab", "barney", "bigmomma", "boid", "bullchicken", "controller",
    "garg", "gman", "headcrab", "hassassin", "hgrunt", "holo", "houndeye", "ichy", "leech", "nihilanth",
    "osprey", "roach", "scientist", "squeek", "tentacle", "tride", "turret", "x", "zombie",
]
for szDir in g_listHalfLifeSounds:
    g_dictExclude["valve"].append(f"sound/{szDir}/")

# .wad que no son de texturas de mapas: van completos en el core (decals, interfaz, aerosoles)
g_setFullWads = {"decals.wad", "cached.wad", "gfx.wad", "fonts.wad", "spraypaint.wad", "tempdecal.wad"}

g_listExcludeExt = [".dll", ".so", ".dylib", ".icns", ".ico", ".exe", ".vdf", ".fgd", ".log"]

# Configuraciones de Valve que el motor ejecuta al arrancar. Traen variables de GoldSrc que Xash3D no tiene:
# cada una era un "Unknown command" en el log (~40 líneas que tapaban errores reales). Se empaquetan sin esas
# líneas; los binds y el resto de los valores quedan igual.
g_listFilteredCfg = ["config.cfg", "valve.rc", "language.cfg"]
g_setUnsupportedCommands = {
    "s_refgain", "s_refdelay", "s_occfactor", "s_verbwet", "s_distance", "sv_language",
    "ati_npatch", "bgmvolume", "cl_mousegrab", "con_mono", "console", "gl_ansio", "gl_dither",
    "gl_flipmatrix", "gl_lightholes", "gl_monolights", "gl_picmip", "gl_spriteblend", "gl_texturemode",
    "gl_wateramp", "graphheight", "hisound", "hpk_maxsize", "hud_capturemouse", "hud_takesshots",
    "m_customaccel", "m_customaccel_exponent", "m_customaccel_max", "m_customaccel_scale", "m_filter",
    "m_mousethread_sleep", "max_shells", "max_smokepuffs", "scoreboard_shortheaders",
    "scoreboard_showavatars", "sp_decals", "spec_mode_internal", "voice_forcemicrecord",
}


def isTextureWad(szRel):
    szLower = szRel.lower()
    return "/" not in szLower and szLower.endswith(".wad") and szLower not in g_setFullWads


def isExcluded(szGame, szRel):
    szLower = szRel.lower()
    if isTextureWad(szLower):
        return True  # van recortados en map-textures.pk3
    if any(szLower.endswith(szExt) for szExt in g_listExcludeExt):
        return True
    return any(szLower.startswith(szPrefix) for szPrefix in g_dictExclude.get(szGame, []))


def filterCfg(bufData):
    """Quita las líneas cuyo comando no existe en Xash3D (ver g_setUnsupportedCommands)."""
    listKept = []
    for szLine in bufData.decode("latin-1").splitlines(keepends=True):
        listTokens = szLine.split()
        if listTokens and listTokens[0].strip('"').lower() in g_setUnsupportedCommands:
            continue
        listKept.append(szLine)
    return "".join(listKept).encode("latin-1")


def writeBytes(zipOut, szInside, bufData):
    """Archivo armado en memoria con fecha fija: writestr con un nombre usa la hora actual y el hash del pk3 cambiaba
    en cada empaquetado (todos los jugadores volvían a bajar ~92 MB aunque nada hubiera cambiado)."""
    info = zipfile.ZipInfo(szInside, date_time=(1980, 1, 1, 0, 0, 0))
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o644 << 16
    zipOut.writestr(info, bufData, compresslevel=6)


def describePack(szName, iFiles):
    """Entrada del manifest de un .pk3 ya escrito (y una línea de resumen)."""
    szPath = g_szOut / szName
    szHash = hashlib.sha256(szPath.read_bytes()).hexdigest()[:12]
    iSize = szPath.stat().st_size
    print(f"{szName:28s} {iFiles:6d} archivos  {iSize / 1048576:8.1f} MB  {szHash}")
    return {"file": szName, "size": iSize, "hash": szHash}


def writePack(szName, listFiles):
    """listFiles: lista de (ruta en disco, ruta dentro del pk3). Devuelve info para el manifest."""
    szPath = g_szOut / szName
    with zipfile.ZipFile(szPath, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zipOut:
        for pathDisk, szInside in sorted(listFiles, key=lambda t: t[1]):
            if szInside.lower() in g_listFilteredCfg:
                writeBytes(zipOut, szInside, filterCfg(pathDisk.read_bytes()))
            else:
                zipOut.write(pathDisk, szInside)
    return describePack(szName, len(listFiles))


def collectGame(szGame):
    pathBase = g_szAssets / szGame
    listFiles = []
    for pathFile in pathBase.rglob("*"):
        if not pathFile.is_file():
            continue
        szRel = pathFile.relative_to(pathBase).as_posix()
        if not isExcluded(szGame, szRel):
            listFiles.append((pathFile, szRel))
    return listFiles


def collectContent(szGame):
    """Archivos propios (no de Valve) en content/<juego>/."""
    pathBase = g_szContent / szGame
    if not pathBase.is_dir():
        return []
    return [(pathFile, pathFile.relative_to(pathBase).as_posix())
            for pathFile in pathBase.rglob("*") if pathFile.is_file()]


def loadMods():
    """{id: lista de mapas} de mods/*/mod.json. Avisa si el mapcycle del mod nombra mapas que no están en la lista."""
    dictMods = {}
    for pathModFile in sorted(g_szMods.glob("*/mod.json")):
        szId = pathModFile.parent.name
        listMaps = json.loads(pathModFile.read_text(encoding="utf-8")).get("maps", [])
        if not listMaps:
            raise SystemExit(f"mods/{szId}/mod.json no tiene mapas")
        pathCycle = pathModFile.parent / "overlay" / "cstrike" / "mapcycle.txt"
        if pathCycle.is_file():
            for szLine in pathCycle.read_text(encoding="latin-1").splitlines():
                szMap = szLine.split("//", 1)[0].strip()
                if szMap and szMap not in listMaps:
                    print(f"  aviso: mods/{szId}/.../mapcycle.txt nombra {szMap}, que no está en su mod.json (no se empaqueta)")
        dictMods[szId] = listMaps
    if not dictMods:
        raise SystemExit("No hay ningún mod en mods/*/mod.json")
    return dictMods


def collectModContent(szMod):
    """Recursos propios del mod (mods/<id>/content/cstrike/), sin los .gitkeep."""
    pathBase = g_szMods / szMod / "content" / "cstrike"
    if not pathBase.is_dir():
        return []
    return [(pathFile, pathFile.relative_to(pathBase).as_posix())
            for pathFile in pathBase.rglob("*") if pathFile.is_file() and pathFile.name != ".gitkeep"]


def collectMap(szMap):
    pathMaps = g_szAssets / "cstrike" / "maps"
    listFiles = []
    for pathFile in pathMaps.glob(f"{szMap}.*"):
        listFiles.append((pathFile, f"maps/{pathFile.name}"))
    if not any(szIn.endswith(".bsp") for _, szIn in listFiles):
        raise SystemExit(f"No existe assets/cstrike/maps/{szMap}.bsp")
    return listFiles


# --- Texturas de mapas: de cada .wad solo lo que usan los mapas del servidor (halflife.wad: 38 MB, de_dust2 usa 20 KB)

def readMapTextures(bufBsp):
    """Devuelve (lista de .wad del worldspawn en minúsculas, texturas que no vienen dentro del .bsp)."""
    iOffset, iLength = struct.unpack_from("<ii", bufBsp, 4)  # lump 0: entidades
    szEntities = bufBsp[iOffset:iOffset + iLength].decode("latin-1")
    listWads = []
    for szLine in szEntities.split("}", 1)[0].splitlines():
        listParts = szLine.split('"')
        if len(listParts) >= 4 and listParts[1].lower() == "wad":
            listWads = [szWad.replace("\\", "/").rsplit("/", 1)[-1].lower() for szWad in listParts[3].split(";") if szWad.strip()]
    iOffset, _ = struct.unpack_from("<ii", bufBsp, 4 + 2 * 8)  # lump 2: texturas
    iCount, = struct.unpack_from("<i", bufBsp, iOffset)
    setExternal = set()
    for iTexOffset in struct.unpack_from(f"<{iCount}i", bufBsp, iOffset + 4):
        if iTexOffset < 0:
            continue
        iBase = iOffset + iTexOffset
        szName = bufBsp[iBase:iBase + 16].split(b"\0")[0].decode("latin-1").lower()
        iMip0, = struct.unpack_from("<I", bufBsp, iBase + 24)
        if iMip0 == 0:  # sin datos propios: sale de un .wad
            setExternal.add(szName)
    return listWads, setExternal


def readWad(pathWad):
    """{nombre en minúsculas: (entrada del directorio de 32 bytes, datos)} de un WAD3."""
    bufWad = pathWad.read_bytes()
    szMagic, iCount, iDirOffset = struct.unpack_from("<4sii", bufWad, 0)
    if szMagic not in (b"WAD3", b"WAD2"):
        raise SystemExit(f"{pathWad} no es un .wad")
    dictLumps = {}
    for iIndex in range(iCount):
        bufEntry = bufWad[iDirOffset + iIndex * 32:iDirOffset + iIndex * 32 + 32]
        iFilePos, iDiskSize = struct.unpack_from("<ii", bufEntry, 0)
        szName = bufEntry[16:32].split(b"\0")[0].decode("latin-1").lower()
        dictLumps[szName] = (bufEntry, bufWad[iFilePos:iFilePos + iDiskSize])
    return szMagic, dictLumps


def buildWad(szMagic, listLumps):
    """WAD con las entradas pedidas, mismo formato y nombres que el original."""
    bufOut = io.BytesIO()
    bufOut.write(b"\0" * 12)
    listDirectory = []
    for bufEntry, bufData in listLumps:
        listDirectory.append(struct.pack("<i", bufOut.tell()) + bufEntry[4:])
        bufOut.write(bufData)
    iDirOffset = bufOut.tell()
    for bufEntry in listDirectory:
        bufOut.write(bufEntry)
    bufOut.seek(0)
    bufOut.write(struct.pack("<4sii", szMagic, len(listLumps), iDirOffset))
    return bufOut.getvalue()


def collectTextureWads(listMaps):
    """Un .wad recortado por cada .wad de texturas que usan los mapas. Devuelve (nombre, bytes)."""
    dictWadPaths = {}
    for szGame in ("valve", "cstrike"):  # cstrike pisa a valve, como en el motor
        for pathWad in (g_szAssets / szGame).glob("*.wad"):
            if isTextureWad(pathWad.name):
                dictWadPaths[pathWad.name.lower()] = pathWad
    dictWads = {}
    dictNeeded = {}  # wad -> texturas
    for szMap in listMaps:
        listWads, setExternal = readMapTextures((g_szAssets / "cstrike" / "maps" / f"{szMap}.bsp").read_bytes())
        for szTexture in sorted(setExternal):
            # Primero los .wad que nombra el mapa, en su orden; si no está en ninguno, cualquiera (como el motor)
            listOrder = [szWad for szWad in listWads if szWad in dictWadPaths] + sorted(dictWadPaths)
            for szWad in listOrder:
                if szWad not in dictWads:
                    dictWads[szWad] = readWad(dictWadPaths[szWad])
                if szTexture in dictWads[szWad][1]:
                    dictNeeded.setdefault(szWad, set()).add(szTexture)
                    break
            else:
                print(f"  aviso: {szMap} usa la textura {szTexture} y no está en ningún .wad")
    listOut = []
    for szWad, setTextures in sorted(dictNeeded.items()):
        szMagic, dictLumps = dictWads[szWad]
        bufWad = buildWad(szMagic, [dictLumps[szTexture] for szTexture in sorted(setTextures)])
        listOut.append((dictWadPaths[szWad].name, bufWad))
        print(f"  {dictWadPaths[szWad].name:20s} {len(setTextures):4d} texturas  "
              f"{dictWadPaths[szWad].stat().st_size / 1048576:6.1f} MB -> {len(bufWad) / 1048576:5.2f} MB")
    return listOut


def writeMemoryPack(szName, listFiles):
    """Como writePack, con archivos ya en memoria: lista de (ruta dentro del pk3, bytes)."""
    szPath = g_szOut / szName
    with zipfile.ZipFile(szPath, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zipOut:
        for szInside, bufData in sorted(listFiles):
            writeBytes(zipOut, szInside, bufData)
    return describePack(szName, len(listFiles))


def main():
    dictMods = loadMods()
    listMaps = []
    for szMap in [szMap for listModMaps in dictMods.values() for szMap in listModMaps] + sys.argv[1:]:
        if szMap not in listMaps:
            listMaps.append(szMap)
    for szGame in ("valve", "cstrike"):
        if not (g_szAssets / szGame / "liblist.gam").is_file():
            raise SystemExit(f"Falta assets/{szGame}: correr tools/import_assets.sh primero")

    g_szOut.mkdir(parents=True, exist_ok=True)
    # valve/cstrike: base para todos; maps: un pk3 por mapa; mods: paquetes y mapas de cada mod
    dictManifest = {"valve": [], "cstrike": [], "maps": {}, "mods": {}, "loose": []}
    for szGame in ("valve", "cstrike"):
        pathLoose = g_szOut / szGame / "liblist.gam"
        pathLoose.parent.mkdir(parents=True, exist_ok=True)
        bufData = (g_szAssets / szGame / "liblist.gam").read_bytes()
        pathLoose.write_bytes(bufData)
        dictManifest["loose"].append({"file": f"{szGame}/liblist.gam", "size": len(bufData),
                                      "hash": hashlib.sha256(bufData).hexdigest()[:12]})
    dictManifest["valve"].append(writePack("valve-core.pk3", collectGame("valve")))
    dictManifest["cstrike"].append(writePack("cstrike-core.pk3", collectGame("cstrike")))
    for szMap in listMaps:
        dictManifest["maps"][szMap] = writePack(f"map-{szMap}.pk3", collectMap(szMap))
    print("Texturas de los mapas:")
    dictManifest["cstrike"].append(writeMemoryPack("map-textures.pk3", collectTextureWads(listMaps)))
    for szGame in ("valve", "cstrike"):
        listContent = collectContent(szGame)
        if listContent:
            dictManifest[szGame].append(writePack(f"{szGame}-cszm.pk3", listContent))
    for szMod, listModMaps in dictMods.items():
        listModContent = collectModContent(szMod)
        listPacks = [writePack(f"mod-{szMod}.pk3", listModContent)] if listModContent else []
        dictManifest["mods"][szMod] = {"packs": listPacks, "maps": listModMaps}
        print(f"mod {szMod}: {len(listModContent)} archivos propios, mapas {', '.join(listModMaps)}")

    # Paquetes que ya no están en el manifest (mapa fuera de los mods, mod sin recursos, nombre viejo): fuera de dist/packs
    setWritten = {dictEntry["file"] for szKey in ("valve", "cstrike") for dictEntry in dictManifest[szKey]}
    setWritten |= {dictEntry["file"] for dictEntry in dictManifest["maps"].values()}
    setWritten |= {dictPack["file"] for dictMod in dictManifest["mods"].values() for dictPack in dictMod["packs"]}
    for pathOld in g_szOut.glob("*.pk3"):
        if pathOld.name not in setWritten:
            pathOld.unlink()
            print(f"borrado {pathOld.name} (ya no está en el manifest)")

    (g_szOut / "manifest.json").write_text(json.dumps(dictManifest, indent=2), encoding="utf-8")
    print("manifest.json escrito")


if __name__ == "__main__":
    main()
