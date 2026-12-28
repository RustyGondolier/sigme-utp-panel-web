import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { conectarWS, onWS, estaConectadoWS } from '@/lib/socket'
import { useSesionActual } from '@/features/auth/session.store'
import { MOCK_PLAZAS } from '@/features/monitor/mocks/plazas.mock'
import { MOCK_SENSORES } from '@/features/sensores/mocks/sensores.mock'
import type {
  EventoPlazaCambiada,
  Plaza,
  VehiculoEstacionado,
} from '@/features/monitor/types/plaza.types'
import type { EstadoConexion, EstadoSensor, Sensor } from '@/features/sensores/types/sensor.types'
import {
  calcularKPIs,
  calcularOcupacionSotanos,
  calcularResumenSensores,
} from '../dashboard.calculos'
import { MOCK_ALERTAS_DASHBOARD } from '../data/dashboard.mocks'
import type { AlertaDashboard, EventoSimuladoDashboard } from '../types/dashboard.types'
const MAX_ALERTAS = 50

/** Misma regla que `actualizarPlaza` de usePlazas: ignora OCUPADA/RESERVADA sin ocupante. */
function aplicarEventoPlaza(plaza: Plaza, { estado, ocupante }: EventoPlazaCambiada): Plaza {
  const siguiente: Plaza = { ...plaza, estado, ...(ocupante ? { ocupante } : {}) }
  if (estado === 'LIBRE' || estado === 'FUERA_DE_SERVICIO') {
    delete siguiente.ocupante
  } else if (siguiente.ocupante === undefined) {
    return plaza
  }
  return siguiente
}

/** Un id por sensor y tipo: si se repite, reemplaza a la alerta anterior. */
function crearAlertaSensor(
  estado: 'SIN_SEÑAL' | 'INACTIVO',
  sensorId: string,
  codigo: string,
  plazaId?: string,
): AlertaDashboard {
  const detalle = plazaId ? `${codigo} (plaza ${plazaId})` : codigo
  const sinSenal = estado === 'SIN_SEÑAL'
  return {
    id: `sensor-${estado}-${sensorId}`,
    modulo: 'SENSORES',
    titulo: sinSenal ? 'Sensor sin señal' : 'Sensor inactivo',
    mensaje: sinSenal ? `${detalle} dejó de reportar.` : `${detalle} pasó a estado inactivo.`,
    nivel: sinSenal ? 'CRITICO' : 'ADVERTENCIA',
    timestamp: new Date().toISOString(),
  }
}

/**
 * Metricas globales del dashboard (RFA11).
 *
 * Plazas y sensores parten de los mocks de RFA03 y RFA04 y los KPIs se derivan
 * de ellos. Etapa 3: el WebSocket actualiza ambos listados en vivo (los KPIs se
 * recalculan solos) y genera alertas cuando un sensor queda sin señal o inactivo.
 * Punto de extension pendiente: reemplazar los estados iniciales por useQuery.
 */
export function useDashboard() {
  const [plazas, setPlazas] = useState<Plaza[]>(MOCK_PLAZAS)
  const [sensores, setSensores] = useState<Sensor[]>(MOCK_SENSORES)
  const [alertas, setAlertas] = useState<AlertaDashboard[]>(MOCK_ALERTAS_DASHBOARD)
  // Sin carga real todavía; pasará a ser `consulta.isLoading` al conectar la API.
  const [isLoading] = useState(false)
  const [estadoSocket, setEstadoSocket] = useState<EstadoConexion>('DESCONECTADO')

  const { sesion } = useSesionActual()
  const token = sesion?.token ?? null

  const kpis = useMemo(() => calcularKPIs(plazas), [plazas])
  const resumenSensores = useMemo(() => calcularResumenSensores(sensores), [sensores])
  const ocupacionSotanos = useMemo(() => calcularOcupacionSotanos(plazas), [plazas])

  const descartarAlerta = useCallback((id: string) => {
    setAlertas((actuales) => actuales.filter((a) => a.id !== id))
  }, [])

  const agregarAlerta = useCallback((alerta: AlertaDashboard) => {
    // Va al tope del feed; si ya había una con el mismo id, se reemplaza.
    setAlertas((actuales) =>
      [alerta, ...actuales.filter((a) => a.id !== alerta.id)].slice(0, MAX_ALERTAS),
    )
  }, [])

  // Copia de sensores para que los listeners lean el estado previo sin re-suscribirse.
  const sensoresRef = useRef(sensores)
  useEffect(() => {
    sensoresRef.current = sensores
  }, [sensores])

  useEffect(() => {
    if (!token) return
    if (!estaConectadoWS()) {
      conectarWS(token)
    }

    function alCambiarPlaza(payload: unknown) {
      const datos = payload as
        | {
            plaza_id?: number
            estado?: string
            ocupante?: VehiculoEstacionado
          }
        | undefined
      if (!datos?.plaza_id || !datos?.estado) return

      const id = String(datos.plaza_id)
      setPlazas((actuales) =>
        actuales.map((p) =>
          p.id === id
            ? aplicarEventoPlaza(p, {
                id,
                estado: datos.estado as EventoPlazaCambiada['estado'],
                ocupante: datos.ocupante,
              })
            : p,
        ),
      )
    }

    function alActualizarSensor(payload: unknown) {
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

      const nuevo = datos?.estado
      if (
        nuevo !== undefined &&
        nuevo !== previo.estado &&
        (nuevo === 'SIN_SEÑAL' || nuevo === 'INACTIVO')
      ) {
        agregarAlerta(crearAlertaSensor(nuevo, id, previo.codigo, previo.plazaId))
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

      const sensor = sensoresRef.current.find((s) => s.id === id)
      const codigo = sensor?.codigo ?? datos?.codigo
      if (codigo === undefined) return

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
      agregarAlerta(crearAlertaSensor('SIN_SEÑAL', id, codigo, sensor?.plazaId ?? datos?.plazaId))
    }

    const alConectar = () => setEstadoSocket('CONECTADO')
    const alDesconectar = () => setEstadoSocket('DESCONECTADO')

    const unsubPlaza = onWS('plaza.actualizada', alCambiarPlaza)
    const unsubSensor = onWS('sensor:actualizado', alActualizarSensor)
    const unsubAlerta = onWS('sensor:alerta_sin_senal', alAlertaSinSenal)
    const unsubOpen = onWS('ws.open', alConectar)
    const unsubClose = onWS('ws.close', alDesconectar)

    return () => {
      unsubPlaza()
      unsubSensor()
      unsubAlerta()
      unsubOpen()
      unsubClose()
    }
  }, [agregarAlerta, token])

  /**
   * Solo desarrollo: entrega un evento a los listeners ya registrados en el
   * socket, como si lo hubiera emitido el servidor. En produccion no hace nada.
   */
  const simularEvento = useCallback((evento: EventoSimuladoDashboard) => {
    if (!import.meta.env.DEV) return
    if (!estaConectadoWS()) return
    switch (evento.tipo) {
      case 'plaza:estado_cambiado':
        // En produccion no hace nada
        break
      case 'sensor:actualizado':
        // En produccion no hace nada
        break
      case 'sensor:alerta_sin_senal':
        // En produccion no hace nada
        break
    }
  }, [])

  return {
    isLoading,
    estadoSocket,
    plazas,
    sensores,
    simularEvento,
    kpis,
    resumenSensores,
    ocupacionSotanos,
    alertas,
    descartarAlerta,
  }
}
