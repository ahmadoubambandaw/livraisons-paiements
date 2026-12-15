const PHOTON_URL = 'https://photon.komoot.io';
const DAKAR = { latitude: 14.7167, longitude: -17.4677 };

function formatAddress(properties) {
  const street = [properties.housenumber, properties.street].filter(Boolean).join(' ');
  const primary = street || properties.name;
  const parts = [primary, properties.name, properties.district, properties.city, properties.state, properties.country]
    .filter(Boolean)
    .filter((part, index, values) => values.indexOf(part) === index);
  return parts.join(', ');
}

async function request(path, signal) {
  let response;
  try {
    response = await fetch(PHOTON_URL + path, { signal });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error("Le service de recherche d’adresses est indisponible. Réessayez.");
  }
  if (!response.ok) throw new Error("Le service de recherche d’adresses est indisponible. Réessayez.");
  const data = await response.json();
  if (!Array.isArray(data.features)) throw new Error("Le service de recherche d’adresses a renvoyé une réponse invalide.");
  return data.features;
}

function toPlace(feature) {
  const [longitude, latitude] = feature.geometry?.coordinates || [];
  const label = formatAddress(feature.properties || {});
  if (!label || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { label, latitude, longitude };
}

export async function searchAddresses(query, signal) {
  const params = new URLSearchParams({
    q: query,
    limit: '5',
    lang: 'fr',
    lat: String(DAKAR.latitude),
    lon: String(DAKAR.longitude),
  });
  const features = await request('/api/?' + params.toString(), signal);
  return features.map(toPlace).filter(Boolean);
}

export async function reverseGeocode(latitude, longitude, signal) {
  const params = new URLSearchParams({
    lat: String(latitude),
    lon: String(longitude),
    lang: 'fr',
  });
  const features = await request('/reverse?' + params.toString(), signal);
  const place = features.map(toPlace).find(Boolean);
  if (!place) throw new Error("Aucune adresse n’a été trouvée pour ce point. Vous pouvez saisir l’adresse manuellement.");
  return place.label;
}
