// Checks recorded house scans against the scanner's own GPS route.
//
// The API's scan times are often batch times (hundreds of houses share one timestamp to the
// millisecond), so a scan's time cannot prove a visit. A scan is "verified" when the scanner's
// GPS came within VERIFY_DISTANCE_METERS of the house at any time on the scan date. Scans in a
// batch of BULK_BATCH_MIN_HOUSES or more houses with the same timestamp are flagged as bulk.

export const VERIFY_DISTANCE_METERS = 50;
export const BULK_BATCH_MIN_HOUSES = 20;

const METERS_PER_DEGREE_LAT = 110574;
const METERS_PER_DEGREE_LON = 111320;
const RAD = Math.PI / 180;

const keyOf = (...parts) => parts.join("\u0000");

function project(lat, lon) {
    return [lon * METERS_PER_DEGREE_LON * Math.cos(lat * RAD), lat * METERS_PER_DEGREE_LAT];
}

// Grid of GPS points with cells the size of the search distance; a lookup reads 3 x 3 cells.
function buildGrid(points, cellSize) {
    const cells = new Map();
    points.forEach((point) => {
        if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return;
        const [x, y] = project(point.lat, point.lon);
        const key = `${Math.floor(x / cellSize)},${Math.floor(y / cellSize)}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push([x, y]);
    });
    return cells;
}

function gridHasPointNear(cells, lat, lon, cellSize, distance) {
    const [x, y] = project(lat, lon);
    const cx = Math.floor(x / cellSize);
    const cy = Math.floor(y / cellSize);
    for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
            const points = cells.get(`${cx + dx},${cy + dy}`);
            if (points?.some(([px, py]) => Math.hypot(px - x, py - y) <= distance)) return true;
        }
    }
    return false;
}

/**
 * @param groups [{ulbId, beats}] - every loaded Beat report; a scanner's GPS comes from the
 *   report of the Beat assigned to that scanner in the same ULB.
 * @returns {check(ulbId, house, event)} -> {verified, bulk, gpsAvailable}
 */
export function buildScanVerification(groups = [], {
    distanceMeters = VERIFY_DISTANCE_METERS,
    bulkMinHouses = BULK_BATCH_MIN_HOUSES,
} = {}) {
    const routesByEmployeeDate = new Map();
    const batchHouses = new Map();
    groups.forEach(({ulbId, beats}) => {
        (beats || []).forEach((beat) => {
            const employeeId = String(beat.assignedEmployee?.id || beat.beatUserId || "");
            if (employeeId) {
                (beat.routes || []).forEach((route) => {
                    const key = keyOf(ulbId, employeeId, route.date);
                    if (!routesByEmployeeDate.has(key)) routesByEmployeeDate.set(key, []);
                    routesByEmployeeDate.get(key).push(...(route.trackPoints || []));
                });
            }
            (beat.houses || []).forEach((house) => {
                (house.historyEvents || []).forEach((event) => {
                    if (!event.timestamp) return;
                    const key = keyOf(ulbId, event.scannerUserId || "", event.timestamp);
                    if (!batchHouses.has(key)) batchHouses.set(key, new Set());
                    batchHouses.get(key).add(String(house.houseId ?? house.house_id));
                });
            });
        });
    });

    const grids = new Map();
    const gridFor = (key) => {
        if (!grids.has(key)) {
            const points = routesByEmployeeDate.get(key);
            grids.set(key, points?.length ? buildGrid(points, distanceMeters) : null);
        }
        return grids.get(key);
    };

    return {
        distanceMeters,
        bulkMinHouses,
        check(ulbId, house, event) {
            const scannerId = String(event?.scannerUserId || "");
            const bulk = Boolean(event?.timestamp) &&
                (batchHouses.get(keyOf(ulbId, scannerId, event.timestamp))?.size || 0) >= bulkMinHouses;
            const grid = scannerId ? gridFor(keyOf(ulbId, scannerId, event?.date)) : null;
            if (!grid || !Number.isFinite(house?.lat) || !Number.isFinite(house?.lon)) {
                return {verified: false, bulk, gpsAvailable: Boolean(grid)};
            }
            return {
                verified: gridHasPointNear(grid, house.lat, house.lon, distanceMeters, distanceMeters),
                bulk,
                gpsAvailable: true,
            };
        },
    };
}

/**
 * Houses scanned in [fromDate, toDate] and how many of them have at least one verified scan
 * in that period. Each house ID is counted once.
 */
export function summarizeVerifiedHouses(verifier, ulbId, houses, fromDate, toDate) {
    const seen = new Set();
    let collected = 0;
    let verified = 0;
    let bulkOnly = 0;
    houses.forEach((house, index) => {
        const id = String(house.houseId ?? house.house_id ?? `index:${index}`);
        if (seen.has(id)) return;
        const events = (house.historyEvents || []).filter((event) =>
            event.date && (!fromDate || event.date >= fromDate) && (!toDate || event.date <= toDate));
        if (!events.length) return;
        seen.add(id);
        collected += 1;
        const results = events.map((event) => verifier.check(ulbId, house, event));
        if (results.some((result) => result.verified)) verified += 1;
        else if (results.every((result) => result.bulk)) bulkOnly += 1;
    });
    return {
        collected,
        verified,
        unverified: collected - verified,
        unverifiedBulk: bulkOnly,
        verifiedPercent: collected ? verified * 100 / collected : null,
    };
}
