// Aceleración de hardware: el juego dibuja con WebGL 2 y necesita la GPU.
// - checkGpu(): detecta si el navegador dibuja por software (o no tiene WebGL 2) para avisarle al jugador.
// - preferHighPerformanceGpu(): en notebooks con dos GPUs pide la dedicada al crear el contexto del motor.

export type GpuStatus =
  | { kind: 'ok'; szRenderer: string }
  | { kind: 'software'; szRenderer: string }
  | { kind: 'no-webgl2' };

// Nombres de los renderers por software conocidos (Chrome/Edge, Firefox, Linux, Windows sin driver)
const SOFTWARE_RENDERERS = /swiftshader|llvmpipe|softpipe|lavapipe|microsoft basic render|software/i;

export function checkGpu(): GpuStatus {
  const elCanvas = document.createElement('canvas');
  const gl = elCanvas.getContext('webgl2');
  if (!gl) {
    return { kind: 'no-webgl2' };
  }
  // Firefox ya expone el renderer en RENDERER; Chrome/Edge en la extensión de depuración
  const extInfo = gl.getExtension('WEBGL_debug_renderer_info');
  const szRenderer = String(gl.getParameter(extInfo ? extInfo.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return SOFTWARE_RENDERERS.test(szRenderer) ? { kind: 'software', szRenderer } : { kind: 'ok', szRenderer };
}

// Dónde se activa la aceleración en cada navegador soportado
function getSettingsHint(): string {
  const szAgent = navigator.userAgent;
  if (/Edg\//.test(szAgent)) {
    return 'En Edge: edge://settings/system → "Usar aceleración de gráficos cuando esté disponible" y reiniciá el navegador.';
  }
  if (/Firefox\//.test(szAgent)) {
    return 'En Firefox: Ajustes → General → Rendimiento → "Usar aceleración por hardware cuando esté disponible" y reiniciá el navegador.';
  }
  if (/Chrome\//.test(szAgent)) {
    return 'En Chrome: chrome://settings/system → "Usar la aceleración de gráficos cuando esté disponible" y reiniciá el navegador.';
  }
  return 'Activá la aceleración por hardware en la configuración del navegador y reinicialo.';
}

// Texto para el inicio, o null si todo está bien
export function getGpuWarning(status: GpuStatus): string | null {
  switch (status.kind) {
    case 'ok':
      return null;
    case 'software':
      return `Tu navegador está dibujando sin la placa de video: el juego va a andar muy lento.\n${getSettingsHint()}`;
    case 'no-webgl2':
      return `Tu navegador no tiene WebGL 2 disponible y el juego no puede arrancar.\n${getSettingsHint()}\nSi ya está activada, actualizá los drivers de video.`;
  }
}

// Emscripten crea el contexto con canvas.getContext('webgl2', atributos): se agrega powerPreference.
// Sin esto se usa "default" y una notebook con dos GPUs puede quedarse con la integrada.
export function preferHighPerformanceGpu(elCanvas: HTMLCanvasElement): void {
  const getContextOriginal = elCanvas.getContext.bind(elCanvas) as (szType: string, attrs?: unknown) => RenderingContext | null;
  (elCanvas as unknown as { getContext: typeof getContextOriginal }).getContext = (szType: string, attrs?: unknown) => {
    if ((szType === 'webgl2' || szType === 'webgl') && (attrs === undefined || typeof attrs === 'object')) {
      return getContextOriginal(szType, { ...(attrs as object | undefined), powerPreference: 'high-performance' });
    }
    return getContextOriginal(szType, attrs);
  };
}
