// Modal común de la capa de UI (equipo, personaje, compra, MOTD...). Formato único para todas las ventanas:
//   encabezado (nombre del servidor), título de sección con un distintivo opcional,
//   opciones numeradas (teclas 1–9) y una fila de acciones abajo (ej. 5 Automático, 0 Cancelar).
// Con el modal abierto el puntero queda libre; al elegir (tecla o clic, ambos gestos del usuario) se vuelve
// a capturar. Escape cierra.

export interface ModalOption {
  key: string; // '1'…'9' o '0': la tecla que la elige
  label: string;
  detail?: string; // texto secundario: precio, "14 jugadores"...
  disabled?: boolean;
  tone?: 't' | 'ct' | 'accent'; // color del borde
  awaitsMenu?: boolean; // el servidor responde con otro menú (equipo -> personaje): no recapturar el puntero
  onSelect: () => void;
}

export interface ModalSpec {
  id: string; // quién lo abrió (ej. 'team', 'buy'): permite cerrar solo el propio
  heading?: string; // arriba de todo; por defecto el nombre del servidor
  title: string;
  badge?: string;
  badgeTone?: 't' | 'ct' | 'money';
  options?: ModalOption[];
  actions?: ModalOption[];
  layout?: 'cards' | 'list'; // tarjetas (equipos, categorías) o lista (armas con precio)
  columns?: number;
  body?: HTMLElement; // contenido libre (MOTD, plantillas)
  size?: 'sm' | 'md' | 'lg';
  dismissable?: boolean; // false: Escape y "0" no la cierran (ej. primer ingreso, sin "Cancelar"). Por defecto true
  onClose?: () => void; // Escape, o "0" si no hay una acción con esa tecla
}

export interface ModalCallbacks {
  onOpen(): void; // soltar el puntero
  onClose(bResume: boolean): void; // bResume: volver a capturar el puntero (hubo gesto del usuario)
}

export interface GameModal {
  open(spec: ModalSpec): void;
  close(szId?: string): void;
  isOpen(): boolean;
  currentId(): string | null;
  handleKey(event: KeyboardEvent): boolean;
  setHeading(szHeading: string): void;
}

const DEFAULT_HEADING = 'Counter-Strike-Zombies: Web';

function keyFromEvent(event: KeyboardEvent): string | null {
  const listMatch = /^(?:Digit|Numpad)([0-9])$/.exec(event.code);
  return listMatch ? listMatch[1] : null;
}

