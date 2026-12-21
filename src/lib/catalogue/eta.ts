// Pure distance and delivery ETA helper. No mapping API is used.
//
// Assumptions (documented in README and ARCHITECTURE):
// - Earth radius: 6371.0088 km (mean radius).
// - Average delivery speed: 20 km/h, so travel time is distance / 20 hours.
// - Travel minutes are rounded up to whole minutes; zero distance is 0 minutes.
// - City-only destinations use the centroid of all restaurants in the city,
//   which is an approximation and is labelled as such.

export const EARTH_RADIUS_KM = 6371.0088;
export const DELIVERY_SPEED_KMH = 20;

export type Coordinates = {
  lat: number;
  lng: number;
};

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function haversineKm(a: Coordinates, b: Coordinates): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const clamped = Math.min(1, Math.max(0, h));
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(clamped));
}

export function roundDistanceKm(distanceKm: number): number {
  return Math.round(distanceKm * 100) / 100;
}

export function travelMinutesForDistance(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) {
    return 0;
  }
  const hours = distanceKm / DELIVERY_SPEED_KMH;
  return Math.max(0, Math.ceil(hours * 60));
}

export function computeEtaMinutes(prepMinutes: number, distanceKm: number): number {
  return prepMinutes + travelMinutesForDistance(distanceKm);
}

export function cityCentroid(restaurants: readonly Coordinates[]): Coordinates | null {
  if (restaurants.length === 0) {
    return null;
  }
  let latSum = 0;
  let lngSum = 0;
  for (const restaurant of restaurants) {
    latSum += restaurant.lat;
    lngSum += restaurant.lng;
  }
  return {
    lat: Math.round((latSum / restaurants.length) * 1e6) / 1e6,
    lng: Math.round((lngSum / restaurants.length) * 1e6) / 1e6,
  };
}

export type DeliveryDestination =
  | { source: "coordinates"; approximate: false; lat: number; lng: number }
  | { source: "city_centroid"; approximate: true; lat: number; lng: number };

export function deliveryEstimate(
  restaurant: Coordinates,
  prepMinutes: number,
  destination: DeliveryDestination,
): {
  distanceKm: number;
  travelMinutes: number;
  etaMinutes: number;
  destination: {
    source: DeliveryDestination["source"];
    approximate: boolean;
    lat: number;
    lng: number;
  };
} {
  const rawDistance = haversineKm(restaurant, destination);
  const distanceKm = roundDistanceKm(rawDistance);
  const travelMinutes = travelMinutesForDistance(rawDistance);
  return {
    distanceKm,
    travelMinutes,
    etaMinutes: computeEtaMinutes(prepMinutes, rawDistance),
    destination: {
      source: destination.source,
      approximate: destination.approximate,
      lat: destination.lat,
      lng: destination.lng,
    },
  };
}
