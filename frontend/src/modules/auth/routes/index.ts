import type { RouteRecordRaw } from 'vue-router'

const LoginPage = () => import('../components/LoginFormTerminal.vue')
const RegisterPage = () => import('../components/RegisterForm.vue')
const ForgotPasswordView = () => import('../views/ForgotPasswordView.vue')
const ResetPasswordView = () => import('../views/ResetPasswordView.vue')
const VerifyEmailView = () => import('../views/VerifyEmailView.vue')
const OAuthCallbackView = () => import('../views/OAuthCallbackView.vue')

export const authRoutes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: LoginPage,
    meta: { public: true, hideFromNav: true, authRoute: true },
  },
  {
    path: '/register',
    name: 'register',
    component: RegisterPage,
    meta: { public: true, hideFromNav: true, authRoute: true },
  },
  {
    path: '/forgot-password',
    name: 'forgot-password',
    component: ForgotPasswordView,
    meta: { public: true, hideFromNav: true, authRoute: true },
  },
  {
    path: '/reset-password',
    name: 'reset-password',
    component: ResetPasswordView,
    meta: { public: true, hideFromNav: true, authRoute: true },
  },
  {
    path: '/auth/callback',
    name: 'oauth-callback',
    component: OAuthCallbackView,
    meta: { public: true, hideFromNav: true, authRoute: true },
  },
  {
    path: '/verify-email',
    name: 'verify-email',
    component: VerifyEmailView,
    meta: { public: true, hideFromNav: true, authRoute: true },
  },
]

export default authRoutes
