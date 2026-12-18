import 'leaflet'

declare module 'leaflet' {
  interface HeatLayerOptions {
    radius?: number
    blur?: number
    maxZoom?: number
    minOpacity?: number
    gradient?: Record<number, string>
  }

  function heatLayer(latlngs: Array<[number, number, number?]>, options?: HeatLayerOptions): Layer

  interface MarkerClusterGroup extends LayerGroup {
    addLayer(layer: Layer): this
  }

  function markerClusterGroup(options?: {
    showCoverageOnHover?: boolean
    maxClusterRadius?: number
  }): MarkerClusterGroup
}
