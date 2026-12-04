import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { Session } from '@supabase/supabase-js'
import { getSupabase, isSupabaseConfigured } from '@/lib/supabase/client'
import { clearImpersonationState, readImpersonationState, returnToOperator } from '@/lib/supabase/impersonation'
import { hasPermission } from '../company/permissions'
import { getMyProfile, type Profile } from '@/lib/supabase/profiles'
import { startWorkflow } from '@/lib/diagnostics/workflow-trace'
import { useEmployeeDepartureSession } from './employee-departure-session'

type AuthState = {
  /** 세션·프로필 확인이 끝났는지 */
  ready: boolean
  session: Session | null
  profile: Profile | null
  profileError: string | null
  sessionError: string | null
  retrySession: () => void
  email: string | null
  /** 프로필을 다시 읽어 게이트 화면을 갱신한다 */
  refreshProfile: () => Promise<Profile | null>
  signInWithGoogle: () => Promise<void>
  /** DEV LOGIN — 나중에 제거 */
  signInAsDev: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

function toSignInMessage(message: string) {
  if (/invalid login credentials/i.test(message)) {
    return '이메일 또는 비밀번호가 올바르지 않습니다.'
  }
  if (/email not confirmed/i.test(message)) {
    return '이메일 인증이 완료되지 않은 계정입니다.'
  }
  if (/rate limit|too many/i.test(message)) {
    return '시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.'
  }
  if (/provider is not enabled/i.test(message)) {
    return '구글 로그인이 아직 설정되지 않았습니다. Supabase Dashboard에서 Google 제공자를 켜 주세요.'
  }
  return message
}

const PROFILE_LOAD_ERROR = '계정 정보를 불러오지 못했습니다. 신규 신청 대신 다시 불러오기를 눌러 주세요.'
const SESSION_LOAD_ERROR = '로그인 상태를 확인하지 못했습니다. 연결 상태를 확인한 뒤 다시 조회해 주세요.'
// Allow the transport's 31s Auth deadline to finish and release the SDK lock.
const AUTH_READ_TIMEOUT_MS = 35_000

// A stalled network request must not leave the entry gate loading forever.
// The underlying read may finish later; request versions below discard it.
function boundedAuthRead<T>(request: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('계정 조회 응답 시간 초과')), AUTH_READ_TIMEOUT_MS)
    request.then(resolve, reject).finally(() => clearTimeout(timeout))
  })
}

