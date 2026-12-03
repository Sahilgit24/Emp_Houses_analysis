import assert from "node:assert/strict";
import test from "node:test";
import {
    classifyByFence,
    collectEmployeeHouseZones,
    distanceToFenceMeters,
    summarizeGpsOutsideBeat,
} from "../src/data/beatLocation.js";

// A square fence about 107 m wide; 0.0001 degrees of latitude is about 11 m.
const fence = [[[20.5, 79.98], [20.5, 79.981], [20.501, 79.981], [20.501, 79.98]]];

test("distance to the fence is 0 inside and metres to the nearest edge outside", () => {
    assert.equal(distanceToFenceMeters({lat: 20.5005, lon: 79.9805}, fence), 0);
    const distance = distanceToFenceMeters({lat: 20.5015, lon: 79.9805}, fence);
    assert.ok(distance > 50 && distance < 60, `${distance}`);
    assert.equal(distanceToFenceMeters({lat: null, lon: 79.98}, fence), null);
    assert.equal(distanceToFenceMeters({lat: 20.5, lon: 79.98}, []), null);
});

test("houses are inside, near (within the limit), outside or unknown", () => {
    assert.equal(classifyByFence({lat: 20.5005, lon: 79.9805}, fence).zone, "inside");
    assert.equal(classifyByFence({lat: 20.5015, lon: 79.9805}, fence).zone, "near");
    assert.equal(classifyByFence({lat: 20.503, lon: 79.9805}, fence).zone, "outside");
    assert.equal(classifyByFence({lat: 20.5015, lon: 79.9805}, fence, 30).zone, "outside");
    assert.equal(classifyByFence({lat: 20.5, lon: 79.98}, null).zone, "unknown");
});

test("an employee's collected houses are grouped by location, from every Beat list, once each", () => {
    const scan = (date) => ({date, scannerUserId: "7"});
    const beats = [
        {id: "own", beatName: "Own", assignedEmployee: {id: "7"}, fencePolygons: fence, houses: [
            {houseId: "IN", lat: 20.5005, lon: 79.9805, historyEvents: [scan("2026-12-01")]},
            {houseId: "OWN-FAR", lat: 20.504, lon: 79.9805, historyEvents: [scan("2026-12-01")]},
            {houseId: "NOT-MINE", lat: 20.5005, lon: 79.9805, historyEvents: [{date: "2026-12-01", scannerUserId: "8"}]},
        ]},
        {id: "next", beatName: "Next", assignedEmployee: {id: "8"}, fencePolygons: [], houses: [
            {houseId: "NEAR", lat: 20.5015, lon: 79.9805, historyEvents: [scan("2026-12-01"), scan("2026-12-02")]},
            {houseId: "IN", lat: 20.5005, lon: 79.9805, historyEvents: [scan("2026-12-01")]},
            {houseId: "OLD", lat: 20.504, lon: 79.9805, historyEvents: [scan("2026-10-01")]},
        ]},
    ];
    const zones = collectEmployeeHouseZones(beats, "7", {fromDate: "2026-11-03", toDate: "2026-12-02"});
    const ids = (items) => items.map((item) => item.house.houseId);
    assert.deepEqual(ids(zones.inside), ["IN"]);
    assert.deepEqual(ids(zones.near), ["NEAR"]);
    assert.deepEqual(ids(zones.outside), ["OWN-FAR"]);
    assert.equal(zones.near[0].inOwnList, false);
    assert.deepEqual(zones.near[0].dates, ["2026-12-01", "2026-12-02"]);
    assert.equal(zones.outside[0].inOwnList, true);
    assert.equal(zones.inside[0].listedIn.length, 2);
});

test("GPS points more than the limit outside the fence are counted for the day", () => {
    const routes = [{date: "2026-12-02", trackPoints: [
        {lat: 20.5005, lon: 79.9805},
        {lat: 20.5015, lon: 79.9805},
        {lat: 20.504, lon: 79.9805},
        {lat: 20.505, lon: 79.9805},
    ]}, {date: "2026-12-01", trackPoints: [{lat: 20.505, lon: 79.9805}]}];
    const summary = summarizeGpsOutsideBeat(routes, fence, "2026-12-02");
    assert.deepEqual({points: summary.points, outside: summary.outside, percent: summary.percent},
        {points: 4, outside: 2, percent: 50});
    assert.equal(summarizeGpsOutsideBeat(routes, [], "2026-12-02"), null);
});
