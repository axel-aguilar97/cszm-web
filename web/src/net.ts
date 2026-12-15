// Red del motor en el navegador: implementa Module.cszmNet (ver engine/platform/emscripten/cszm_web.c).
// Un RTCDataChannel no confiable y sin orden lleva los paquetes UDP del juego hasta cszm-proxy,
// que los reenvía a xashds. El motor cree que habla UDP con una IP:puerto cualquiera:
// las respuestas se le entregan como si vinieran de la última dirección a la que envió.

export interface CszmNet {
  send(iSocket: number, bufData: Uint8Array<ArrayBuffer>, iAddr: number, iPort: number): number;
  recv(iSocket: number): { data: Uint8Array; addr: number; port: number } | null;
}

export interface GameChannel {
  net: CszmNet;
  close(): void;
  stats(): { sent: number; received: number; dropped: number };
}

const MAX_QUEUE = 1024; // paquetes en espera antes de descartar (UDP también descarta)
const MAX_BUFFERED_BYTES = 256 * 1024; // si el canal se atrasa, descartar en vez de acumular latencia

// szServerId: servidor elegido en el inicio (el proxy lo busca en servers/servers.json)
// szName: nombre en el juego (el proxy no deja que un invitado use el nickname de una cuenta)
export async function openGameChannel(szSignalUrl: string, szServerId: string, szName: string, onLog?: (szLine: string) => void): Promise<GameChannel> {
  const pc = new RTCPeerConnection();
  const channel = pc.createDataChannel('game', { ordered: false, maxRetransmits: 0 });
  channel.binaryType = 'arraybuffer';

  const listQueue: Uint8Array[] = [];
  let iLastSocket = -1;
  let iLastAddr = 0;
  let iLastPort = 0;
  let iSent = 0;
  let iReceived = 0;
  let iDropped = 0;

  channel.onmessage = (event: MessageEvent<ArrayBuffer>) => {
    iReceived++;
    if (listQueue.length >= MAX_QUEUE) {
      listQueue.shift();
      iDropped++;
    }
    listQueue.push(new Uint8Array(event.data));
  };

  const opened = new Promise<void>((resolve, reject) => {
    channel.onopen = () => resolve();
    pc.onconnectionstatechange = () => {
      onLog?.(`[net] estado WebRTC: ${pc.connectionState}`);
      if (pc.connectionState === 'failed') reject(new Error('WebRTC falló (¿proxy y puerto UDP 8443 accesibles?)'));
    };
  });

  // Oferta completa (sin trickle): se espera el fin de la recolección de candidatos
  await pc.setLocalDescription(await pc.createOffer());
  await new Promise<void>((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') {
        pc.removeEventListener('icegatheringstatechange', onChange);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', onChange);
    setTimeout(resolve, 2000); // sin STUN la recolección es inmediata; tope por las dudas
  });

  const response = await fetch(szSignalUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sdp: pc.localDescription!.sdp, type: 'offer', server: szServerId, name: szName }), // la sesión va en la cookie
  });
  if (!response.ok) {
    pc.close();
    const szText = (await response.text()).trim();
    // 403 = baneado (el texto ya explica motivo y vencimiento); 404, 409 (nombre registrado), 429 y 503 también
    // traen un texto para el jugador
    if ([403, 404, 409, 429, 503].includes(response.status) && szText) {
      throw new Error(szText);
    }
    throw new Error(`Señalización rechazada: ${response.status} ${szText}`);
  }
  await pc.setRemoteDescription(await response.json());

  await Promise.race([
    opened,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Timeout abriendo el canal de juego')), 10000)),
  ]);
  onLog?.('[net] canal de juego abierto');

  const net: CszmNet = {
    send(iSocket, bufData, iAddr, iPort) {
      if (channel.readyState !== 'open') return -1;
      iLastSocket = iSocket;
      iLastAddr = iAddr;
      iLastPort = iPort;
      if (channel.bufferedAmount > MAX_BUFFERED_BYTES) {
        iDropped++;
        return bufData.length; // como UDP: se "envió" pero se perdió
      }
      channel.send(bufData);
      iSent++;
      return bufData.length;
    },
    recv(iSocket) {
      if (iSocket !== iLastSocket || listQueue.length === 0) return null;
      return { data: listQueue.shift()!, addr: iLastAddr, port: iLastPort };
    },
  };

  return {
    net,
    close() {
      channel.close();
      pc.close();
    },
    stats: () => ({ sent: iSent, received: iReceived, dropped: iDropped }),
  };
}
