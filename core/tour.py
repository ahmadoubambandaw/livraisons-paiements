"""Tournée d'un livreur : ordre de passage le plus court (enlèvements avant livraisons).

Petit nombre d'arrêts (5 colis maximum) : plus proche voisin, puis améliorations 2-opt
en gardant toujours l'enlèvement d'un colis avant sa livraison.
"""
from urllib.parse import urlencode

from .dispatch import ACTIVE_STATUSES, _distance_km
from .models import Order

SAME_PLACE_KM = 0.05
SPEED_KMH = 18          # moto en ville
ROAD_FACTOR = 1.3       # la route n'est pas une ligne droite
MINUTES_PER_STOP = 4


def _stops(missions):
    """Arrêts à faire : un enlèvement par lieu (colis regroupés), une livraison par colis."""
    pickups, dropoffs, unplaced = [], [], []
    for o in missions:
        group = None
        if o.delivery_status == Order.DeliveryStatus.ASSIGNED:
            if o.pickup_latitude is None:
                unplaced.append({'kind': 'pickup', 'orders': [o.pk], 'address': o.pickup_address,
                                 'label': o.pickup_name, 'phone': o.pickup_phone})
            else:
                group = next((p for p in pickups if _distance_km(p['latitude'], p['longitude'],
                                                                o.pickup_latitude, o.pickup_longitude) <= SAME_PLACE_KM),
                             None)
                if group:
                    group['orders'].append(o.pk)
                else:
                    group = {'kind': 'pickup', 'orders': [o.pk], 'latitude': o.pickup_latitude,
                             'longitude': o.pickup_longitude, 'address': o.pickup_address,
                             'label': o.pickup_name, 'phone': o.pickup_phone}
                    pickups.append(group)
        stop = {'kind': 'dropoff', 'orders': [o.pk], 'address': o.customer.address, 'label': o.customer.name,
                'phone': o.customer.phone, 'needs': id(group) if group else None}
        if o.dropoff_latitude is None:
            unplaced.append(stop)
        else:
            stop.update(latitude=o.dropoff_latitude, longitude=o.dropoff_longitude)
            dropoffs.append(stop)
    for p in pickups:
        p['id'] = id(p)
    return pickups + dropoffs, unplaced


def _valid(path):
    seen = set()
    for stop in path:
        if stop['kind'] == 'pickup':
            seen.add(stop['id'])
        elif stop.get('needs') and stop['needs'] not in seen:
            return False
    return True


def _length(start, path):
    total, here = 0.0, start
    for stop in path:
        point = (stop['latitude'], stop['longitude'])
        if here:
            total += _distance_km(*here, *point)
        here = point
    return total


def plan(missions, start=None):
    """start = (lat, lon) du livreur, ou None. Retourne les arrêts dans l'ordre + distances."""
    nodes, unplaced = _stops(missions)
    path, here, remaining = [], start, list(nodes)
    while remaining:
        feasible = [s for s in remaining if _valid(path + [s])]
        nxt = min(feasible, key=lambda s: _distance_km(*here, s['latitude'], s['longitude']) if here else 0)
        path.append(nxt)
        remaining.remove(nxt)
        here = (nxt['latitude'], nxt['longitude'])
    improved = True
    while improved:
        improved = False
        best = _length(start, path)
        for i in range(len(path) - 1):
            for j in range(i + 1, len(path)):
                candidate = path[:i] + path[i:j + 1][::-1] + path[j + 1:]
                if _valid(candidate) and _length(start, candidate) < best - 1e-6:
                    path, best, improved = candidate, _length(start, candidate), True
    # Arrêts sans position GPS : à la fin, enlèvements d'abord.
    path += sorted(unplaced, key=lambda s: s['kind'] != 'pickup')

    out, here, total = [], start, 0.0
    for n, stop in enumerate(path, 1):
        leg = None
        if 'latitude' in stop:
            point = (stop['latitude'], stop['longitude'])
            leg = round(_distance_km(*here, *point) * ROAD_FACTOR, 1) if here else None
            total += leg or 0
            here = point
        out.append({'step': n, 'kind': stop['kind'], 'orders': stop['orders'], 'label': stop['label'],
                    'address': stop['address'], 'phone': stop['phone'],
                    'latitude': stop.get('latitude'), 'longitude': stop.get('longitude'), 'leg_km': leg})
    return {
        'stops': out,
        'total_km': round(total, 1),
        'eta_minutes': round(total / SPEED_KMH * 60 + MINUTES_PER_STOP * len(out)),
        'maps_url': maps_url(start, out),
    }


def maps_url(start, stops):
    def where(s):
        return f"{s['latitude']},{s['longitude']}" if s.get('latitude') is not None else (s['address'] or '')
    places = [where(s) for s in stops if where(s)]
    if not places:
        return ''
    params = {'api': 1, 'destination': places[-1], 'travelmode': 'driving'}
    if start:
        params['origin'] = f'{start[0]},{start[1]}'
    if len(places) > 1:
        params['waypoints'] = '|'.join(places[:-1][:9])
    return 'https://www.google.com/maps/dir/?' + urlencode(params)


def driver_tour(driver):
    missions = list(driver.missions.filter(delivery_status__in=ACTIVE_STATUSES)
                    .select_related('customer').order_by('created_at'))
    start = (driver.latitude, driver.longitude) if driver.latitude is not None and driver.longitude is not None else None
    result = plan(missions, start) if missions else {'stops': [], 'total_km': 0, 'eta_minutes': 0, 'maps_url': ''}
    result['count'] = len(missions)
    return result
