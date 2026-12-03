import assert from "node:assert/strict";
import test from "node:test";
import {buildDailyCollectionOverview} from "../src/data/dailyCollectionOverview.js";

const house = (id, scanner, timestamps) => ({
    house_id: id,
    scannerUserId: scanner,
    historyEvents: timestamps.map((timestamp) => ({date: timestamp.slice(0, 10), timestamp})),
});

test("counts each house once per day and lists every day of the window", () => {
    const houses = [
        house(1, "7", ["2026-12-01T08:00:00.100", "2026-12-01T09:00:00.000", "2026-12-02T08:00:00.000"]),
        house(2, "9", ["2026-12-02T08:05:00.000"]),
        house(3, "7", []),
    ];
    const {days, totals} = buildDailyCollectionOverview(houses, [], "7", "2026-11-30", "2026-12-02");
    assert.deepEqual(days.map((day) => [day.date, day.collected, day.own, day.other]), [
        ["2026-11-30", 0, 0, 0],
        ["2026-12-01", 1, 1, 0],
        ["2026-12-02", 2, 1, 1],
    ]);
    assert.equal(days[2].coveragePercent.toFixed(1), "66.7");
    assert.equal(totals.daysWithCollection, 2);
    assert.equal(totals.totalCollections, 3);
    assert.equal(totals.averagePerWorkedDay, 1.5);
});

test("houses sharing one timestamp form a bulk batch", () => {
    const stamp = "2026-12-02T07:47:08.123";
    const houses = [
        ...Array.from({length: 25}, (_, index) => house(index, "7", [stamp])),
        house(100, "7", ["2026-12-02T10:30:27.000"]),
    ];
    const routes = [{date: "2026-12-02", distanceKm: 3.5, trackPoints: [
        {datetime: "2026-12-02T07:35:00", timestamp: 2},
        {datetime: "2026-12-02T06:59:00", timestamp: 1},
    ]}];
    const {days, totals} = buildDailyCollectionOverview(houses, routes, "7", "2026-12-02", "2026-12-02");
    const [day] = days;
    assert.equal(day.collected, 26);
    assert.equal(day.bulkHouses, 25);
    assert.equal(day.bulkBatchCount, 1);
    assert.equal(day.largestBatch, 25);
    assert.equal(day.largestBatchTime, "07:47:08");
    assert.equal(day.timestampCount, 2);
    assert.equal(day.gpsPoints, 2);
    assert.equal(day.firstGpsTime, "06:59:00");
    assert.equal(day.lastGpsTime, "07:35:00");
    assert.equal(totals.bulkCollections, 25);
    assert.equal(totals.daysCollectedWithoutGps, 0);
});

test("a day with collections but no GPS is counted", () => {
    const {totals} = buildDailyCollectionOverview([house(1, "7", ["2026-12-01T08:00:00"])], [], "7", "2026-12-01", "2026-12-01");
    assert.equal(totals.daysCollectedWithoutGps, 1);
});
