"""Empaqueta assets/ (recursos de Valve, SOLO uso local) en .pk3 para el cliente web.

Salida en dist/packs/:
  valve-core.pk3      -> valve/ sin lo que CS no usa (mapas y música de HL, overviews...)
  cstrike-core.pk3    -> cstrike/ sin mapas ni binarios
  map-<nombre>.pk3    -> cada mapa pedido (bsp + res/txt/wad propios si existen)
  <juego>-zpl.pk3     -> archivos propios del proyecto (content/<juego>/, sí van al repo)
  <juego>/liblist.gam -> sueltos: el motor detecta cada juego por este archivo en disco
  manifest.json       -> archivos, tamaños y hash corto (para versionar la caché del navegador)

Uso:  python tools/pack_assets.py [mapa1 mapa2 ...]      (por defecto: de_dust2)
"""
import hashlib
import json
import sys
import zipfile
from pathlib import Path

g_szRoot = Path(__file__).resolve().parent.parent
g_szAssets = g_szRoot / "assets"
g_szContent = g_szRoot / "content"
g_szOut = g_szRoot / "dist" / "packs"

# Carpetas/archivos (relativos a cada juego) que no se empaquetan en el core
g_dictExclude = {
    "valve": ["maps/", "media/", "overviews/", "hw/", "cl_dlls/", "dlls/", "save/", "logos/"],
    "cstrike": ["maps/", "overviews/", "dlls/", "cl_dlls/", "manual/", "logos/", "classes/", "custom.hpk"],
}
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


def isExcluded(szGame, szRel):
    szLower = szRel.lower()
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


def writePack(szName, listFiles):
    """listFiles: lista de (ruta en disco, ruta dentro del pk3). Devuelve info para el manifest."""
    szPath = g_szOut / szName
    with zipfile.ZipFile(szPath, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zipOut:
        for pathDisk, szInside in sorted(listFiles, key=lambda t: t[1]):
            if szInside.lower() in g_listFilteredCfg:
                zipOut.writestr(szInside, filterCfg(pathDisk.read_bytes()))
            else:
                zipOut.write(pathDisk, szInside)
    szHash = hashlib.sha256(szPath.read_bytes()).hexdigest()[:12]
    iSize = szPath.stat().st_size
    print(f"{szName:28s} {len(listFiles):6d} archivos  {iSize / 1048576:8.1f} MB  {szHash}")
    return {"file": szName, "size": iSize, "hash": szHash}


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


def collectMap(szMap):
    pathMaps = g_szAssets / "cstrike" / "maps"
    listFiles = []
    for pathFile in pathMaps.glob(f"{szMap}.*"):
        listFiles.append((pathFile, f"maps/{pathFile.name}"))
    if not any(szIn.endswith(".bsp") for _, szIn in listFiles):
        raise SystemExit(f"No existe assets/cstrike/maps/{szMap}.bsp")
    return listFiles


def main():
    listMaps = sys.argv[1:] or ["de_dust2"]
    for szGame in ("valve", "cstrike"):
        if not (g_szAssets / szGame / "liblist.gam").is_file():
            raise SystemExit(f"Falta assets/{szGame}: correr tools/import_assets.sh primero")

    g_szOut.mkdir(parents=True, exist_ok=True)
    dictManifest = {"valve": [], "cstrike": [], "loose": []}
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
        dictManifest["cstrike"].append(writePack(f"map-{szMap}.pk3", collectMap(szMap)))
    for szGame in ("valve", "cstrike"):
        listContent = collectContent(szGame)
        if listContent:
            dictManifest[szGame].append(writePack(f"{szGame}-zpl.pk3", listContent))

    (g_szOut / "manifest.json").write_text(json.dumps(dictManifest, indent=2), encoding="utf-8")
    print("manifest.json escrito")


if __name__ == "__main__":
    main()
