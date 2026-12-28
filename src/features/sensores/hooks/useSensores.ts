import { useCallback, useEffect, useRef, useState } from 'react'
import { conectarWS, onWS, estaConectadoWS } from '@/lib/socket'
import { useSesionActual } from '@/features/auth/session.store'
import { MOCK_SENSORES } from '../mocks/sensores.mock'
import type {
  ActualizarSensorDTO,
  AlertaSensor,
  AlertaSinSenalPayload,
  CrearSensorDTO,
  EstadoConexion,
  EstadoSensor,
  EventoSimulado,
  Sensor,
} from '../types/sensor.types'

/**
 * Estado local de sensores (RFA04, etapa 1).
 *
 * Todo opera en memoria sobre MOCK_SENSORES. Puntos de extensión:
 * - API: reemplazar el estado inicial por useQuery y las mutaciones por useMutation.
 * - WebSocket: actualizar `setSensores` desde un listener de WebSocket nativo.
 */
export function useSensores() {
  const [sensores, setSensores] = useState<Sensor[]>(MOCK_SENSORES)
  // Sin carga real todavía; pasará a ser `consulta.isLoading` al conectar la API.
  const [isLoading] = useState(false)
  const [alertas, setAlertas] = useState<AlertaSensor[]>([])
  const [estadoConexion, setEstadoConexion] = useState<EstadoConexion>('DESCONECTADO')

  const { sesion } = useSesionActual()
  const token = sesion?.token ?? null

  // Copia del listado para que los listeners lean el estado previo sin re-suscribirse.
  const sensoresRef = useRef(sensores)
  useEffect(() => {
    sensoresRef.current = sensores
  }, [sensores])

  const registrarAlerta = useCallback((id: string, respaldo?: AlertaSinSenalPayload) => {
    const sensor = sensoresRef.current.find((s) => s.id === id)
    const codigo = sensor?.codigo ?? respaldo?.codigo
    if (!codigo) return
    const plazaId = sensor?.plazaId ?? respaldo?.plazaId ?? '—'
    // Una alerta por sensor: si ya existía, se reemplaza y sube al tope.
    setAlertas((actuales) => [
      { sensorId: id, codigo, plazaId },
      ...actuales.filter((a) => a.sensorId !== id),
    ])
  }, [])

  const descartarAlerta = useCallback((sensorId: string) => {
    setAlertas((actuales) => actuales.filter((a) => a.sensorId !== sensorId))
  }, [])

  useEffect(() => {
    if (!token) return
    if (!estaConectadoWS()) {
      conectarWS(token)
    }

    function alActualizar(payload: unknown) {
      const datos = payload as
        | {
            id?: string
            estado?: EstadoSensor
            ultimaEmision?: string
            bateria?: number
          }
        | undefined
      const id = datos?.id
      if (!id) return

      const previo = sensoresRef.current.find((s) => s.id === id)
      if (previo === undefined) return

      setSensores((actuales) => actuales.map((s) => (s.id === id ? { ...s, ...datos } : s)))
      if (datos?.estado === 'SIN_SEÑAL' && previo.estado !== 'SIN_SEÑAL') {
        registrarAlerta(id)
      }
    }

    function alAlertaSinSenal(payload: unknown) {
      const datos = payload as
        | {
            id?: string
            ultimaEmision?: string
            codigo?: string
            plazaId?: string
          }
        | undefined
      const id = datos?.id
      if (!id) return

      setSensores((actuales) =>
        actuales.map((s) =>
          s.id === id
            ? {
                ...s,
                estado: 'SIN_SEÑAL',
                ultimaEmision: datos?.ultimaEmision ?? s.ultimaEmision,
              }
            : s,
        ),
      )
      registrarAlerta(id, datos as AlertaSinSenalPayload)
    }

    const alConectar = () => setEstadoConexion('CONECTADO')
    const alDesconectar = () => setEstadoConexion('DESCONECTADO')

    const unsubSensor = onWS('sensor:actualizado', alActualizar)
    const unsubAlerta = onWS('sensor:alerta_sin_senal', alAlertaSinSenal)
    const unsubOpen = onWS('ws.open', alConectar)
    const unsubClose = onWS('ws.close', alDesconectar)

    return () => {
      unsubSensor()
      unsubAlerta()
      unsubOpen()
      unsubClose()
    }
  }, [registrarAlerta, token])

  /**
   * Solo desarrollo: entrega un evento a los listeners ya registrados en el
   * socket, como si lo hubiera emitido el servidor. En produccion no hace nada.
   */
  const simularEvento = useCallback((evento: EventoSimulado) => {
    if (!import.meta.env.DEV) return
    if (!estaConectadoWS()) return
    if (evento.tipo === 'sensor:actualizado') {
      // En produccion no hace nada
    } else {
      // En produccion no hace nada
    }
  }, [])

  const agregarSensor = useCallback((datos: CrearSensorDTO): Sensor => {
    const nuevo: Sensor = {
      ...datos,
      id: crypto.randomUUID(),
      estado: 'INACTIVO',
      ultimaEmision: null,
    }
    setSensores((actuales) => [nuevo, ...actuales])
    return nuevo
  }, [])

  const actualizarEstadoSensor = useCallback((id: string, estado: EstadoSensor) => {
    setSensores((actuales) => actuales.map((s) => (s.id === id ? { ...s, estado } : s)))
  }, [])

  const actualizarSensor = useCallback((id: string, datos: ActualizarSensorDTO) => {
    setSensores((actuales) => actuales.map((s) => (s.id === id ? { ...s, ...datos } : s)))
  }, [])

  const eliminarSensor = useCallback((id: string) => {
    setSensores((actuales) => actuales.filter((s) => s.id !== id))
  }, [])

  return {
    sensores,
    isLoading,
    alertas,
    descartarAlerta,
    estadoConexion,
    isConnected: estadoConexion === 'CONECTADO',
    simularEvento,
    agregarSensor,
    actualizarSensor,
    actualizarEstadoSensor,
    eliminarSensor,
  }
}
