import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LocateFixed } from 'lucide-react';

/* Carte pour choisir un point (OpenStreetMap, sans clé API).
   value : { latitude, longitude } ou null ; onChange reçoit { latitude, longitude } en nombres. */

const DAKAR = [14.7167, -17.4677];
const pin = L.divIcon({
  className: 'map-pin',
  html: '<span></span>',
  iconSize: [30, 30],
  iconAnchor: [15, 30],
});

const valid = (v) => v && Number.isFinite(Number(v.latitude)) && Number.isFinite(Number(v.longitude))
  && v.latitude !== '' && v.longitude !== '' && v.latitude !== null && v.longitude !== null;

export default function MapPicker({ value, onChange, label = 'Point sur la carte' }) {
  const box = useRef(null);
  const map = useRef(null);
  const marker = useRef(null);
  const change = useRef(onChange);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  change.current = onChange;

  const place = (latlng, pan = false) => {
    if (!map.current) return;
    if (!marker.current) {
      marker.current = L.marker(latlng, { icon: pin, draggable: true, keyboard: false }).addTo(map.current);
      marker.current.on('dragend', () => {
        const p = marker.current.getLatLng();
        change.current({ latitude: round(p.lat), longitude: round(p.lng) });
      });
    } else {
      marker.current.setLatLng(latlng);
    }
    if (pan) map.current.setView(latlng, Math.max(map.current.getZoom(), 17));
  };

  useEffect(() => {
    const start = valid(value) ? [Number(value.latitude), Number(value.longitude)] : DAKAR;
    map.current = L.map(box.current, { zoomControl: true, attributionControl: true })
      .setView(start, valid(value) ? 17 : 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap',
    }).addTo(map.current);
    map.current.on('click', (e) => {
      place(e.latlng);
      change.current({ latitude: round(e.latlng.lat), longitude: round(e.latlng.lng) });
    });
    if (valid(value)) place(start);
    // La carte peut être montée dans un conteneur encore en cours d'affichage.
    const t = setTimeout(() => map.current?.invalidateSize(), 150);
    return () => { clearTimeout(t); map.current.remove(); map.current = null; marker.current = null; };
  }, []);

  // Suit les changements venus de l'extérieur (chargement des données enregistrées).
  useEffect(() => {
    if (!valid(value)) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    const next = L.latLng(Number(value.latitude), Number(value.longitude));
    if (!marker.current) { place(next, true); return; }
    if (!marker.current.getLatLng().equals(next, 1e-7)) place(next, true);
  }, [value?.latitude, value?.longitude]);

  const locate = () => {
    if (!navigator.geolocation) { setError("La géolocalisation n'est pas disponible sur cet appareil."); return; }
    setLocating(true); setError('');
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const p = { latitude: round(coords.latitude), longitude: round(coords.longitude) };
        place([p.latitude, p.longitude], true);
        change.current(p);
        setLocating(false);
      },
      () => { setError('Position indisponible. Autorisez la localisation, ou touchez la carte pour placer le point.'); setLocating(false); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  return (
    <div className="map-picker">
      <div className="map-picker-head">
        <span className="field-label">{label}</span>
        <button type="button" className="btn ghost small" onClick={locate} disabled={locating}>
          <LocateFixed size={15} />{locating ? 'Localisation…' : 'Ma position'}
        </button>
      </div>
      <div ref={box} className="map-picker-map" role="application" aria-label="Carte : touchez pour placer le point" />
      <small className="map-picker-hint">
        {valid(value) ? 'Point placé. Faites glisser le repère pour l’ajuster.' : 'Touchez la carte pour placer le point, ou utilisez « Ma position ».'}
      </small>
      {error && <p className="map-picker-error" role="alert">{error}</p>}
    </div>
  );
}

const round = (n) => Math.round(n * 1e6) / 1e6;
