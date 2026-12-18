import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, ApiError } from '../api/client'
import { clearToken, setToken } from '../api/token'

// Asks for the shared admin token (ADMIN_TOKEN on the backend) and checks it.
export default function Login() {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const navigate = useNavigate()

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setToken(value.trim())
    try {
      await api('/api/admin/clock')
      navigate('/department')
    } catch (err) {
      clearToken()
      setError(err instanceof ApiError && err.status === 401 ? 'Wrong token' : String(err))
    }
  }

  return (
    <main>
      <h1>Kaputt admin</h1>
      <form onSubmit={submit}>
        <input type="password" placeholder="Admin token" value={value} onChange={(e) => setValue(e.target.value)} />
        <button type="submit">Enter</button>
      </form>
      {error && <p>{error}</p>}
    </main>
  )
}
