import assert from "node:assert/strict";
import test from "node:test";
import {buildScanVerification, summarizeVerifiedHouses} from "../src/data/scanVerification.js";
import {summarizeExecutiveOverview} from "../src/data/executiveOverview.js";

// About 11 m per 0.0001 degree of latitude.
const house = (houseId, lat, events) => ({houseId, lat, lon: 79.98, historyEvents: events});
const event = (date, scannerUserId, timestamp = `${date}T08:00:00.000`) => ({date, scannerUserId, timestamp});

function beat(id, employeeId, houses, routes = []) {
    return {id, beatName: `Beat ${id}`, assignedEmployee: {id: employeeId, name: `E${employeeId}`}, houses, routes};
}

test("a scan is verified only when the scanner's GPS came within 50 m that day", () => {
    const routes = [{date: "2026-12-02", trackPoints: [{lat: 20.5, lon: 79.98}]}];
    const beats = [beat("b1", "7", [
        house("near", 20.5003, [event("2026-12-02", "7")]),
        house("far", 20.501, [event("2026-12-02", "7")]),
        house("other-day", 20.5, [event("2026-12-01", "7")]),
        house("other-scanner", 20.5, [event("2026-12-02", "9")]),
    ], routes)];
    const verifier = buildScanVerification([{ulbId: "u", beats}]);
    const result = (id) => {
        const item = beats[0].houses.find((h) => h.houseId === id);
        return verifier.check("u", item, item.historyEvents[0]);
    };
    assert.equal(result("near").verified, true);
    assert.equal(result("far").verified, false);
    assert.equal(result("other-day").verified, false);
    assert.equal(result("other-day").gpsAvailable, false);
    assert.equal(result("other-scanner").verified, false);
});

test("20 or more houses with one scan timestamp are flagged as a bulk batch", () => {
    const stamp = "2026-12-02T07:47:08.123";
    const houses = Array.from({length: 20}, (_, index) => house(`h${index}`, 20.6, [event("2026-12-02", "7", stamp)]));
    houses.push(house("single", 20.6, [event("2026-12-02", "7")]));
    const verifier = buildScanVerification([{ulbId: "u", beats: [beat("b1", "7", houses)]}]);
    assert.equal(verifier.check("u", houses[0], houses[0].historyEvents[0]).bulk, true);
    assert.equal(verifier.check("u", houses[20], houses[20].historyEvents[0]).bulk, false);
    const summary = summarizeVerifiedHouses(verifier, "u", houses, "2026-12-02", "2026-12-02");
    assert.deepEqual(
        {collected: summary.collected, verified: summary.verified, unverifiedBulk: summary.unverifiedBulk},
        {collected: 21, verified: 0, unverifiedBulk: 20},
    );
});

test("Executive Overview counts a house listed in two Beats once and splits today from the last 30 days", () => {
    const routes = [{date: "2026-12-02", trackPoints: [{lat: 20.5, lon: 79.98}]}];
    const shared = () => house("shared", 20.5, [event("2026-12-02", "7")]);
    const sources = [
        {ulbId: "u", data: {beats: [beat("b1", "7", [shared(), house("old", 20.9, [event("2026-11-20", "7")])], routes)]}},
        {ulbId: "u", data: {beats: [beat("b2", "8", [shared(), house("never", 20.9, [])])]}},
    ];
    const summary = summarizeExecutiveOverview(sources, [{id: "u", name: "U"}], {}, "u", "2026-12-02");
    assert.equal(summary.listedHouseRows, 4);
    assert.equal(summary.totalHouses, 3);
    assert.equal(summary.sharedHouses, 1);
    assert.equal(summary.today.collected, 1);
    assert.equal(summary.today.verified, 1);
    assert.equal(summary.recent.collected, 2);
    assert.equal(summary.recent.verified, 1);
    // The shared house was scanned by employee 7, who owns one of its two listings: inside, not outside.
    assert.equal(summary.collectionPattern.find((item) => item.key === "inside").count, 2);
    assert.equal(summary.collectionPattern.find((item) => item.key === "outside").count, 0);
});

test("scans older than 30 days are outside the recent window", () => {
    const sources = [{ulbId: "u", data: {beats: [beat("b1", "7", [house("old", 20.9, [event("2026-10-01", "7")])])]}}];
    const summary = summarizeExecutiveOverview(sources, [{id: "u", name: "U"}], {}, "u", "2026-12-02");
    assert.equal(summary.recent.collected, 0);
    assert.equal(summary.recent.fromDate, "2026-11-03");
    assert.equal(summary.collectionPattern.find((item) => item.key === "never").count, 1);
});
