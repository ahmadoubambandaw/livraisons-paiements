import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LocateFixed } from 'lucide-react';
import { hasCircle } from './zones';

/* Carte pour choisir un point (OpenStreetMap, sans clé API).
   value : { latitude, longitude } ou null ; onChange reçoit { latitude, longitude } en nombres.
   zones : zones de livraison à dessiner (cercles) ; highlight : id de la zone à mettre en avant ;
   radiusKm : rayon à dessiner autour du point (édition d'une zone par l'admin). */

const DAKAR = [14.7167, -17.4677];
const pin = L.divIcon({
  className: 'map-pin',
  html: '<span></span>',
  iconSize: [30, 30],
  iconAnchor: [15, 30],
});

const valid = (v) => v && Number.isFinite(Number(v.latitude)) && Number.isFinite(Number(v.longitude))
  && v.latitude !== '' && v.longitude !== '' && v.latitude !== null && v.longitude !== null;

const money = (n) => `${Number(n || 0).toLocaleString('fr-FR')} F`;

export default function MapPicker({ value, onChange, label = 'Point sur la carte', zones = null, highlight = null, radiusKm = null, hint = '' }) {
  const zoneLayer = useRef(null);
  const radiusCircle = useRef(null);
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
    zoneLayer.current = L.layerGroup().addTo(map.current);
    if (valid(value)) place(start);
    // La carte peut être montée dans un conteneur encore en cours d'affichage.
    const t = setTimeout(() => map.current?.invalidateSize(), 150);
    return () => {
      clearTimeout(t); map.current.remove();
      map.current = null; marker.current = null; zoneLayer.current = null; radiusCircle.current = null;
    };
  }, []);

  // Zones de livraison dessinées en cercles ; la zone détectée est mise en avant.
  useEffect(() => {
    if (!zoneLayer.current) return;
    zoneLayer.current.clearLayers();
    (zones || []).filter((zone) => zone.is_active !== false && hasCircle(zone)).forEach((zone) => {
      const active = zone.id === highlight;
      L.circle([Number(zone.center_latitude), Number(zone.center_longitude)], {
        radius: Number(zone.radius_km) * 1000,
        color: active ? '#17805A' : '#6B7F72',
        weight: active ? 3 : 1.5,
        dashArray: active ? null : '6 6',
        fillColor: active ? '#21A56F' : '#9DB3A5',
        fillOpacity: active ? 0.18 : 0.06,
        interactive: false,
      }).bindTooltip(`${zone.name} · ${money(zone.fee)}`, { direction: 'center', className: 'zone-tooltip', permanent: active })
        .addTo(zoneLayer.current);
    });
  }, [zones, highlight]);

  // Cercle d'édition autour du point (page « Zones de livraison »).
  useEffect(() => {
    if (!map.current) return;
    const r = Number(radiusKm);
    if (!valid(value) || !Number.isFinite(r) || r <= 0) {
      radiusCircle.current?.remove(); radiusCircle.current = null; return;
    }
    const center = [Number(value.latitude), Number(value.longitude)];
    if (!radiusCircle.current) {
      radiusCircle.current = L.circle(center, { radius: r * 1000, color: '#17805A', weight: 2, fillOpacity: 0.12, interactive: false }).addTo(map.current);
    } else {
      radiusCircle.current.setLatLng(center); radiusCircle.current.setRadius(r * 1000);
    }
    map.current.fitBounds(radiusCircle.current.getBounds(), { padding: [20, 20], maxZoom: 16 });
  }, [value?.latitude, value?.longitude, radiusKm]);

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
        {hint || (valid(value) ? 'Point placé. Faites glisser le repère pour l’ajuster.' : 'Touchez la carte pour placer le point, ou utilisez « Ma position ».')}
      </small>
      {error && <p className="map-picker-error" role="alert">{error}</p>}
    </div>
  );
}

const round = (n) => Math.round(n * 1e6) / 1e6;
