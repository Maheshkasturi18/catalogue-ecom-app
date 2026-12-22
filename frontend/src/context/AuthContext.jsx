import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { api } from '../api'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  // Restore the session on first load. Only a 401 means "not logged in"; a network or gateway error
  // (for example the API restarting) gets one retry, so a blip does not look like a logout.
  useEffect(() => {
    let stale = false
    const check = (retry) =>
      api
        .get('/auth/me')
        .then((d) => !stale && setUser(d.user))
        .catch((err) => {
          if (stale) return
          if (err.status === 401 || !retry) return setUser(null)
          return new Promise((r) => setTimeout(r, 1000)).then(() => check(false))
        })
        .finally(() => !stale && setLoading(false))
    check(true)
    return () => {
      stale = true
    }
  }, [])

  const login = useCallback(async (email, password) => {
    const d = await api.post('/auth/login', { email, password })
    setUser(d.user)
    return d.user
  }, [])

  const signup = useCallback(async (name, email, password) => {
    const d = await api.post('/auth/signup', { name, email, password })
    setUser(d.user)
    return d.user
  }, [])

  const logout = useCallback(async () => {
    await api.post('/auth/logout')
    setUser(null)
  }, [])

  const value = useMemo(() => ({ user, loading, login, signup, logout }), [user, loading, login, signup, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext)
