import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

export default function Header() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  async function onLogout() {
    await logout()
    navigate('/')
  }

  return (
    <header className="border-b border-gray-200 bg-white">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-3">
        <Link to="/" className="text-lg font-bold text-indigo-600">
          Catalogue Market
        </Link>
        <nav className="flex items-center gap-4 text-sm">
          {user ? (
            <>
              {user.role === 'admin' && (
                <Link to="/admin" className="font-medium text-indigo-600 hover:underline">
                  Manage listings
                </Link>
              )}
              <span className="text-gray-600">
                {user.name} <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs">{user.role}</span>
              </span>
              <button onClick={onLogout} className="font-medium text-indigo-600 hover:underline">
                Log out
              </button>
            </>
          ) : (
            <>
              <Link to="/login" className="font-medium text-indigo-600 hover:underline">
                Log in
              </Link>
              <Link to="/signup" className="rounded-md bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-700">
                Sign up
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  )
}