async function loadProfileSafe(): Promise<{ profile: Profile | null; error: string | null }> {
  try {
    return {
      profile: await boundedAuthRead(getMyProfile({ includeDepartmentWorkParents: true, includeStoredEmployeePreview: true })),
      error: null,
    }
  } catch (error) {
    console.warn('[auth] 프로필·지정 권한 조회 실패', error)
    return { profile: null, error: PROFILE_LOAD_ERROR }
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [sessionError, setSessionError] = useState<string | null>(null)
  const [sessionAttempt, setSessionAttempt] = useState(0)
  const [ready, setReady] = useState(false)
  const currentAuth = useRef<{ session: Session | null; version: number }>({ session: null, version: 0 })
  const pendingProfile = useRef<{ userId: string; token: string; promise: ReturnType<typeof loadProfileSafe> } | null>(null)
  const revokedEmployee = useRef<string | null>(null)

  const signOutDepartedEmployee = useCallback((userId: string) => {
    if (currentAuth.current.session?.user.id !== userId) return
    revokedEmployee.current = userId
    currentAuth.current.session = null
    currentAuth.current.version++
    pendingProfile.current = null
    clearImpersonationState()
    setSession(null)
    setProfile(null)
    setProfileError(null)
    setSessionError(null)
    setReady(true)
    const trace = startWorkflow('app', 'employee_departure_sign_out')
    void trace.run('clear_local_session', async () => {
      const { error } = await getSupabase().auth.signOut({ scope: 'local' })
      if (error && ![401,403,404].includes(error.status ?? 0)) throw error
    }).then(() => trace.done(), error => trace.fail(error))
  }, [])
  useEmployeeDepartureSession(session?.user.id, signOutDepartedEmployee)

  // Only simultaneous reads share a result. There is no cached permission TTL:
  // later auth events and explicit refreshes still read the current permissions.
  const readProfile = useCallback((nextSession: Session, force = false) => {
    const pending = pendingProfile.current
    if (!force && pending?.userId === nextSession.user.id && pending.token === nextSession.access_token) return pending.promise
    const request = { userId: nextSession.user.id, token: nextSession.access_token, promise: loadProfileSafe() }
    pendingProfile.current = request
    void request.promise.then(() => { if (pendingProfile.current === request) pendingProfile.current = null })
    return request.promise
  }, [])

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setReady(true)
      return
    }

    const supabase = getSupabase()
    const authState = currentAuth.current
    let active = true
    let receivedSession = false

    const acceptSession = (nextSession: Session | null, initial = false) => {
      if (!active || (initial && receivedSession)) return
      if (nextSession && nextSession.user.id === revokedEmployee.current) return
      receivedSession = true
      setSessionError(null)
      const changedUser = currentAuth.current.session?.user.id !== nextSession?.user.id
      const version = ++currentAuth.current.version
      currentAuth.current.session = nextSession
      setSession(nextSession)
      if (changedUser) {
        pendingProfile.current = null
        setProfile(null)
        setProfileError(null)
        setReady(false)
      }
      if (!nextSession) {
        pendingProfile.current = null
        setProfile(null)
        setProfileError(null)
        setReady(true)
        return
      }
      // Exit the Supabase auth callback/lock before getMyProfile calls getUser.
      setTimeout(() => {
        if (!active || version !== currentAuth.current.version) return
        void readProfile(nextSession).then(next => {
          if (!active || version !== currentAuth.current.version) return
          const matches = !next.profile || next.profile.id === nextSession.user.id
          setProfile(matches ? next.profile : null)
          setProfileError(matches ? next.error : PROFILE_LOAD_ERROR)
          setReady(true)
        })
      }, 0)
    }

    void boundedAuthRead(supabase.auth.getSession()).then(({ data, error }) => {
      if (error) throw error
      acceptSession(data.session, true)
    }).catch(error => {
      if (!active || receivedSession) return
      console.warn('[auth] 초기 세션 조회 실패', error)
      setSessionError(SESSION_LOAD_ERROR)
      setReady(true)
    })

    const { data: subscription } = supabase.auth.onAuthStateChange(
      (event, nextSession) => {
        // The SDK also emits INITIAL_SESSION(null) when its read failed. Only
        // getSession's error-bearing result can confirm an empty initial session.
        if (event === 'INITIAL_SESSION' && !nextSession) return
        acceptSession(nextSession, event === 'INITIAL_SESSION')
      },
    )

    return () => {
      active = false
      authState.version += 1
      subscription.subscription.unsubscribe()
    }
  }, [readProfile, sessionAttempt])

  const retrySession = useCallback(() => {
    setSessionError(null)
    setReady(false)
    setSessionAttempt(attempt => attempt + 1)
  }, [])

  const refreshProfile = useCallback(async () => {
    const nextSession = currentAuth.current.session
    if (!nextSession) return null
    const version = ++currentAuth.current.version
    // A save may have just changed the profile. Never reuse an older in-flight read.
    const next = await readProfile(nextSession, true)
    if (version !== currentAuth.current.version) return null
    const matches = !next.profile || next.profile.id === nextSession.user.id
    setProfile(matches ? next.profile : null)
    setProfileError(matches ? next.error : PROFILE_LOAD_ERROR)
    setReady(true)
    return matches ? next.profile : null
  }, [readProfile])

  const signInWithGoogle = useCallback(async () => {
    const { error } = await getSupabase().auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
      },
    })
    if (error) throw new Error(toSignInMessage(error.message))
  }, [])

  /** DEV LOGIN — 나중에 LoginPage 버튼·환경변수·이 계정과 함께 제거 */
  const signInAsDev = useCallback(async () => {
    const email = import.meta.env.VITE_DEV_LOGIN_EMAIL
    const password = import.meta.env.VITE_DEV_LOGIN_PASSWORD
    if (!email || !password) {
      throw new Error(
        '개발 로그인 환경변수가 없습니다. VITE_DEV_LOGIN_EMAIL / VITE_DEV_LOGIN_PASSWORD를 확인하세요.',
      )
    }
    const { error } = await getSupabase().auth.signInWithPassword({
      email: email.trim(),
      password,
    })
    if (error) throw new Error(toSignInMessage(error.message))
  }, [])

  const signOut = useCallback(async () => {
    // 직원 세션에서 로그아웃하면 그 세션을 폐기하고 운영자 보관값까지 정리한 뒤 완전히 나간다.
    if (readImpersonationState()) await returnToOperator({ navigate: false })
    clearImpersonationState()
    const { error } = await getSupabase().auth.signOut({ scope: 'local' })
    if (error && !/session missing|auth session missing/i.test(error.message)) throw new Error(error.message)
    setProfile(null)
  }, [])

  const value = useMemo<AuthState>(
    () => ({
      ready,
      session,
      profile,
      profileError,
      sessionError,
      retrySession,
      email: session?.user.email ?? profile?.email ?? null,
      refreshProfile,
      signInWithGoogle,
      signInAsDev,
      signOut,
    }),
    [
      ready,
      session,
      profile,
      profileError,
      sessionError,
      retrySession,
      refreshProfile,
      signInWithGoogle,
      signInAsDev,
      signOut,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const value = useContext(AuthContext)
  if (!value) {
    throw new Error('useAuth must be used inside AuthProvider')
  }
  return value
}

/** 회사 화면 안에서만 표시 프로필을 바꾼다. AuthGate와 실제 세션은 부모 값을 쓴다. */
export function AuthDisplayProvider({ profile, children }: { profile: Profile | null; children: ReactNode }) {
  const auth = useAuth()
  const value = useMemo(() => ({ ...auth, profile }), [auth, profile])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

/** 승인된 E&J 직원은 모든 브랜드 데이터를 회사 셸에서 볼 수 있다. */
export function canAccessBrand(
  profile: Profile | null,
  _brandId?: string,
): boolean {
  return Boolean(profile && profile.status === 'active')
}

export function isBrandLead(
  profile: Profile | null,
  brandId: string,
): boolean {
  return hasPermission(profile, 'brand.edit', 'brand', brandId)
}
