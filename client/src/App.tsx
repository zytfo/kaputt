import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import ConfirmFix from './pages/ConfirmFix'
import MyReports from './pages/MyReports'
import Report from './pages/Report'

export default function App() {
  return (
    <BrowserRouter>
      <nav>
        <Link to="/">Report</Link> · <Link to="/reports">My reports</Link>
      </nav>
      <Routes>
        <Route path="/" element={<Report />} />
        <Route path="/reports" element={<MyReports />} />
        <Route path="/reports/:id/confirm" element={<ConfirmFix />} />
      </Routes>
    </BrowserRouter>
  )
}
