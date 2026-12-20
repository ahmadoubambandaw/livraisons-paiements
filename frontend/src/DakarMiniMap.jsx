import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const DAKAR = [14.7167, -17.4677];

/* Mini carte Dakar (accueil client). Si des points sont fournis avec onSelect, les repères sont cliquables. */
export default function DakarMiniMap({ className, points = [], center = DAKAR, zoom = 12, onSelect }) {
  const box = useRef(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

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

    if (points.length > 0) {
      map.fitBounds(points.map((p) => p.coords), { padding: [30, 30], maxZoom: 13 });
    } else {
      map.setView(center, zoom);
    }

    points.forEach((p) => {
      const icon = L.divIcon({
        className: 'dakar-marker-icon' + (p.selected ? ' is-selected' : ''),
        html: '<span></span>',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      const marker = L.marker(p.coords, { icon, keyboard: false }).addTo(map);
      if (p.label) marker.bindTooltip(p.label, { direction: 'top', offset: [0, -10] });
      if (onSelectRef.current) {
        marker.on('click', () => onSelectRef.current(p.data ?? p));
      }
    });

    const timer = setTimeout(() => map.invalidateSize(), 120);
    return () => { clearTimeout(timer); map.remove(); };
  }, [center, zoom, points]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={box} className={className} aria-hidden={onSelect ? undefined : 'true'} />;
}
