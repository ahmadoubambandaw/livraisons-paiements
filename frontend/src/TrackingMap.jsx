import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const DAKAR = [14.7167, -17.4677];
const icons = {
  driver: L.divIcon({ className: 'tracking-map-pin driver', html: '<span></span>', iconSize: [24, 24], iconAnchor: [12, 12] }),
  pickup: L.divIcon({ className: 'tracking-map-pin pickup', html: '<span></span>', iconSize: [24, 24], iconAnchor: [12, 12] }),
  destination: L.divIcon({ className: 'tracking-map-pin destination', html: '<span></span>', iconSize: [24, 24], iconAnchor: [12, 12] }),
};

const validPoint = (latitude, longitude) => Number.isFinite(Number(latitude))
  && Number.isFinite(Number(longitude)) && latitude !== null && longitude !== null;

export default function TrackingMap({ order }) {
  const box = useRef(null);
  const map = useRef(null);
  const markers = useRef(null);

  useEffect(() => {
    map.current = L.map(box.current, { zoomControl: true, attributionControl: true })
      .setView(DAKAR, 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap',
    }).addTo(map.current);
    markers.current = L.layerGroup().addTo(map.current);
    const timer = setTimeout(() => map.current?.invalidateSize(), 150);
    return () => {
      clearTimeout(timer);
      map.current?.remove();
      map.current = null;
      markers.current = null;
    };
  }, []);

  useEffect(() => {
    if (!map.current || !markers.current) return;
    markers.current.clearLayers();
    const points = [
      { kind: 'pickup', label: 'Enlèvement', latitude: order.pickup_latitude, longitude: order.pickup_longitude },
      { kind: 'destination', label: 'Destination', latitude: order.dropoff_latitude, longitude: order.dropoff_longitude },
      { kind: 'driver', label: 'Livreur', latitude: order.driver_latitude, longitude: order.driver_longitude },
    ].filter((point) => validPoint(point.latitude, point.longitude));

    points.forEach((point) => L.marker([Number(point.latitude), Number(point.longitude)], { icon: icons[point.kind] })
      .bindTooltip(point.label, { permanent: true, direction: 'top', offset: [0, -10] })
      .addTo(markers.current));
    if (points.length > 1) {
      map.current.fitBounds(points.map((point) => [Number(point.latitude), Number(point.longitude)]), { padding: [35, 35], maxZoom: 15 });
    } else if (points.length === 1) {
      map.current.setView([Number(points[0].latitude), Number(points[0].longitude)], 15);
    }
  }, [order.pickup_latitude, order.pickup_longitude, order.dropoff_latitude,
    order.dropoff_longitude, order.driver_latitude, order.driver_longitude]);

  return <div ref={box} className="tracking-map" role="application" aria-label="Carte du livreur, du point d’enlèvement et de la destination" />;
}
