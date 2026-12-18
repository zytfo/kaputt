import { BrowserRouter, Route, Routes, Navigate } from 'react-router-dom'
import { demoMode } from './api/field'
import WorkerJobs from './pages/WorkerJobs'
import Worker from './pages/Worker'
import Report from './pages/Report'
import MyReports from './pages/MyReports'
import ConfirmFix from './pages/ConfirmFix'
export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/worker" element={<WorkerJobs />} />
        <Route path="/worker/reports" element={demoMode ? <WorkerJobs /> : <Worker />} />
        <Route path="/" element={<Report />} />
        <Route path="/reports" element={<MyReports />} />
        <Route path="/reports/:id" element={<MyReports />} />
        <Route path="/reports/:id/confirm" element={<ConfirmFix />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
