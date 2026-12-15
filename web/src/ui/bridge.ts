// Eventos "ui" del cliente del juego (cs16-client, cl_dll/hud/cszm_web_ui.cpp):
//   Module.cszmOnEvent('ui', '<tipo>\t<json>')
// Cada parte de la UI se registra para los tipos que le interesan.

export type UiHandler = (data: Record<string, unknown>) => void;

// Versión del formato que entiende la página (CSZM_UI_VERSION en el cliente)
export const UI_VERSION = 1;

const g_mapHandlers = new Map<string, UiHandler[]>();

export function onUi(szType: string, handler: UiHandler): void {
  const listHandlers = g_mapHandlers.get(szType) ?? [];
  listHandlers.push(handler);
  g_mapHandlers.set(szType, listHandlers);
}

// Devuelve false si el evento no se pudo leer (para el log)
export function dispatchUiEvent(szText: string): boolean {
  const iTab = szText.indexOf('\t');
  const szType = iTab < 0 ? szText : szText.slice(0, iTab);
  let data: Record<string, unknown> = {};
  if (iTab >= 0) {
    try {
      const parsed: unknown = JSON.parse(szText.slice(iTab + 1));
      if (parsed && typeof parsed === 'object') {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      return false;
    }
  }
  for (const handler of g_mapHandlers.get(szType) ?? []) {
    handler(data);
  }
  return true;
}
