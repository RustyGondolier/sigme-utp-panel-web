import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ReservasPage } from './ReservasPage'
import * as reservasApi from './reservas.api'
import { AvisosProvider } from '@/components/ui/Avisos'
import userEvent from '@testing-library/user-event'

type OnWsCallback = (payload: unknown) => void

const { conectarWSMock } = vi.hoisted(() => ({
  conectarWSMock: vi.fn(() => null),
}))

const onWSCallbacks = new Map<string, Set<OnWsCallback>>()

vi.mock('@/lib/socket', () => ({
  conectarWS: conectarWSMock,
  onWS: (tipo: string, cb: OnWsCallback) => {
    if (!onWSCallbacks.has(tipo)) onWSCallbacks.set(tipo, new Set())
    onWSCallbacks.get(tipo)!.add(cb)
    return () => {
      onWSCallbacks.get(tipo)?.delete(cb)
    }
  },
  estaConectadoWS: vi.fn(() => false),
}))

vi.mock('./reservas.api')

vi.mock('@/features/auth/session.store', () => ({
  useSesionActual: vi.fn(() => ({ sesion: { token: 'test-token' } as any, autenticado: true })),
}))

describe('ReservasPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    onWSCallbacks.clear()
  })

  it('muestra un estado vacio cuando no hay reservas activas', async () => {
    vi.mocked(reservasApi.listarReservas).mockResolvedValue({
      items: [],
    })

    render(
      <AvisosProvider>
        <ReservasPage />
      </AvisosProvider>,
    )

    expect(await screen.findByText('No hay reservas activas.')).toBeInTheDocument()
  })

  it('muestra el detalle y permite iniciar la cancelacion al seleccionar una reserva', async () => {
    const usuario = userEvent.setup()

    vi.mocked(reservasApi.listarReservas).mockResolvedValue({
      items: [
        {
          id: 'res-01',
          usuarioId: 'usr-01',
          codigoUsuario: '20240001',
          nombreUsuario: 'Usuario prueba',
          cocheraId: 'coch-01',
          plazaId: 'pla-03',
          codigoPlaza: 'A-03',
          estado: 'ACTIVA',
          solicitadaEn: new Date(Date.now() - 5 * 60_000).toISOString(),
          venceEn: new Date(Date.now() + 25 * 60_000).toISOString(),
        },
      ],
    })

    render(
      <AvisosProvider>
        <ReservasPage />
      </AvisosProvider>,
    )

    const fila = await screen.findByText('Usuario prueba')
    await usuario.click(fila)

    expect(screen.getByText('Detalle de la reserva')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancelar reserva' })).toBeInTheDocument()
  })

  it('cancela una reserva cuando se confirma con un motivo valido', async () => {
    const usuario = userEvent.setup()

    vi.mocked(reservasApi.listarReservas).mockResolvedValue({
      items: [
        {
          id: 'res-01',
          usuarioId: 'usr-01',
          codigoUsuario: '20240001',
          nombreUsuario: 'Usuario prueba',
          cocheraId: 'coch-01',
          plazaId: 'pla-03',
          codigoPlaza: 'A-03',
          estado: 'ACTIVA',
          solicitadaEn: new Date(Date.now() - 5 * 60_000).toISOString(),
          venceEn: new Date(Date.now() + 25 * 60_000).toISOString(),
        },
      ],
    })

    vi.mocked(reservasApi.cancelarReserva).mockResolvedValue({
      id: 'res-01',
      usuarioId: 'usr-01',
      codigoUsuario: '20240001',
      nombreUsuario: 'Usuario prueba',
      cocheraId: 'coch-01',
      plazaId: 'pla-03',
      codigoPlaza: 'A-03',
      estado: 'CANCELADA_POR_ADMIN',
      solicitadaEn: new Date(Date.now() - 5 * 60_000).toISOString(),
      venceEn: new Date(Date.now() + 25 * 60_000).toISOString(),
    })

    render(
      <AvisosProvider>
        <ReservasPage />
      </AvisosProvider>,
    )

    await usuario.click(await screen.findByText('Usuario prueba'))
    await usuario.click(screen.getByRole('button', { name: 'Cancelar reserva' }))

    await usuario.type(screen.getByLabelText(/motivo/i), 'Reserva duplicada detectada')

    const botonesCancelar = screen.getAllByRole('button', {
      name: 'Cancelar reserva',
    })

    await usuario.click(botonesCancelar[botonesCancelar.length - 1])

    expect(reservasApi.cancelarReserva).toHaveBeenCalledWith(
      'res-01',
      'Reserva duplicada detectada',
    )
  })

  it('recarga reservas cuando el WebSocket se conecta', async () => {
    vi.mocked(reservasApi.listarReservas).mockResolvedValue({
      items: [],
    })

    render(
      <AvisosProvider>
        <ReservasPage />
      </AvisosProvider>,
    )

    await screen.findByText('No hay reservas activas.')

    // Verificar que se registro un listener para 'ws.open'
    const openCallbacks = onWSCallbacks.get('ws.open')
    expect(openCallbacks).toBeDefined()
    expect(openCallbacks!.size).toBe(1)

    const sincronizar = Array.from(openCallbacks!)[0]

    vi.mocked(reservasApi.listarReservas).mockClear()

    await act(async () => {
      await sincronizar(undefined)
    })

    expect(reservasApi.listarReservas).toHaveBeenCalledTimes(1)
  })
})
