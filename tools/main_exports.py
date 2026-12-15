"""Lista de símbolos que el motor (main module) tiene que exportar a los side modules.

El motor se enlaza con -sMAIN_MODULE=2: solo exporta lo que se le pide (con MAIN_MODULE=1 exportaba toda la
librería de C y xash.wasm era más grande). Lo que piden los side modules (filesystem, renderer, cliente y menú
de cs16-client) sale de sus imports; lo que llama la página (ccall) va en g_listPageExports.

Uso:
  python tools/main_exports.py write  [dist/engine]   -> reescribe la lista (.work/engine, va en el parche del motor)
  python tools/main_exports.py check  [dist/engine]   -> falla si a algún side module le falta un símbolo
"""
import sys
from pathlib import Path

g_pathRoot = Path(__file__).resolve().parent.parent
g_pathList = g_pathRoot / ".work" / "engine" / "engine" / "platform" / "emscripten" / "cszm_main_exports.txt"

# Funciones del motor que llama la página (web/src/engine.ts, ccall) y el arranque
g_listPageExports = ["main", "cszmExecuteCommand", "cszmWebIsInGame", "cszmVoiceSetMicAllowed", "cszmVoiceGetStat"]

# Las pone el runtime de Emscripten, no hace falta exportarlas
g_setRuntime = {"memory", "__memory_base", "__table_base", "__indirect_function_table"}
# __stack_pointer sí: lo comparten todos los side modules y con MAIN_MODULE=2 Emscripten no lo exporta solo


def readLeb(bufData, iPos):
    iResult = iShift = 0
    while True:
        iByte = bufData[iPos]
        iPos += 1
        iResult |= (iByte & 0x7F) << iShift
        iShift += 7
        if iByte < 0x80:
            return iResult, iPos


def readName(bufData, iPos):
    iLength, iPos = readLeb(bufData, iPos)
    return bufData[iPos:iPos + iLength].decode(), iPos + iLength


def skipLimits(bufData, iPos):
    iFlags = bufData[iPos]
    _, iPos = readLeb(bufData, iPos + 1)
    if iFlags & 1:
        _, iPos = readLeb(bufData, iPos)
    return iPos


def readModule(pathWasm):
    """(imports como set de (módulo, nombre), exports como set de nombres)"""
    bufData = pathWasm.read_bytes()
    setImports, setExports = set(), set()
    iPos = 8
    while iPos < len(bufData):
        iSection = bufData[iPos]
        iSize, iPos = readLeb(bufData, iPos + 1)
        iEnd = iPos + iSize
        if iSection == 2:
            iCount, iCur = readLeb(bufData, iPos)
            for _ in range(iCount):
                szModule, iCur = readName(bufData, iCur)
                szField, iCur = readName(bufData, iCur)
                iKind = bufData[iCur]
                iCur += 1
                if iKind == 0:
                    _, iCur = readLeb(bufData, iCur)
                elif iKind == 1:
                    iCur = skipLimits(bufData, iCur + 1)
                elif iKind == 2:
                    iCur = skipLimits(bufData, iCur)
                elif iKind == 3:
                    iCur += 2
                elif iKind == 4:
                    _, iCur = readLeb(bufData, iCur + 1)
                setImports.add((szModule, szField))
        elif iSection == 7:
            iCount, iCur = readLeb(bufData, iPos)
            for _ in range(iCount):
                szField, iCur = readName(bufData, iCur)
                _, iCur = readLeb(bufData, iCur + 1)
                setExports.add(szField)
        iPos = iEnd
    return setImports, setExports


def neededSymbols(pathDist):
    listModules = sorted(pathDist.rglob("*.so"))
    if not listModules:
        raise SystemExit(f"No hay side modules en {pathDist}")
    setImports, setProvided = set(), set()
    for pathModule in listModules:
        setModuleImports, setModuleExports = readModule(pathModule)
        setImports |= {szField for szModule, szField in setModuleImports
                       if szModule in ("env", "GOT.func", "GOT.mem") and szField not in g_setRuntime}
        setProvided |= setModuleExports
        # EM_JS de un side module: el JS viaja en el propio módulo (export __em_js__<nombre>)
        setProvided |= {szName[len("__em_js__"):] for szName in setModuleExports if szName.startswith("__em_js__")}
    # Lo que un side module le da a otro no tiene que venir del motor
    return sorted((setImports - setProvided) | set(g_listPageExports)), listModules


def main():
    szMode = sys.argv[1] if len(sys.argv) > 1 else "check"
    pathDist = Path(sys.argv[2]) if len(sys.argv) > 2 else g_pathRoot / "dist" / "engine"
    listNeeded, listModules = neededSymbols(pathDist)
    if szMode == "write":
        # Formato de -sEXPORTED_FUNCTIONS=@archivo: un símbolo por línea, con "_" adelante
        g_pathList.write_text("".join(f"_{szName}\n" for szName in listNeeded), encoding="utf-8", newline="\n")
        print(f"{g_pathList.name}: {len(listNeeded)} símbolos ({len(listModules)} side modules)")
        return
    setListed = {szLine[1:] for szLine in g_pathList.read_text(encoding="utf-8").split()}
    listMissing = [szName for szName in listNeeded if szName not in setListed]
    if listMissing:
        raise SystemExit("Faltan en cszm_main_exports.txt (correr 'python tools/main_exports.py write' y "
                         "recompilar el motor): " + ", ".join(listMissing))
    print(f"cszm_main_exports.txt cubre los {len(listNeeded)} símbolos que piden los side modules")


if __name__ == "__main__":
    main()
