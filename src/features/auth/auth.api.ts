import { z } from 'zod'
import { get, post } from '@/lib/api-client'
import type { Rol, Sesion } from '@/lib/types/dominio'

/**
 * Login del administrador (RFA09) y limite de intentos (RNF07).
 *
 * El contador de intentos y el bloqueo de 5 minutos los mantiene el servidor,
 * no el formulario: por eso `intentosRestantes` y `bloqueadoHasta` llegan en la
 * respuesta de error y no se calculan aqui. Reproducir esa logica en el front
 * daria una falsa sensacion de seguridad y permitira saltarsela desde la
 * consola del navegador.
 */

export const credencialesSchema = z.object({
  codigo: z.string().trim().min(1, 'Ingresa tu código'),
  password: z.string().min(1, 'Ingresa tu contraseña'),
})

export type Credenciales = z.infer<typeof credencialesSchema>

/** Cuerpo del error de credenciales. RNF07 exige que no diga que campo fallo. */
export interface DetalleIntentos {
  intentosRestantes: number
  bloqueadoHasta?: string
}

export async function iniciarSesion(credenciales: Credenciales): Promise<Sesion> {
  const respuesta = await post<{
    token: string
    usuario: {
      id: number
      codigo: string
      nombre: string
      rol: string
    }
  }>('/auth/login', credenciales)

  // El backend devuelve { token, usuario: { id, codigo, nombre, rol } }.
  // Mapeamos al contrato Sesion que espera el panel (RFA09).
  return {
    token: respuesta.token,
    adminId: String(respuesta.usuario.id),
    nombre: respuesta.usuario.nombre,
    usuario: respuesta.usuario.codigo,
    correo: '', // el backend no devuelve correo en el login
    rol: respuesta.usuario.rol.toUpperCase() as Rol, // "administrador" -> "ADMINISTRADOR"
    expiraEn: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(), // 8 horas (RNF05)
  }
}

export function sesionActual(): Promise<Sesion> {
  return get<Sesion>('/auth/sesion')
}
