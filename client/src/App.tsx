import { BrowserRouter, Route, Routes, Navigate } from 'react-router-dom'
import Report from './pages/Report'
import MyReports from './pages/MyReports'
import ConfirmFix from './pages/ConfirmFix'
export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Report />} />
        <Route path="/reports" element={<MyReports />} />
        <Route path="/reports/:id" element={<MyReports />} />
        <Route path="/reports/:id/confirm" element={<ConfirmFix />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
