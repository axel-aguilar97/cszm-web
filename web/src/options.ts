// Ventana de opciones del juego (HTML). Los valores viven en settings.ts; acá solo se dibujan y se editan.

import {
  BIND_SLOTS, KEY_ACTIONS, MIC_SETTING_ID, SECTIONS, SETTINGS, bindCommand, getDefaultBinds, getDefaultValues, keyLabel,
  keyNameFromKeyboard, keyNameFromMouse, keyNameFromWheel, loadBinds, loadValues, saveBinds, saveValues,
  settingToCommands, type KeyBinds, type SectionId, type SettingDef, type SettingsValues,
} from './settings';

export interface OptionsCallbacks {
  onCommands(listCommands: string[]): void; // comandos para el motor (si está corriendo)
  onMicChange(bEnabled: boolean): Promise<boolean>; // devuelve si quedó activado (el permiso puede fallar)
  // Cuenta con sesión (sección "Cuenta"); null = invitado o sin nicknames: la sección no aparece
  getAccount(): AccountInfo | null;
  onChangeNickname(szNickname: string): Promise<{ ok: boolean; error: string }>;
  onClose(): void;
}

export interface AccountInfo {
  nickname: string;
  nextChange: string; // RFC 3339; vacío = puede cambiarlo ahora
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
  let g_iCaptureSlot = 0; // 0 principal, 1 secundaria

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
      const elKeys = document.createElement('div');
      elKeys.className = 'key-buttons';
      for (let iSlot = 0; iSlot < BIND_SLOTS; iSlot++) {
        const elButton = document.createElement('button');
        elButton.type = 'button';
        elButton.className = 'key-button';
        const szKey = g_binds[action.command][iSlot];
        const bCapturing = g_szCapturing === action.command && g_iCaptureSlot === iSlot;
        elButton.classList.toggle('capturing', bCapturing);
        elButton.classList.toggle('empty', !szKey);
        elButton.textContent = bCapturing ? 'Apretá una tecla…' : szKey ? keyLabel(szKey) : '—';
        elButton.title = bCapturing
          ? 'Esc cancela · Supr deja sin tecla'
          : iSlot === 0 ? 'Tecla principal' : 'Tecla secundaria';
        elButton.addEventListener('click', (event) => {
          event.stopPropagation();
          g_szCapturing = action.command;
          g_iCaptureSlot = iSlot;
          render();
        });
        elKeys.appendChild(elButton);
      }
      elRow.append(elLabel, elKeys);
      return elRow;
    });
  }

  let g_szAccountMessage = '';
  let g_bAccountError = false;

  // Cuenta: nickname (el nombre en los servidores), único y con un cambio cada 30 días (proxy/nickname.go)
  function renderAccount(account: AccountInfo): HTMLElement[] {
    const elCurrent = document.createElement('div');
    elCurrent.className = 'option-row';
    const elLabel = document.createElement('span');
    elLabel.textContent = 'Tu nombre en los servidores';
    const elName = document.createElement('strong');
    elName.className = 'account-nickname';
    elName.textContent = account.nickname;
    elCurrent.append(elLabel, elName);

    const elForm = document.createElement('form');
    elForm.className = 'option-row account-form';
    const elInput = document.createElement('input');
    elInput.type = 'text';
    elInput.maxLength = 24;
    elInput.spellcheck = false;
    elInput.placeholder = 'Nombre nuevo';
    elInput.setAttribute('aria-label', 'Nombre nuevo');
    const elButton = document.createElement('button');
    elButton.type = 'submit';
    elButton.textContent = 'Cambiar';
    const dateNext = account.nextChange ? new Date(account.nextChange) : null;
    const bLocked = dateNext !== null && dateNext.getTime() > Date.now();
    elInput.disabled = bLocked;
    elButton.disabled = bLocked;
    elForm.append(elInput, elButton);
    elForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const szNickname = elInput.value.trim();
      if (!szNickname) {
        return;
      }
      elInput.disabled = true;
      elButton.disabled = true;
      void callbacks.onChangeNickname(szNickname).then((result) => {
        g_szAccountMessage = result.ok ? 'Listo: ya tenés tu nombre nuevo.' : result.error;
        g_bAccountError = !result.ok;
        render();
      });
    });

    const elHint = document.createElement('p');
    elHint.className = 'option-hint';
    elHint.textContent = bLocked
      ? `Podés volver a cambiarlo el ${dateNext!.toLocaleString('es-AR', { dateStyle: 'long', timeStyle: 'short' })}.`
      : 'Es tu identificación en los servidores: único, de 2 a 24 caracteres. Después de cambiarlo, el próximo cambio es en 30 días.';
    const listRows: HTMLElement[] = [elCurrent, elForm, elHint];
    if (g_szAccountMessage) {
      const elMessage = document.createElement('p');
      elMessage.className = `option-hint ${g_bAccountError ? 'error' : 'ok'}`;
      elMessage.textContent = g_szAccountMessage;
      listRows.push(elMessage);
    }
    return listRows;
  }

  function render(): void {
    const account = callbacks.getAccount();
    if (g_szSection === 'cuenta' && !account) {
      g_szSection = 'mouse';
    }
    const section = SECTIONS.find((entry) => entry.id === g_szSection)!;
    elTitle.textContent = section.label;
    for (const { id, elButton } of listNavButtons) {
      elButton.setAttribute('aria-current', String(id === g_szSection));
      if (id === 'cuenta') {
        elButton.hidden = !account;
      }
    }
    elReset.hidden = g_szSection === 'cuenta';
    const listRows = g_szSection === 'teclas'
      ? renderKeys()
      : g_szSection === 'cuenta'
        ? renderAccount(account!)
        : SETTINGS.filter((setting) => setting.section === g_szSection).map(renderSetting);
    elList.replaceChildren(...listRows);
  }

  function showSection(szSection: SectionId): void {
    g_szSection = szSection;
    g_szCapturing = null;
    g_szAccountMessage = '';
    render();
  }

  // szKey: tecla nueva; '' deja el lugar sin tecla; null cancela
  function assignKey(szKey: string | null): void {
    const szCommand = g_szCapturing;
    const iSlot = g_iCaptureSlot;
    g_szCapturing = null;
    if (!szCommand || szKey === null) {
      render();
      return;
    }
    const listCommands: string[] = [];
    const listKeys = g_binds[szCommand];
    const szOldKey = listKeys[iSlot];
    if (szOldKey && szOldKey !== szKey) {
      listCommands.push(`unbind "${szOldKey}"`);
    }
    if (szKey) {
      // Una tecla, una acción: donde estaba asignada (otra acción u otro lugar de esta) queda libre
      for (const action of KEY_ACTIONS) {
        g_binds[action.command] = g_binds[action.command].map((szOther, iOther) =>
          szOther === szKey && !(action.command === szCommand && iOther === iSlot) ? '' : szOther);
      }
      listCommands.push(bindCommand(szKey, szCommand));
    }
    g_binds[szCommand][iSlot] = szKey;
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
      const listCommands = KEY_ACTIONS.flatMap((action) => g_binds[action.command].filter(Boolean).map((szKey) => `unbind "${szKey}"`));
      g_binds = getDefaultBinds();
      saveBinds(g_binds);
      listCommands.push(...KEY_ACTIONS.flatMap((action) => g_binds[action.command].filter(Boolean).map((szKey) => bindCommand(szKey, action.command))));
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
      g_szAccountMessage = '';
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
        assignKey(event.code === 'Escape' ? null : event.code === 'Delete' ? '' : keyNameFromKeyboard(event));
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
