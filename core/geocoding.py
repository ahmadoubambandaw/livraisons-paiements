"""Recherche d'adresses côté serveur : Photon d'abord, Nominatim (OpenStreetMap) en secours.

Passer par le serveur évite que le téléphone du client dépende d'un seul service public
souvent saturé, et permet de mettre les réponses en cache.
"""
import hashlib
import json
import logging
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from django.core.cache import cache

logger = logging.getLogger(__name__)

PHOTON_URL = 'https://photon.komoot.io'
NOMINATIM_URL = 'https://nominatim.openstreetmap.org'
USER_AGENT = 'NioFarLogistic/1.0 (geocodage des adresses de livraison)'
DAKAR = (14.7167, -17.4677)
TIMEOUT = 4
CACHE_SECONDS = 60 * 60 * 24


class GeocodingUnavailable(Exception):
    pass


def _get(url):
    request = Request(url, headers={'User-Agent': USER_AGENT, 'Accept': 'application/json',
                                    'Accept-Language': 'fr'})
    with urlopen(request, timeout=TIMEOUT) as response:  # noqa: S310 (URL fixe en https)
        return json.loads(response.read().decode('utf-8'))


def _unique(parts):
    seen = []
    for part in parts:
        if part and part not in seen:
            seen.append(part)
    return ', '.join(seen)


def _photon_place(feature):
    props = feature.get('properties') or {}
    coords = (feature.get('geometry') or {}).get('coordinates') or []
    if len(coords) != 2:
        return None
    street = ' '.join(p for p in (props.get('housenumber'), props.get('street')) if p)
    label = _unique([street or props.get('name'), props.get('name'), props.get('district'),
                     props.get('city'), props.get('state'), props.get('country')])
    return {'label': label, 'name': props.get('name'), 'latitude': coords[1], 'longitude': coords[0]} if label else None


def _nominatim_place(item):
    try:
        latitude, longitude = float(item['lat']), float(item['lon'])
    except (KeyError, TypeError, ValueError):
        return None
    a = item.get('address') or {}
    street = ' '.join(p for p in (a.get('house_number'), a.get('road')) if p)
    label = _unique([item.get('name') or street, a.get('neighbourhood') or a.get('suburb'),
                     a.get('city') or a.get('town') or a.get('village'), a.get('country')]) \
        or item.get('display_name')
    return {'label': label, 'name': item.get('name'), 'latitude': latitude, 'longitude': longitude} if label else None


def _first_working(attempts):
    for name, attempt in attempts:
        try:
            return attempt()
        except (URLError, TimeoutError, OSError, ValueError, KeyError) as error:
            logger.warning('Géocodage %s indisponible : %s', name, error)
    raise GeocodingUnavailable()


def search(query, lat=None, lon=None):
    query = query.strip()[:200]
    # Biais de proximité (ex. position du livreur/client) : affine le classement sans filtrer les résultats.
    # Arrondi à ~1 km pour que les requêtes voisines partagent le cache, sauf le centre par défaut (déjà en cache).
    bias = (round(lat, 2), round(lon, 2)) if lat is not None and lon is not None else DAKAR
    bucket = '' if bias == DAKAR else f':{bias[0]}:{bias[1]}'
    key = 'geo:s:' + hashlib.sha1((query.lower() + bucket).encode('utf-8')).hexdigest()
    cached = cache.get(key)
    if cached is not None:
        return cached

    def photon():
        params = urlencode({'q': query, 'limit': 15, 'lang': 'fr', 'lat': bias[0], 'lon': bias[1]})
        return [p for p in map(_photon_place, _get(f'{PHOTON_URL}/api/?{params}')['features']) if p]

    def nominatim():
        params = urlencode({'q': query, 'format': 'jsonv2', 'addressdetails': 1, 'limit': 15,
                            'accept-language': 'fr', 'countrycodes': 'sn'})
        return [p for p in map(_nominatim_place, _get(f'{NOMINATIM_URL}/search?{params}')) if p]

    places = _first_working([('photon', photon), ('nominatim', nominatim)])
    cache.set(key, places, CACHE_SECONDS)
    return places


def reverse(latitude, longitude):
    key = f'geo:r:{latitude:.5f}:{longitude:.5f}'
    cached = cache.get(key)
    if cached is not None:
        return cached

    def photon():
        params = urlencode({'lat': latitude, 'lon': longitude, 'lang': 'fr'})
        places = [p for p in map(_photon_place, _get(f'{PHOTON_URL}/reverse?{params}')['features']) if p]
        if not places:
            raise ValueError('aucune adresse')
        return places[0]['label']

    def nominatim():
        params = urlencode({'lat': latitude, 'lon': longitude, 'format': 'jsonv2', 'addressdetails': 1,
                            'accept-language': 'fr', 'zoom': 18})
        place = _nominatim_place(_get(f'{NOMINATIM_URL}/reverse?{params}'))
        if not place:
            raise ValueError('aucune adresse')
        return place['label']

    label = _first_working([('photon', photon), ('nominatim', nominatim)])
    cache.set(key, label, CACHE_SECONDS)
    return label
