import type { components } from '@/core/types/api.generated'

// Re-export generated API types
export type Token = components['schemas']['Token']
export type UserWithTokens = components['schemas']['UserWithTokens']

/** Credentials posted by the login form. */
export interface LoginFormData {
  username: string
  password: string
}

/** Registration payload; the backend enforces the password policy. */
export interface RegisterFormData {
  username: string
  email: string
  password: string
}

export class AuthError extends Error {
  constructor(
    message: string,
    public code?: number
  ) {
    super(message)
    this.name = 'AuthError'
  }
}
