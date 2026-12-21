import { api, DEMO } from './api';

/* Recherche d'adresses.
   1. Notre serveur (/api/geocode/) : il essaie Photon puis Nominatim et garde les réponses en cache.
   2. Photon directement depuis le navigateur, si notre serveur ne répond pas.
   3. Pour un point de la carte, en dernier recours, les coordonnées GPS : le client n'est jamais bloqué. */
const PHOTON_URL = 'https://photon.komoot.io';
const UNAVAILABLE = "Le service de recherche d’adresses est indisponible. Réessayez.";
const DAKAR = { latitude: 14.7167, longitude: -17.4677 };

function formatAddress(properties) {
  const street = [properties.housenumber, properties.street].filter(Boolean).join(' ');
  const primary = street || properties.name;
  const parts = [primary, properties.name, properties.district, properties.city, properties.state, properties.country]
    .filter(Boolean)
    .filter((part, index, values) => values.indexOf(part) === index);
  return parts.join(', ');
}

function toPlace(feature) {
  const [longitude, latitude] = feature.geometry?.coordinates || [];
  const label = formatAddress(feature.properties || {});
  if (!label || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { label, name: feature.properties?.name || null, latitude, longitude };
}

const isAbort = (error, signal) => error?.name === 'AbortError' || signal?.aborted;

async function photon(path, signal) {
  let response;
  try {
    response = await fetch(PHOTON_URL + path, { signal });
  } catch (error) {
    if (isAbort(error, signal)) throw error;
    throw new Error(UNAVAILABLE);
  }
  if (!response.ok) throw new Error(UNAVAILABLE);
  const data = await response.json().catch(() => null);
  if (!Array.isArray(data?.features)) throw new Error(UNAVAILABLE);
  return data.features;
}

async function fromServer(params) {
  if (DEMO) throw new Error(UNAVAILABLE);
  return api('/geocode/?' + new URLSearchParams(params).toString());
}

/* near : { latitude, longitude } facultatif, ex. position du client, pour faire remonter
   les lieux (enseignes...) proches sans jamais exclure le reste du pays. */
export async function searchAddresses(query, signal, near) {
  const bias = near && Number.isFinite(near.latitude) && Number.isFinite(near.longitude) ? near : null;
  try {
    const params = { q: query };
    if (bias) { params.lat = String(bias.latitude); params.lon = String(bias.longitude); }
    const data = await fromServer(params);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return data.results || [];
  } catch (error) {
    if (isAbort(error, signal)) throw error;
  }
  const params = new URLSearchParams({
    q: query, limit: '15', lang: 'fr',
    lat: String(bias?.latitude ?? DAKAR.latitude), lon: String(bias?.longitude ?? DAKAR.longitude),
  });
  return (await photon('/api/?' + params.toString(), signal)).map(toPlace).filter(Boolean);
}

export async function reverseGeocode(latitude, longitude, signal) {
  try {
    const data = await fromServer({ lat: latitude.toFixed(6), lon: longitude.toFixed(6) });
    if (data?.label) return data.label;
  } catch (error) {
    if (isAbort(error, signal)) throw error;
  }
  try {
    const params = new URLSearchParams({ lat: String(latitude), lon: String(longitude), lang: 'fr' });
    const place = (await photon('/reverse?' + params.toString(), signal)).map(toPlace).find(Boolean);
    if (place) return place.label;
  } catch (error) {
    if (isAbort(error, signal)) throw error;
  }
  return `Position GPS ${latitude.toFixed(5)}, ${longitude.toFixed(5)} (précisez un repère)`;
}
