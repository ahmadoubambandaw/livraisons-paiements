import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const DAKAR = [14.7167, -17.4677];

/* Mini carte Dakar, décorative et non interactive (accueil client : carte d'exemple, aperçu dans l'app). */
export default function DakarMiniMap({ className, points = [], center = DAKAR, zoom = 12 }) {
  const box = useRef(null);

  useEffect(() => {
    const map = L.map(box.current, {
      zoomControl: false,
      attributionControl: false,
      dragging: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
      touchZoom: false,
      tap: false,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);

    if (points.length > 1) {
      const latlngs = points.map((p) => p.coords);
      L.polyline(latlngs, { color: '#18764f', weight: 3, opacity: .85 }).addTo(map);
      map.fitBounds(latlngs, { padding: [26, 26] });
    } else {
      map.setView(center, zoom);
    }
    points.forEach((p) => {
      L.circleMarker(p.coords, { radius: 6, color: '#fff', weight: 2, fillColor: p.color || '#18764f', fillOpacity: 1 }).addTo(map);
    });
    const timer = setTimeout(() => map.invalidateSize(), 120);
    return () => { clearTimeout(timer); map.remove(); };
  }, [center, zoom, points]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={box} className={className} aria-hidden="true" />;
}
