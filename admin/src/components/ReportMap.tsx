import { CircleMarker, MapContainer, Popup, TileLayer } from 'react-leaflet'
import type { MapPoint, Status } from '../api/client'
import { statusLabel } from '../labels'

const STATUS_COLOR: Record<Status, string> = {
  new: '#64748b',
  routed: '#2563eb',
  in_progress: '#d97706',
  resolved: '#0f766e',
  verified: '#15803d',
  rejected: '#b91c1c',
}

export default function ReportMap({ points }: { points: MapPoint[] }) {
  return (
    <MapContainer center={[48.2082, 16.3738]} zoom={12} className="map" scrollWheelZoom>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {points.map((point) => (
        <CircleMarker
          key={point.id}
          center={[point.lat, point.lng]}
          radius={point.reporter_count && point.reporter_count > 1 ? 10 : 7}
          pathOptions={{
            color: STATUS_COLOR[point.status],
            fillColor: STATUS_COLOR[point.status],
            fillOpacity: 0.85,
            weight: 1,
          }}
        >
          <Popup>
            <strong>#{point.id}</strong> {point.title ?? point.category ?? 'Report'}
            <br />
            {statusLabel(point.status)}
            {point.reporter_count ? ` · ${point.reporter_count} reporters` : ''}
          </Popup>
        </CircleMarker>
      ))}
    </MapContainer>
  )
}
