/* Zones de livraison sur la carte : un cercle (centre + rayon en km).
   Même règle que le serveur (core/dispatch.py · zone_for_point) : le plus petit cercle qui contient le point. */

export const hasCircle = (zone) => zone
  && Number.isFinite(Number(zone.center_latitude)) && zone.center_latitude !== null
  && Number.isFinite(Number(zone.center_longitude)) && zone.center_longitude !== null
  && Number.isFinite(Number(zone.radius_km)) && zone.radius_km !== null;

export function distanceKm(lat1, lon1, lat2, lon2) {
  const rad = (d) => (d * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function zoneForPoint(zones, point) {
  if (!point || !Number.isFinite(Number(point.latitude)) || !Number.isFinite(Number(point.longitude))) return null;
  const inside = (zones || []).filter((zone) => zone.is_active !== false && hasCircle(zone)
    && distanceKm(Number(zone.center_latitude), Number(zone.center_longitude),
      Number(point.latitude), Number(point.longitude)) <= Number(zone.radius_km));
  return inside.sort((a, b) => a.radius_km - b.radius_km)[0] || null;
}
