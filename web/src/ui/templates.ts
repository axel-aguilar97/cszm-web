// Plantillas de los modales que abre el servidor (canal CszmUi, evento "srv.modal"). El servidor manda
// {"template": "...", "data": {...}} y la plantilla arma el modal. El texto siempre va como texto (sin HTML).
// Un mod suma las suyas con registerTemplate().

import type { ModalOption, ModalSpec } from './modal';

export interface TemplateButton {
  label: string;
  command?: string; // sin comando: solo cierra
}

export interface TemplateContext {
  runCommand(szCommand: string): void; // pasa por la lista de comandos permitidos
}

export type TemplateSpec = Pick<ModalSpec, 'title' | 'badge' | 'options' | 'layout' | 'columns' | 'body' | 'size'> & {
  buttons?: TemplateButton[];
};

type Template = (data: Record<string, unknown>, ctx: TemplateContext) => TemplateSpec;

const g_templates = new Map<string, Template>();

export function registerTemplate(szName: string, template: Template): void {
  g_templates.set(szName, template);
}

export function getTemplate(szName: string): Template | undefined {
  return g_templates.get(szName);
}

function text(value: unknown, szDefault = ''): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : szDefault;
}

function buttons(value: unknown): TemplateButton[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
    .map((entry) => ({ label: text(entry.label, 'Aceptar'), command: text(entry.command) || undefined }));
}

function el<K extends keyof HTMLElementTagNameMap>(szTag: K, szClass: string, szText = ''): HTMLElementTagNameMap[K] {
  const elNew = document.createElement(szTag);
  elNew.className = szClass;
  if (szText) {
    elNew.textContent = szText;
  }
  return elNew;
}

// info: {title, badge?, text, buttons?}
registerTemplate('info', (data) => {
  const elText = el('div', 'ui-tpl-text', text(data.text));
  return { title: text(data.title, 'Mensaje'), badge: text(data.badge) || undefined, body: elText, size: 'md', buttons: buttons(data.buttons) };
});

// list: {title, badge?, columns: [..], rows: [[..]], highlight?: índice de fila, buttons?}
registerTemplate('list', (data) => {
  const elTable = el('table', 'ui-tpl-table');
  const listColumns = Array.isArray(data.columns) ? data.columns.map((column) => text(column)) : [];
  if (listColumns.length) {
    const elHead = document.createElement('thead');
    const elRow = document.createElement('tr');
    for (const szColumn of listColumns) {
      elRow.appendChild(el('th', '', szColumn));
    }
    elHead.appendChild(elRow);
    elTable.appendChild(elHead);
  }
  const elBody = document.createElement('tbody');
  const listRows = Array.isArray(data.rows) ? data.rows : [];
  listRows.forEach((row, iRow) => {
    if (!Array.isArray(row)) {
      return;
    }
    const elRow = document.createElement('tr');
    elRow.classList.toggle('highlight', data.highlight === iRow);
    for (const cell of row) {
      elRow.appendChild(el('td', '', text(cell)));
    }
    elBody.appendChild(elRow);
  });
  elTable.appendChild(elBody);
  const elWrap = el('div', 'ui-tpl-scroll');
  elWrap.appendChild(elTable);
  return { title: text(data.title, 'Lista'), badge: text(data.badge) || undefined, body: elWrap, size: 'lg', buttons: buttons(data.buttons) };
});

// menu: {title, badge?, options: [{label, detail?, command, disabled?}], buttons?}
registerTemplate('menu', (data, ctx) => {
  const listRaw = Array.isArray(data.options) ? data.options : [];
  const listOptions: ModalOption[] = listRaw
    .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
    .slice(0, 9)
    .map((entry, iIndex) => ({
      key: String(iIndex + 1),
      label: text(entry.label, `Opción ${iIndex + 1}`),
      detail: text(entry.detail) || undefined,
      disabled: entry.disabled === true,
      onSelect: () => {
        const szCommand = text(entry.command);
        if (szCommand) {
          ctx.runCommand(szCommand);
        }
      },
    }));
  return { title: text(data.title, 'Menú'), badge: text(data.badge) || undefined, options: listOptions, layout: 'list', buttons: buttons(data.buttons) };
});

// account: datos de la base a través del proxy (/api/player, con la sesión del jugador). Sin datos del servidor.
registerTemplate('account', () => {
  const elBody = el('div', 'ui-tpl-text', 'Cargando…');
  void (async () => {
    try {
      const response = await fetch('/api/player', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const player = (await response.json()) as { logged: boolean; name: string; account: string; provider: string };
      const elList = el('dl', 'ui-tpl-fields');
      const listFields: Array<[string, string]> = player.logged
        ? [['Nombre', player.name], ['Cuenta', player.account], ['Inicio de sesión', player.provider]]
        : [['Estado', 'Jugás como invitado: iniciá sesión con Discord (menú de ESC) para guardar tu progreso']];
      for (const [szLabel, szValue] of listFields) {
        elList.append(el('dt', '', szLabel), el('dd', '', szValue));
      }
      elBody.replaceChildren(elList);
    } catch (error) {
      elBody.textContent = `No se pudieron leer los datos (${error instanceof Error ? error.message : String(error)}).`;
    }
  })();
  return { title: 'Mi cuenta', body: elBody, size: 'md' };
});