export function createGameModal(callbacks: ModalCallbacks): GameModal {
  const elRoot = document.createElement('div');
  elRoot.className = 'ui-modal';
  elRoot.hidden = true;
  elRoot.setAttribute('role', 'dialog');
  elRoot.setAttribute('aria-modal', 'true');
  document.body.appendChild(elRoot);

  let g_spec: ModalSpec | null = null;
  let g_szHeading = DEFAULT_HEADING;
  let g_bSelecting = false;

  function buildOption(option: ModalOption, szClass: string): HTMLButtonElement {
    const elButton = document.createElement('button');
    elButton.type = 'button';
    elButton.className = szClass;
    if (option.tone) {
      elButton.dataset.tone = option.tone;
    }
    elButton.disabled = Boolean(option.disabled);

    const elKey = document.createElement('span');
    elKey.className = 'ui-key';
    elKey.textContent = option.key;
    const elLabel = document.createElement('span');
    elLabel.className = 'ui-label';
    elLabel.textContent = option.label;
    elButton.append(elKey, elLabel);
    if (option.detail) {
      const elDetail = document.createElement('span');
      elDetail.className = 'ui-detail';
      elDetail.textContent = option.detail;
      elButton.appendChild(elDetail);
    }
    elButton.addEventListener('click', () => select(option));
    return elButton;
  }

  function render(spec: ModalSpec): void {
    elRoot.replaceChildren();
    const elCard = document.createElement('div');
    elCard.className = `ui-card ui-${spec.size ?? 'md'}`;

    const elHeading = document.createElement('p');
    elHeading.className = 'ui-heading';
    elHeading.textContent = spec.heading ?? g_szHeading;

    const elTitleRow = document.createElement('div');
    elTitleRow.className = 'ui-title-row';
    const elTitle = document.createElement('h2');
    elTitle.className = 'ui-title';
    elTitle.textContent = spec.title;
    elTitleRow.appendChild(elTitle);
    if (spec.badge) {
      const elBadge = document.createElement('span');
      elBadge.className = 'ui-badge';
      if (spec.badgeTone) {
        elBadge.dataset.tone = spec.badgeTone;
      }
      elBadge.textContent = spec.badge;
      elTitleRow.appendChild(elBadge);
    }
    elCard.append(elHeading, elTitleRow);

    if (spec.body) {
      const elBody = document.createElement('div');
      elBody.className = 'ui-body';
      elBody.appendChild(spec.body);
      elCard.appendChild(elBody);
    }

    if (spec.options?.length) {
      const elOptions = document.createElement('div');
      const szLayout = spec.layout ?? 'cards';
      elOptions.className = `ui-options ui-${szLayout}`;
      if (szLayout === 'cards') {
        elOptions.style.setProperty('--ui-columns', String(spec.columns ?? Math.min(spec.options.length, 3)));
      }
      for (const option of spec.options) {
        elOptions.appendChild(buildOption(option, 'ui-option'));
      }
      elCard.appendChild(elOptions);
    }

    if (spec.actions?.length) {
      const elActions = document.createElement('div');
      elActions.className = 'ui-actions';
      for (const option of spec.actions) {
        elActions.appendChild(buildOption(option, 'ui-action'));
      }
      elCard.appendChild(elActions);
    }

    elRoot.appendChild(elCard);
  }

  function hide(): ModalSpec | null {
    const spec = g_spec;
    g_spec = null;
    elRoot.hidden = true;
    elRoot.replaceChildren();
    return spec;
  }

  // Elegir: se cierra y se ejecuta la acción. Si la acción abre otro modal (submenú), el puntero sigue libre.
  function select(option: ModalOption): void {
    if (!g_spec || option.disabled) {
      return;
    }
    g_bSelecting = true;
    hide();
    try {
      option.onSelect();
    } finally {
      g_bSelecting = false;
    }
    if (!g_spec) {
      callbacks.onClose(!option.awaitsMenu);
    }
  }

  function dismiss(bResume: boolean): void {
    if (!g_spec || g_spec.dismissable === false) {
      return;
    }
    const spec = hide();
    if (!spec) {
      return;
    }
    spec.onClose?.();
    if (!g_spec) {
      callbacks.onClose(bResume);
    }
  }

  return {
    open(spec) {
      const bWasOpen = g_spec !== null;
      g_spec = spec;
      render(spec);
      elRoot.hidden = false;
      if (!bWasOpen && !g_bSelecting) {
        callbacks.onOpen();
      }
    },
    // Cierre pedido desde afuera (el servidor cerró el menú): sin gesto, no se recaptura el puntero
    close(szId) {
      if (!g_spec || (szId && g_spec.id !== szId)) {
        return;
      }
      hide();
      callbacks.onClose(false);
    },
    isOpen: () => g_spec !== null,
    currentId: () => g_spec?.id ?? null,
    handleKey(event) {
      if (!g_spec) {
        return false;
      }
      if (event.type === 'keydown' && !event.repeat) {
        if (event.code === 'Escape') {
          dismiss(true);
        } else {
          const szKey = keyFromEvent(event);
          const listAll = [...(g_spec.options ?? []), ...(g_spec.actions ?? [])];
          const option = szKey ? listAll.find((item) => item.key === szKey) : undefined;
          if (option) {
            select(option);
          } else if (szKey === '0') {
            dismiss(true);
          }
        }
      }
      return true; // con el modal abierto ninguna tecla llega al juego
    },
    setHeading(szHeading) {
      g_szHeading = szHeading || DEFAULT_HEADING;
    },
  };
}
