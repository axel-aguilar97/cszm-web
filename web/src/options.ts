// Ventana de opciones del juego (HTML). Los valores viven en settings.ts; acá solo se dibujan y se editan.

import {
  KEY_ACTIONS, MIC_SETTING_ID, SECTIONS, SETTINGS, bindCommand, getDefaultBinds, getDefaultValues, keyLabel,
  keyNameFromKeyboard, keyNameFromMouse, keyNameFromWheel, loadBinds, loadValues, saveBinds, saveValues,
  settingToCommands, type KeyBinds, type SectionId, type SettingDef, type SettingsValues,
} from './settings';

export interface OptionsCallbacks {
  onCommands(listCommands: string[]): void; // comandos para el motor (si está corriendo)
  onMicChange(bEnabled: boolean): Promise<boolean>; // devuelve si quedó activado (el permiso puede fallar)
  onClose(): void;
}

export interface OptionsPanel {
  open(): void;
  close(): void;
  isOpen(): boolean;
  setMic(bEnabled: boolean): void;
  // Devuelve true si la tecla se usó para asignar un control (y no debe ir a otro lado)
  handleKey(event: KeyboardEvent): boolean;
}

export function createOptionsPanel(callbacks: OptionsCallbacks): OptionsPanel {
  const elModal = document.querySelector<HTMLDivElement>('#options')!;
  const elNav = document.querySelector<HTMLElement>('#options-nav')!;
  const elTitle = document.querySelector<HTMLHeadingElement>('#options-title')!;
  const elList = document.querySelector<HTMLDivElement>('#options-list')!;
  const elReset = document.querySelector<HTMLButtonElement>('#options-reset')!;
  const elDone = document.querySelector<HTMLButtonElement>('#options-done')!;

  let g_values: SettingsValues = loadValues();
  let g_binds: KeyBinds = loadBinds();
  let g_szSection: SectionId = 'mouse';
  let g_szCapturing: string | null = null; // comando que espera tecla

  const listNavButtons = SECTIONS.map((section) => {
    const elButton = document.createElement('button');
    elButton.type = 'button';
    elButton.textContent = section.label;
    elButton.addEventListener('click', () => showSection(section.id));
    elNav.appendChild(elButton);
    return { id: section.id, elButton };
  });

  function setValue(setting: SettingDef, value: number | boolean | string): void {
    g_values[setting.id] = value;
    saveValues(g_values);
    callbacks.onCommands(settingToCommands(setting, value));
  }

  function renderSetting(setting: SettingDef): HTMLElement {
    const elRow = document.createElement('label');
    elRow.className = 'option-row';
    const elLabel = document.createElement('span');
    elLabel.textContent = setting.label;
    elRow.appendChild(elLabel);

    if (setting.kind === 'range') {
      const elValue = document.createElement('span');
      elValue.className = 'option-value';
      const elInput = document.createElement('input');
      elInput.type = 'range';
      elInput.min = String(setting.min);
      elInput.max = String(setting.max);
      elInput.step = String(setting.step);
      elInput.value = String(g_values[setting.id]);
      const iDecimals = setting.step < 0.1 ? 2 : setting.step < 1 ? 1 : 0;
      const showValue = () => { elValue.textContent = Number(elInput.value).toFixed(iDecimals); };
      showValue();
      elInput.addEventListener('input', () => {
        showValue();
        setValue(setting, Number(elInput.value));
      });
      elRow.append(elValue, elInput);
    } else if (setting.kind === 'toggle') {
      const elInput = document.createElement('input');
      elInput.type = 'checkbox';
      elInput.checked = Boolean(g_values[setting.id]);
      elInput.addEventListener('change', () => {
        if (setting.id === MIC_SETTING_ID) {
          void callbacks.onMicChange(elInput.checked).then((bEnabled) => {
            elInput.checked = bEnabled;
            g_values[setting.id] = bEnabled;
            saveValues(g_values);
          });
          return;
        }
        setValue(setting, elInput.checked);
      });
      elRow.appendChild(elInput);
    } else {
      const elSelect = document.createElement('select');
      for (const option of setting.options) {
        const elOption = document.createElement('option');
        elOption.value = option.value;
        elOption.textContent = option.label;
        elSelect.appendChild(elOption);
      }
      elSelect.value = String(g_values[setting.id]);
      elSelect.addEventListener('change', () => setValue(setting, elSelect.value));
      elRow.appendChild(elSelect);
    }
    return elRow;
  }

  function renderKeys(): HTMLElement[] {
    return KEY_ACTIONS.map((action) => {
      const elRow = document.createElement('div');
      elRow.className = 'option-row';
      const elLabel = document.createElement('span');
      elLabel.textContent = action.label;
      const elButton = document.createElement('button');
      elButton.type = 'button';
      elButton.className = 'key-button';
      const bCapturing = g_szCapturing === action.command;
      elButton.classList.toggle('capturing', bCapturing);
      elButton.textContent = bCapturing ? 'Apretá una tecla… (Esc cancela)' : keyLabel(g_binds[action.command]);
      elButton.addEventListener('click', (event) => {
        event.stopPropagation();
        g_szCapturing = action.command;
        render();
      });
      elRow.append(elLabel, elButton);
      return elRow;
    });
  }

  function render(): void {
    const section = SECTIONS.find((entry) => entry.id === g_szSection)!;
    elTitle.textContent = section.label;
    for (const { id, elButton } of listNavButtons) {
      elButton.setAttribute('aria-current', String(id === g_szSection));
    }
    const listRows = g_szSection === 'teclas'
      ? renderKeys()
      : SETTINGS.filter((setting) => setting.section === g_szSection).map(renderSetting);
    elList.replaceChildren(...listRows);
  }

  function showSection(szSection: SectionId): void {
    g_szSection = szSection;
    g_szCapturing = null;
    render();
  }

  function assignKey(szKey: string | null): void {
    const szCommand = g_szCapturing;
    g_szCapturing = null;
    if (!szCommand || !szKey) {
      render();
      return;
    }
    const listCommands: string[] = [];
    const szOldKey = g_binds[szCommand];
    if (szOldKey && szOldKey !== szKey) {
      listCommands.push(`unbind "${szOldKey}"`);
    }
    // Una tecla, una acción: la acción que la tenía queda sin tecla
    for (const action of KEY_ACTIONS) {
      if (action.command !== szCommand && g_binds[action.command] === szKey) {
        g_binds[action.command] = '';
      }
    }
    g_binds[szCommand] = szKey;
    listCommands.push(bindCommand(szKey, szCommand));
    saveBinds(g_binds);
    callbacks.onCommands(listCommands);
    render();
  }

  // Botones del mouse y rueda mientras se espera una tecla
  document.addEventListener('mousedown', (event) => {
    if (g_szCapturing && elModal.contains(event.target as Node)) {
      event.preventDefault();
      assignKey(keyNameFromMouse(event.button));
    }
  }, true);
  document.addEventListener('wheel', (event) => {
    if (g_szCapturing) {
      event.preventDefault();
      assignKey(keyNameFromWheel(event));
    }
  }, { capture: true, passive: false });

  elReset.addEventListener('click', () => {
    if (g_szSection === 'teclas') {
      const listCommands = KEY_ACTIONS.filter((action) => g_binds[action.command]).map((action) => `unbind "${g_binds[action.command]}"`);
      g_binds = getDefaultBinds();
      saveBinds(g_binds);
      listCommands.push(...KEY_ACTIONS.map((action) => bindCommand(g_binds[action.command], action.command)));
      callbacks.onCommands(listCommands);
    } else {
      const defaults = getDefaultValues();
      for (const setting of SETTINGS.filter((entry) => entry.section === g_szSection && entry.id !== MIC_SETTING_ID)) {
        g_values[setting.id] = defaults[setting.id];
        callbacks.onCommands(settingToCommands(setting, defaults[setting.id]));
      }
      saveValues(g_values);
    }
    render();
  });

  const panel: OptionsPanel = {
    open() {
      g_values = loadValues();
      g_binds = loadBinds();
      g_szCapturing = null;
      render();
      elModal.hidden = false;
    },
    close() {
      g_szCapturing = null;
      elModal.hidden = true;
      callbacks.onClose();
    },
    isOpen: () => !elModal.hidden,
    setMic(bEnabled) {
      g_values[MIC_SETTING_ID] = bEnabled;
      saveValues(g_values);
      if (!elModal.hidden) {
        render();
      }
    },
    handleKey(event) {
      if (!g_szCapturing) {
        return false;
      }
      if (event.type === 'keydown') {
        assignKey(event.code === 'Escape' ? null : keyNameFromKeyboard(event));
      }
      return true;
    },
  };
  elDone.addEventListener('click', () => panel.close());
  return panel;
}

export function loadAllSettings(): { values: SettingsValues; binds: KeyBinds } {
  return { values: loadValues(), binds: loadBinds() };
}
