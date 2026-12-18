import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom'
import { getToken } from './api/token'
import Department from './pages/Department'
import Login from './pages/Login'
import Operator from './pages/Operator'

function RequireToken({ children }: { children: React.ReactNode }) {
  return getToken() ? children : <Navigate to="/login" replace />
}

export default function App() {
  return (
    <BrowserRouter basename="/admin">
      <nav>
        <Link to="/department">Department</Link> · <Link to="/operator">Operator</Link>
      </nav>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/department" element={<RequireToken><Department /></RequireToken>} />
        <Route path="/operator" element={<RequireToken><Operator /></RequireToken>} />
        <Route path="*" element={<Navigate to="/department" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
