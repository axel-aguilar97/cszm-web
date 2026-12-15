// MOTD (capa 1, compatibilidad): show_motd de AMXX y el motdfile del servidor se ven en un modal.
// - Texto plano: tal cual, respetando los saltos de línea.
// - HTML: dentro de un <iframe sandbox="allow-scripts"> con srcdoc. Corre su JS pero sin acceso a la página,
//   las cookies ni la sesión (otro origen). Los enlaces se abren en otra pestaña.
// - URL: dentro del modal solo si el dominio está en MOTD_URL_HOSTS (cstrike.ts); si no, como enlace.
// Mientras el MOTD está abierto, los menús que llegan (ej. elegir equipo al entrar) esperan a que se cierre.

import { onUi } from './bridge';
import { MOTD_URL_HOSTS } from './cstrike';
import type { GameModal } from './modal';
import { getGameState } from './state';

interface MotdData {
  title: string;
  text: string;
}

const MOTD_ID = 'motd';
const HTML_PATTERN = /<(!doctype|html|body|head|br|p|div|a|b|i|span|table|img|style|script|h[1-6]|ul|li|font|center)\b/i;

let g_listPending: Array<() => void> = [];
let g_modal: GameModal | null = null;

// Para los menús: si hay un MOTD abierto, el menú se abre recién cuando se cierre
export function afterMotd(callback: () => void): boolean {
  if (g_modal?.currentId() !== MOTD_ID) {
    return false;
  }
  g_listPending.push(callback);
  return true;
}

function runPending(): void {
  const listPending = g_listPending;
  g_listPending = [];
  for (const callback of listPending) {
    callback();
  }
}

function parseUrl(szText: string): URL | null {
  const szTrimmed = szText.trim();
  if (!/^https?:\/\/\S+$/i.test(szTrimmed)) {
    return null;
  }
  try {
    return new URL(szTrimmed);
  } catch {
    return null;
  }
}

function buildFrame(): HTMLIFrameElement {
  const elFrame = document.createElement('iframe');
  elFrame.className = 'ui-motd-frame';
  elFrame.referrerPolicy = 'no-referrer';
  return elFrame;
}

function buildBody(szText: string): HTMLElement {
  const url = parseUrl(szText);
  if (url) {
    if (MOTD_URL_HOSTS.includes(url.hostname)) {
      const elFrame = buildFrame();
      elFrame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');
      elFrame.src = url.href;
      return elFrame;
    }
    const elWrap = document.createElement('p');
    elWrap.className = 'ui-motd-text';
    const elLink = document.createElement('a');
    elLink.href = url.href;
    elLink.target = '_blank';
    elLink.rel = 'noopener noreferrer';
    elLink.textContent = url.href;
    elWrap.append('El servidor quiere mostrarte una página: ', elLink);
    return elWrap;
  }

  if (HTML_PATTERN.test(szText)) {
    const elFrame = buildFrame();
    // Sin allow-same-origin: el HTML queda en un origen aparte aunque corra scripts
    elFrame.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
    elFrame.srcdoc = `<base target="_blank">${szText}`;
    return elFrame;
  }

  const elText = document.createElement('div');
  elText.className = 'ui-motd-text';
  elText.textContent = szText;
  return elText;
}

export function initMotd(modal: GameModal): void {
  g_modal = modal;

  onUi('motd', (raw) => {
    const data = raw as unknown as MotdData;
    if (!data.text?.trim()) {
      return;
    }
    // show_motd manda su título como nombre del servidor; el MOTD de bienvenida trae el nombre real
    // Al entrar el MOTD llega antes que el estado de la partida: ahí el título es el nombre del servidor
    const szServer = getGameState().round?.server ?? '';
    const bOwnTitle = !!szServer && !!data.title && data.title !== szServer;
    modal.setHeading(szServer || data.title);
    modal.open({
      id: MOTD_ID,
      title: bOwnTitle ? data.title : 'Mensaje del servidor',
      body: buildBody(data.text),
      size: 'lg',
      actions: [{ key: '0', label: 'Cerrar', onSelect: runPending }],
      onClose: runPending,
    });
  });
}

// Para probar con ?dev: cszm.motdTest('<b>hola</b>')
export function motdTestText(szText: string): string {
  return `motd\t${JSON.stringify({ title: 'Prueba de MOTD', text: szText })}`;
}
