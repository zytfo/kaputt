import { useEffect } from 'react'
import { MapContainer, TileLayer, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet.markercluster/dist/MarkerCluster.css'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'
import type { MapPoint, Status } from '../api/client'
import { statusLabel } from '../labels'

function loadMapPlugins() {
  const scope = window as unknown as { L: typeof L }
  scope.L = L
  return Promise.all([import('leaflet.heat'), import('leaflet.markercluster')])
}

const STATUS_COLOR: Record<Status, string> = {
  new: '#64748b',
  routed: '#2563eb',
  in_progress: '#d97706',
  resolved: '#0f766e',
  verified: '#15803d',
  rejected: '#b91c1c',
}

function popupNode(point: MapPoint) {
  const node = document.createElement('div')
  const title = document.createElement('strong')
  title.textContent = `#${point.id} ${point.title ?? point.category ?? 'Report'}`
  node.append(title, document.createElement('br'), document.createTextNode(statusLabel(point.status)))
  if (point.reporter_count) node.append(document.createTextNode(` · ${point.reporter_count} reporters`))
  return node
}

function DensityLayers({ points }: { points: MapPoint[] }) {
  const map = useMap()

  useEffect(() => {
    let cancelled = false
    let heat: L.Layer | undefined
    let cluster: L.MarkerClusterGroup | undefined

    void loadMapPlugins().then(() => {
      if (cancelled) return
      heat = L.heatLayer(
        points.map((point) => [point.lat, point.lng, Math.max(point.reporter_count ?? 1, 1)]),
        {
          radius: 28,
          blur: 22,
          maxZoom: 16,
          minOpacity: 0.35,
          gradient: { 0.3: '#fdba74', 0.65: '#ea580c', 1: '#9f1239' },
        },
      )
      cluster = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 48 })
      for (const point of points) {
        const marker = L.circleMarker([point.lat, point.lng], {
          radius: point.reporter_count && point.reporter_count > 1 ? 10 : 7,
          color: STATUS_COLOR[point.status],
          fillColor: STATUS_COLOR[point.status],
          fillOpacity: 0.9,
          weight: 1,
        })
        marker.bindPopup(popupNode(point))
        cluster.addLayer(marker)
      }
      heat.addTo(map)
      cluster.addTo(map)
    })

    return () => {
      cancelled = true
      if (heat) map.removeLayer(heat)
      if (cluster) map.removeLayer(cluster)
    }
  }, [map, points])

  return null
}

export default function ReportMap({ points }: { points: MapPoint[] }) {
  return (
    <MapContainer center={[48.2082, 16.3738]} zoom={12} className="map" scrollWheelZoom>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <DensityLayers points={points} />
    </MapContainer>
  )
}
