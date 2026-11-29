import { refreshSession } from '@/core/utils/authSession'
import { apiRequest } from '@/core/utils/api'
import type { AxiosResponse } from 'axios'
import type { components } from '@/core/types/api.generated'
import { AuthError, type Token, type UserWithTokens } from '../types/auth'
import type { User } from '../types/user'
import type { LoginFormData, RegisterFormData } from '../schemas/auth'

type MessageResponse = components['schemas']['MessageResponse']

export interface AccountUpdate {
  username?: string
  email?: string
}

export const authService = {
  async login(form: LoginFormData): Promise<AxiosResponse<Token>> {
    try {
      const formAsRecord: Record<string, string> = {
        username: form.username,
        password: form.password,
      }
      return await apiRequest<Token>(
        'post',
        '/api/v1/auth/login',
        new URLSearchParams(formAsRecord),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
        }
      )
    } catch {
      throw new AuthError('Login failed')
    }
  },
  async register(form: RegisterFormData): Promise<AxiosResponse<UserWithTokens>> {
    // Registration conflicts (taken email or username) are field-specific; keep
    // the server detail so the form can say which field collided instead of a
    // generic "registration failed".
    return apiRequest<UserWithTokens>('post', '/api/v1/users/open', form)
  },
  refreshToken(): Promise<AxiosResponse<Token>> {
    return refreshSession()
  },
  async logout(): Promise<AxiosResponse<void>> {
    try {
      return await apiRequest<void>('post', '/api/v1/auth/logout', {})
    } catch {
      throw new AuthError('Logout failed')
    }
  },
  async getCurrentUser(): Promise<AxiosResponse<User>> {
    return apiRequest<User>('get', '/api/v1/users/me')
  },
  async updateAccount(payload: AccountUpdate): Promise<AxiosResponse<User>> {
    return await apiRequest<User>('put', '/api/v1/users/me', payload, {
      skipErrorNotification: true,
    })
  },
  async requestPasswordReset(email: string): Promise<AxiosResponse<MessageResponse>> {
    return apiRequest<MessageResponse>(
      'post',
      '/api/v1/auth/forgot-password',
      { email },
      { skipErrorNotification: true }
    )
  },
  async verifyEmail(token: string): Promise<AxiosResponse<MessageResponse>> {
    return await apiRequest<MessageResponse>('post', '/api/v1/auth/verify-email', { token })
  },
  async resendVerificationEmail(): Promise<AxiosResponse<MessageResponse>> {
    return await apiRequest<MessageResponse>('post', '/api/v1/auth/resend-verification')
  },
}
