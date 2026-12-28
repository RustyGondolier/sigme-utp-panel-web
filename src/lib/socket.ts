const URL_WS = import.meta.env.VITE_SOCKET_URL

let ws: WebSocket | null = null
let tokenActual: string | null = null

// tipo de mensaje -> conjunto de callbacks
const listeners = new Map<string, Set<(payload: unknown) => void>>()

/**
 * Conecta (o reusa) el WebSocket nativo y envia el token de autenticacion.
 * El backend espera: { tipo: "auth", token: "..." }
 */
export function conectarWS(token: string): WebSocket | null {
  tokenActual = token

  if (!URL_WS) return null

  if (ws?.readyState === WebSocket.OPEN) return ws
  if (ws?.readyState === WebSocket.CONNECTING) return ws

  ws = new WebSocket(URL_WS)

  ws.addEventListener('open', () => {
    ws?.send(JSON.stringify({ tipo: 'auth', token: tokenActual }))
    const setOpen = listeners.get('ws.open')
    if (setOpen) setOpen.forEach((cb) => cb(undefined))
  })

  ws.addEventListener('message', (evento) => {
    try {
      const mensaje = JSON.parse(String(evento.data)) as {
        tipo?: string
        datos?: unknown
      }

      if (!mensaje?.tipo) return

      const set = listeners.get(mensaje.tipo)
      if (set) {
        set.forEach((cb) => cb(mensaje.datos ?? mensaje))
      }
    } catch {
      // Ignorar mensajes que no sean JSON valido
    }
  })

  ws.addEventListener('close', () => {
    ws = null
    const setClose = listeners.get('ws.close')
    if (setClose) setClose.forEach((cb) => cb(undefined))
  })

  ws.addEventListener('error', () => {
    // El evento close se encarga de limpiar
  })

  return ws
}

export function desconectarWS(): void {
  if (ws) {
    ws.close()
    ws = null
  }
  tokenActual = null
  listeners.clear()
}

export function onWS(tipo: string, cb: (payload: unknown) => void): () => void {
  if (!listeners.has(tipo)) listeners.set(tipo, new Set())
  listeners.get(tipo)!.add(cb)
  return () => {
    listeners.get(tipo)?.delete(cb)
  }
}

export function estaConectadoWS(): boolean {
  return ws ? ws.readyState === WebSocket.OPEN : false
}
