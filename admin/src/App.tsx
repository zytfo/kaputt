import { BrowserRouter, NavLink, Navigate, Outlet, Route, Routes, useNavigate } from 'react-router-dom'
import { clearToken, getToken } from './api/token'
import Department from './pages/Department'
import Login from './pages/Login'
import Operator from './pages/Operator'

function RequireToken({ children }: { children: React.ReactNode }) {
  return getToken() ? children : <Navigate to="/login" replace />
}

function Shell() {
  const navigate = useNavigate()

  function signOut() {
    clearToken()
    navigate('/login')
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">Kaputt</span>
          <span className="muted">Simulated department</span>
        </div>
        <nav className="tabs">
          <NavLink to="/department">Department</NavLink>
          <NavLink to="/operator">Operator</NavLink>
        </nav>
        <button type="button" className="ghost" onClick={signOut}>
          Sign out
        </button>
      </header>
      <Outlet />
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter basename="/admin">
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          element={
            <RequireToken>
              <Shell />
            </RequireToken>
          }
        >
          <Route path="/department" element={<Department />} />
          <Route path="/operator" element={<Operator />} />
          <Route path="*" element={<Navigate to="/department" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
