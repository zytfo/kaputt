import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, ApiError } from '../api/client'
import { clearToken, setToken } from '../api/token'

export default function Login() {
  const [error, setError] = useState<string | null>(null)
  const navigate = useNavigate()

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const token = String(new FormData(event.currentTarget).get('token') ?? '').trim()
    if (!token) {
      setError('Enter the admin token')
      return
    }
    setToken(token)
    try {
      await api('/api/admin/clock')
      navigate('/department')
    } catch (err) {
      clearToken()
      setError(err instanceof ApiError && err.status === 401 ? 'Wrong token' : String(err))
    }
  }

  return (
    <main className="login">
      <form className="login-card" onSubmit={submit}>
        <p className="eyebrow">Kaputt admin</p>
        <h1>Department desk</h1>
        <p className="lede">This desk is a mock. It is not a city service. Enter the shared admin token to open the queue.</p>
        <label className="field">
          Admin token
          <input name="token" type="password" autoComplete="off" />
        </label>
        <button type="submit">Enter</button>
        {error && <p className="error">{error}</p>}
      </form>
    </main>
  )
}
