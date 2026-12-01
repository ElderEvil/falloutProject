import { apiRequest } from '@/core/utils/api'
import type { components, operations } from '@/core/types/api.generated'

type ChangePasswordBody =
  operations['change_password_api_v1_auth_change_password_put']['requestBody']['content']['application/json']
type MessageResponse = components['schemas']['MessageResponse']

/**
 * Change the signed-in account's password. Failures are silent on the toast path so the
 * card can render the server detail (e.g. "Incorrect password") inline.
 */
export async function changePassword(payload: ChangePasswordBody): Promise<MessageResponse> {
  const response = await apiRequest<MessageResponse>(
    'put',
    '/api/v1/auth/change-password',
    payload,
    { skipErrorNotification: true }
  )
  return response.data
}
