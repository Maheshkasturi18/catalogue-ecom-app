import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

/** UI convenience only. The server enforces roles on every admin endpoint. */
export default function RequireRole({ role, children }) {
  const { user, loading } = useAuth()
  if (loading) return <p className="p-6 text-gray-500">Loading…</p>
  if (!user) return <Navigate to="/login" replace />
  if (user.role !== role)
    return (
      <p className="mx-auto max-w-5xl p-6 text-gray-700">
        You do not have access to this page. <Link to="/" className="text-indigo-600 hover:underline">Back home</Link>
      </p>
    )
  return children
}
