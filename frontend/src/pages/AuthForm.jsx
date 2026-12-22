import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

const input =
  'w-full rounded-md border border-gray-300 px-3 py-2 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200'

/** Shared form for the login and signup pages. */
export default function AuthForm({ mode }) {
  const isSignup = mode === 'signup'
  const { login, signup } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  async function onSubmit(e) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      if (isSignup) await signup(form.name, form.email, form.password)
      else await login(form.email, form.password)
      navigate('/')
    } catch (err) {
      setError(err.details?.map((d) => d.message).join('. ') || err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-sm px-4 py-10">
      <h1 className="mb-6 text-2xl font-bold">{isSignup ? 'Create your account' : 'Log in'}</h1>
      <form onSubmit={onSubmit} className="space-y-4">
        {isSignup && (
          <label className="block text-sm font-medium">
            Name
            <input className={`${input} mt-1`} value={form.name} onChange={set('name')} required autoComplete="name" />
          </label>
        )}
        <label className="block text-sm font-medium">
          Email
          <input className={`${input} mt-1`} type="email" value={form.email} onChange={set('email')} required autoComplete="email" />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input
            className={`${input} mt-1`}
            type="password"
            value={form.password}
            onChange={set('password')}
            required
            minLength={isSignup ? 8 : undefined}
            autoComplete={isSignup ? 'new-password' : 'current-password'}
          />
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-md bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          {busy ? 'Please wait…' : isSignup ? 'Sign up' : 'Log in'}
        </button>
      </form>
      <p className="mt-4 text-sm text-gray-600">
        {isSignup ? 'Already have an account? ' : 'New here? '}
        <Link className="font-medium text-indigo-600 hover:underline" to={isSignup ? '/login' : '/signup'}>
          {isSignup ? 'Log in' : 'Create an account'}
        </Link>
      </p>
    </div>
  )
}
