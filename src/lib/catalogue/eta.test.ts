import { describe, expect, it } from "vitest";
import {
  DELIVERY_SPEED_KMH,
  EARTH_RADIUS_KM,
  cityCentroid,
  computeEtaMinutes,
  deliveryEstimate,
  haversineKm,
  roundDistanceKm,
  travelMinutesForDistance,
} from "./eta";

describe("haversine and travel minutes", () => {
  it("documents its assumptions", () => {
    expect(EARTH_RADIUS_KM).toBe(6371.0088);
    expect(DELIVERY_SPEED_KMH).toBe(20);
  });

  it("returns zero for the same point and around 111.19 km for one degree of latitude", () => {
    expect(haversineKm({ lat: 18.52, lng: 73.85 }, { lat: 18.52, lng: 73.85 })).toBe(0);
    const oneDegree = haversineKm({ lat: 0, lng: 0 }, { lat: 1, lng: 0 });
    expect(oneDegree).toBeGreaterThan(111.18);
    expect(oneDegree).toBeLessThan(111.2);
    expect(travelMinutesForDistance(0)).toBe(0);
  });

  it("rounds travel minutes up at boundaries", () => {
    // 20 km/h means 1 km takes 3 minutes exactly.
    expect(travelMinutesForDistance(1)).toBe(3);
    expect(travelMinutesForDistance(19.9)).toBe(60);
    expect(travelMinutesForDistance(20)).toBe(60);
    expect(travelMinutesForDistance(20.01)).toBe(61);
    expect(travelMinutesForDistance(0.1)).toBe(1);
    expect(computeEtaMinutes(10, 0)).toBe(10);
    expect(computeEtaMinutes(10, 20)).toBe(70);
    expect(roundDistanceKm(1.006)).toBe(1.01);
  });

  it("computes ETA as prep time plus travel time", () => {
    const restaurant = { lat: 18.5204, lng: 73.8567 };
    const destination = { source: "coordinates" as const, approximate: false as const, lat: 18.5300, lng: 73.8600 };
    const estimate = deliveryEstimate(restaurant, 15, destination);
    const raw = haversineKm(restaurant, destination);
    expect(estimate.distanceKm).toBe(roundDistanceKm(raw));
    expect(estimate.travelMinutes).toBe(travelMinutesForDistance(raw));
    expect(estimate.etaMinutes).toBe(15 + estimate.travelMinutes);
    expect(estimate.destination).toEqual({
      source: "coordinates",
      approximate: false,
      lat: 18.53,
      lng: 73.86,
    });
  });

  it("keeps a city centroid deterministic and labelled approximate", () => {
    const centroid = cityCentroid([
      { lat: 10, lng: 20 },
      { lat: 11, lng: 21 },
      { lat: 12, lng: 22 },
    ]);
    expect(centroid).toEqual({ lat: 11, lng: 21 });
    expect(cityCentroid([])).toBeNull();

    const destination = { source: "city_centroid" as const, approximate: true as const, lat: 11, lng: 21 };
    const estimate = deliveryEstimate({ lat: 11, lng: 21 }, 12, destination);
    expect(estimate.distanceKm).toBe(0);
    expect(estimate.etaMinutes).toBe(12);
    expect(estimate.destination.approximate).toBe(true);
    expect(estimate.destination.source).toBe("city_centroid");
  });

  it("supports zero coordinates as valid destinations", () => {
    const estimate = deliveryEstimate(
      { lat: 0, lng: 0 },
      5,
      { source: "coordinates", approximate: false, lat: 0, lng: 0 },
    );
    expect(estimate.distanceKm).toBe(0);
    expect(estimate.etaMinutes).toBe(5);
    expect(Number.isFinite(haversineKm({ lat: 90, lng: 180 }, { lat: -90, lng: -180 }))).toBe(true);
  });
});
