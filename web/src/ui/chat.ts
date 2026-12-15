// Chat del juego en la página: mensajes (evento "chat" del cliente, saytext.cpp) y campo para escribir
// (evento "chat" del motor al hacer messagemode/messagemode2, cszm_web.c: cszmWebOpenChat).
// Colores de CS en los textos ya armados: ver colors.ts.

import { onUi } from './bridge';
import { CHAT, CHAT_FORMATS } from './cstrike';
import { renderCsColors, teamTone } from './colors';
import { getGameState } from './state';

export interface GameChat {
  open(szCommand: string): void; // "say", "say_team" u otro comando de messagemode
  isOpen(): boolean;
  close(): void;
  clear(): void;
}

interface ChatLine {
  el: HTMLElement;
  iTime: number;
}

function playerTeam(iClient: number): number {
  return getGameState().players.find((player) => player.id === iClient)?.team ?? 0;
}

function span(szClass: string, szText: string): HTMLSpanElement {
  const elSpan = document.createElement('span');
  elSpan.className = szClass;
  elSpan.textContent = szText;
  return elSpan;
}

function renderPlayer(data: Record<string, unknown>): HTMLElement[] | null {
  const format = CHAT_FORMATS[String(data.key)];
  if (!format) {
    return null;
  }
  const iTeam = Number(data.team) || playerTeam(Number(data.client) || 0) || format.team || 0;
  const szName = String(data.name ?? '');
  const szText = String(data.text ?? '').replace(/[\r\n]+$/, '');
  const elName = span('ui-chat-name', szName);
  elName.dataset.tone = teamTone(iTeam);
  if (format.nameChange) {
    return [span('ui-chat-info', '* '), elName, span('ui-chat-info', ' ahora se llama '), span('ui-chat-name', szText)];
  }
  const listParts: HTMLElement[] = [];
  if (format.prefix) {
    listParts.push(span('ui-chat-prefix', `${format.prefix} `));
  }
  listParts.push(elName);
  const szPlace = String(data.place ?? '');
  if (szPlace) {
    listParts.push(span('ui-chat-place', ` @ ${szPlace}`));
  }
  listParts.push(span('cs-normal', `: ${szText}`));
  return listParts;
}

export function initChat(sendCommand: (szCommand: string) => void, onFocusGame: () => void): GameChat {
  const elRoot = document.createElement('div');
  elRoot.className = 'ui-chat';
  const elLines = document.createElement('div');
  elLines.className = 'ui-chat-lines';
  const elForm = document.createElement('form');
  elForm.className = 'ui-chat-form';
  elForm.hidden = true;
  const elMode = document.createElement('span');
  elMode.className = 'ui-chat-mode';
  const elInput = document.createElement('input');
  elInput.type = 'text';
  elInput.maxLength = CHAT.maxLength;
  elInput.autocomplete = 'off';
  elInput.spellcheck = false;
  const elCount = document.createElement('span');
  elCount.className = 'ui-chat-count';
  elForm.append(elMode, elInput, elCount);
  elRoot.append(elLines, elForm);
  document.body.appendChild(elRoot);

  const listLines: ChatLine[] = [];
  let g_szCommand = 'say';
  let g_bEnabled = true;

  function refresh(): void {
    const bOpen = !elForm.hidden;
    const iNow = performance.now();
    elRoot.classList.toggle('open', bOpen);
    listLines.forEach((line, iIndex) => {
      const bRecent = iIndex >= listLines.length - CHAT.visibleLines && iNow - line.iTime < CHAT.lineSeconds * 1000;
      line.el.classList.toggle('shown', bOpen || bRecent);
    });
  }

  function addLine(listParts: HTMLElement[]): void {
    if (!listParts.length) {
      return;
    }
    const elLine = document.createElement('div');
    elLine.className = 'ui-chat-line';
    elLine.append(...listParts);
    elLines.appendChild(elLine);
    listLines.push({ el: elLine, iTime: performance.now() });
    while (listLines.length > CHAT.historyLines) {
      listLines.shift()!.el.remove();
    }
    refresh();
    if (!elForm.hidden) {
      elLines.scrollTop = elLines.scrollHeight;
    }
  }

  onUi('chat', (data) => {
    if (!g_bEnabled) {
      return;
    }
    // Equipo de quien habla en ese momento (lo manda el cliente); si no vino, el de la lista de jugadores
    const iTeam = Number(data.team) || playerTeam(Number(data.client) || 0);
    const listParts = renderPlayer(data) ?? renderCsColors(String(data.raw ?? ''), teamTone(iTeam));
    addLine(listParts);
  });
  onUi('state', (data) => {
    g_bEnabled = data.enabled !== false;
    elRoot.hidden = !g_bEnabled;
  });

  window.setInterval(refresh, 500);

  function updateCount(): void {
    const iLeft = CHAT.maxLength - elInput.value.length;
    elCount.textContent = iLeft <= 30 ? String(iLeft) : '';
  }
  elInput.addEventListener('input', updateCount);

  function close(): void {
    if (elForm.hidden) {
      return;
    }
    elForm.hidden = true;
    elInput.value = '';
    elInput.blur();
    elLines.scrollTop = elLines.scrollHeight;
    refresh();
    onFocusGame();
  }

  elForm.addEventListener('submit', (event) => {
    event.preventDefault();
    // Sin comillas ni saltos: el mensaje va entre comillas en el comando
    const szText = elInput.value.replace(/["\r\n]/g, "'").trim();
    if (szText) {
      sendCommand(`${g_szCommand} "${szText}"`);
    }
    close();
  });
  elInput.addEventListener('keydown', (event) => {
    if (event.code === 'Escape') {
      event.preventDefault();
      close();
    }
  });
  // Clic en el historial (barra de desplazamiento, texto): el campo no pierde el foco y el chat sigue abierto
  elRoot.addEventListener('mousedown', (event) => {
    if (!elForm.hidden && event.target !== elInput) {
      event.preventDefault();
    }
  });
  elInput.addEventListener('blur', () => {
    // Clic afuera (o la ventana pierde el foco): se cierra como el chat del juego
    window.setTimeout(() => {
      if (document.activeElement !== elInput) {
        close();
      }
    }, 0);
  });

  return {
    open(szCommand) {
      if (!g_bEnabled) {
        return;
      }
      g_szCommand = /^[a-z0-9_]+$/i.test(szCommand) ? szCommand : 'say';
      elMode.textContent = g_szCommand === 'say' ? 'Todos' : g_szCommand === 'say_team' ? 'Equipo' : g_szCommand;
      elMode.dataset.tone = g_szCommand === 'say_team' ? teamTone(getGameState().players.find((player) => player.id === getGameState().local)?.team ?? 0) : 'all';
      elForm.hidden = false;
      updateCount();
      refresh();
      elLines.scrollTop = elLines.scrollHeight;
      elInput.focus();
    },
    isOpen: () => !elForm.hidden,
    close,
    clear() {
      close();
      listLines.splice(0).forEach((line) => line.el.remove());
    },
  };
}
