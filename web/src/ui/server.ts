// Canal del servidor (mensaje de usuario CszmUi, ver plugins/include/cszm_web_ui.inc): el cliente junta los trozos
// y la página recibe "srv.<tipo>". Modales por plantilla (templates.ts) y widgets persistentes del HUD.

import { onUi } from './bridge';
import { SERVER_COMMANDS } from './cstrike';
import type { GameModal, ModalOption } from './modal';
import { getTemplate } from './templates';
import { onGameState } from './state';

const SERVER_MODAL_ID = 'server';
const WIDGET_POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center'] as const;
type WidgetPosition = (typeof WIDGET_POSITIONS)[number];
const MAX_WIDGETS = 16;

export interface ServerUi {
  clear(): void; // al salir o reconectar: los widgets son del servidor anterior
}

export function isAllowedServerCommand(szCommand: string): boolean {
  return SERVER_COMMANDS.some((pattern) => pattern.test(szCommand));
}

export function initServerUi(modal: GameModal, sendCommand: (szCommand: string) => void, log: (szText: string) => void): ServerUi {
  function runCommand(szCommand: string): void {
    const szTrimmed = szCommand.trim();
    if (!isAllowedServerCommand(szTrimmed)) {
      log(`[ui] el servidor pidió un comando no permitido, se ignora: ${szTrimmed.slice(0, 80)}`);
      return;
    }
    sendCommand(szTrimmed);
  }

  onUi('srv.modal', (raw) => {
    const szName = typeof raw.template === 'string' ? raw.template : '';
    const template = getTemplate(szName);
    if (!template) {
      log(`[ui] el servidor pidió la plantilla "${szName}", que no existe`);
      return;
    }
    const data = raw.data && typeof raw.data === 'object' ? (raw.data as Record<string, unknown>) : {};
    const spec = template(data, { runCommand });

    const listOptions = spec.options ?? [];
    let iNextKey = listOptions.length + 1;
    const listActions: ModalOption[] = (spec.buttons ?? []).slice(0, 9 - listOptions.length).map((button) => ({
      key: String(iNextKey++),
      label: button.label,
      onSelect: () => {
        if (button.command) {
          runCommand(button.command);
        }
      },
    }));
    listActions.push({ key: '0', label: 'Cerrar', onSelect: () => { /* solo cerrar */ } });

    modal.open({
      id: SERVER_MODAL_ID,
      title: spec.title,
      badge: spec.badge,
      options: listOptions,
      layout: spec.layout,
      columns: spec.columns,
      body: spec.body,
      size: spec.size,
      actions: listActions,
    });
  });

  onUi('srv.modal.close', () => modal.close(SERVER_MODAL_ID));

  // --- Widgets: un contenedor por posición; cada widget se crea o actualiza por id
  const mapContainers = new Map<WidgetPosition, HTMLElement>();
  for (const szPos of WIDGET_POSITIONS) {
    const elContainer = document.createElement('div');
    elContainer.className = `ui-widgets ui-widgets-${szPos}`;
    document.body.appendChild(elContainer);
    mapContainers.set(szPos, elContainer);
  }
  const mapWidgets = new Map<string, HTMLElement>();

  function clear(): void {
    for (const elWidget of mapWidgets.values()) {
      elWidget.remove();
    }
    mapWidgets.clear();
  }

  onUi('srv.hud.set', (raw) => {
    const szId = typeof raw.id === 'string' ? raw.id.slice(0, 32) : '';
    if (!szId) {
      return;
    }
    let elWidget = mapWidgets.get(szId);
    if (!elWidget) {
      if (mapWidgets.size >= MAX_WIDGETS) {
        log(`[ui] el servidor pasó el máximo de ${MAX_WIDGETS} widgets, se ignora "${szId}"`);
        return;
      }
      elWidget = document.createElement('div');
      elWidget.className = 'ui-widget';
      mapWidgets.set(szId, elWidget);
    }
    const szPos = WIDGET_POSITIONS.find((pos) => pos === raw.pos) ?? 'top-left';
    const elContainer = mapContainers.get(szPos)!;
    if (elWidget.parentElement !== elContainer) {
      elContainer.appendChild(elWidget);
    }
    elWidget.textContent = typeof raw.text === 'string' ? raw.text : '';
    const szColor = typeof raw.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(raw.color) ? raw.color : '';
    elWidget.style.setProperty('--widget-color', szColor || 'var(--hud-color)');
  });

  onUi('srv.hud.remove', (raw) => {
    const szId = typeof raw.id === 'string' ? raw.id : '';
    mapWidgets.get(szId)?.remove();
    mapWidgets.delete(szId);
  });

  onUi('srv.hud.clear', clear);

  // Cambio de mapa: los widgets eran del mapa anterior (el plugin los vuelve a mandar al entrar)
  let g_szMap = '';
  onGameState((state) => {
    const szMap = state.round?.map ?? '';
    if (szMap && g_szMap && szMap !== g_szMap) {
      clear();
    }
    if (szMap) {
      g_szMap = szMap;
    }
  });

  return { clear };
}
