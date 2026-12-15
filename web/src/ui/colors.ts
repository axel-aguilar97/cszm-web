// Códigos de color de CS en textos del servidor (chat, print_center):
//   \x01 normal, \x03 color de un equipo (el de quien habla; en print_center, el propio), \x04 verde.
// El \x02 del principio (marca de HUD_PRINTTALK) y otros bytes de control se descartan. Todo va como texto.

import { TEAM_CT, TEAM_SPECTATOR, TEAM_T } from './cstrike';

export type ColorTone = 't' | 'ct' | 'spec' | 'none';

export function teamTone(iTeam: number): ColorTone {
  return iTeam === TEAM_T ? 't' : iTeam === TEAM_CT ? 'ct' : iTeam === TEAM_SPECTATOR ? 'spec' : 'none';
}

export interface ColorPart {
  kind: 'normal' | 'team' | 'green';
  text: string;
}

export function parseCsColors(szRaw: string): ColorPart[] {
  const listParts: ColorPart[] = [];
  let szKind: ColorPart['kind'] = 'normal';
  let szBuffer = '';
  const flush = () => {
    if (szBuffer) {
      listParts.push({ kind: szKind, text: szBuffer });
      szBuffer = '';
    }
  };
  for (const szChar of szRaw.replace(/[\r\n]+$/, '')) {
    const iCode = szChar.charCodeAt(0);
    if (iCode === 1 || iCode === 3 || iCode === 4) {
      flush();
      szKind = iCode === 3 ? 'team' : iCode === 4 ? 'green' : 'normal';
    } else if (iCode >= 32 || szChar === '\n') {
      szBuffer += szChar;
    }
  }
  flush();
  return listParts;
}

// Spans con clase cs-normal / cs-team (con data-tone) / cs-green
export function renderCsColors(szRaw: string, szTone: ColorTone): HTMLSpanElement[] {
  return parseCsColors(szRaw).map((part) => {
    const elSpan = document.createElement('span');
    elSpan.className = `cs-${part.kind}`;
    elSpan.textContent = part.text;
    if (part.kind === 'team') {
      elSpan.dataset.tone = szTone;
    }
    return elSpan;
  });
}
