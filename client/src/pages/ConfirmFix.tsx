import { useParams } from 'react-router-dom'

// Screen 3 (SPEC §10): upload the "after" photo -> POST /api/reports/{id}/verify.
export default function ConfirmFix() {
  const { id } = useParams()
  return (
    <main>
      <h1>Confirm fix for report #{id}</h1>
      <p>TODO: after photo, verify result.</p>
    </main>
  )
}
