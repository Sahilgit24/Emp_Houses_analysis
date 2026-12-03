// Day-by-day collection record for one Beat over the reporting window.
//
// The API stamps scans in batches: hundreds of houses often share one timestamp to the
// millisecond, which cannot be door-to-door scanning (it is a bulk mark or a batch upload).
// Such batches are counted separately so the daily numbers can be read with that in mind.

export const BULK_BATCH_MIN_HOUSES = 20;

const DAY_MS = 86400000;

function eachDate(fromDate, toDate) {
    const dates = [];
    const start = Date.parse(`${fromDate}T00:00:00Z`);
    const end = Date.parse(`${toDate}T00:00:00Z`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return dates;
    for (let time = start; time <= end; time += DAY_MS) {
        dates.push(new Date(time).toISOString().slice(0, 10));
    }
    return dates;
}

const clockOf = (timestamp) => {
    const match = /T(\d{2}:\d{2}(?::\d{2})?)/.exec(timestamp || "");
    return match ? match[1] : "";
};

/**
 * @param houses Beat houses (normalized; each with historyEvents [{date, timestamp}]).
 * @param routes Beat routes (normalized; each with date, trackPoints, distanceKm).
 * @param assignedEmployeeId The Beat's employee; a house counts as "own" when its scanner matches.
 * @param fromDate First day of the window (YYYY-MM-DD).
 * @param toDate Last day of the window (YYYY-MM-DD).
 */
export function buildDailyCollectionOverview(
    houses = [],
    routes = [],
    assignedEmployeeId,
    fromDate,
    toDate,
    {bulkMinHouses = BULK_BATCH_MIN_HOUSES} = {},
) {
    const dates = eachDate(fromDate, toDate);
    const totalHouses = houses.length;
    const ownId = assignedEmployeeId == null ? "" : String(assignedEmployeeId);
    const byDate = new Map(dates.map((date) => [date, {houses: new Map()}]));

    houses.forEach((house, index) => {
        const key = house.house_id ?? house.houseId ?? `index:${index}`;
        const own = Boolean(ownId) && String(house.scannerUserId ?? "") === ownId;
        (house.historyEvents || []).forEach((event) => {
            const day = byDate.get(event.date);
            // One entry per house per day; the first timestamp of the day is kept.
            if (!day || day.houses.has(key)) return;
            day.houses.set(key, {timestamp: event.timestamp || "", own});
        });
    });

    const routesByDate = new Map();
    routes.forEach((route) => {
        if (!byDate.has(route.date)) return;
        const current = routesByDate.get(route.date) || {points: [], distanceKm: 0};
        current.points.push(...(route.trackPoints || []));
        current.distanceKm += route.distanceKm || 0;
        routesByDate.set(route.date, current);
    });

    const days = dates.map((date) => {
        const scans = [...byDate.get(date).houses.values()];
        const batches = new Map();
        scans.forEach((scan) => batches.set(scan.timestamp, (batches.get(scan.timestamp) || 0) + 1));
        let bulkHouses = 0;
        let bulkBatchCount = 0;
        let largestBatch = 0;
        let largestBatchTime = "";
        batches.forEach((count, timestamp) => {
            if (count >= bulkMinHouses && timestamp) {
                bulkHouses += count;
                bulkBatchCount += 1;
            }
            if (count > largestBatch) {
                largestBatch = count;
                largestBatchTime = clockOf(timestamp);
            }
        });
        const route = routesByDate.get(date);
        const points = (route?.points || []).slice().sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
        const collected = scans.length;
        const own = scans.filter((scan) => scan.own).length;
        return {
            date,
            collected,
            own,
            other: collected - own,
            coveragePercent: totalHouses ? collected * 100 / totalHouses : null,
            timestampCount: batches.size,
            bulkHouses,
            bulkBatchCount,
            largestBatch,
            largestBatchTime,
            gpsPoints: points.length,
            firstGpsTime: clockOf(points[0]?.datetime),
            lastGpsTime: clockOf(points.at(-1)?.datetime),
            distanceKm: route ? route.distanceKm : 0,
        };
    });

    const workedDays = days.filter((day) => day.collected > 0);
    const totalCollections = days.reduce((sum, day) => sum + day.collected, 0);
    const bulkCollections = days.reduce((sum, day) => sum + day.bulkHouses, 0);
    return {
        days,
        totals: {
            dayCount: days.length,
            daysWithCollection: workedDays.length,
            daysWithGps: days.filter((day) => day.gpsPoints > 0).length,
            daysCollectedWithoutGps: workedDays.filter((day) => day.gpsPoints === 0).length,
            totalCollections,
            ownCollections: days.reduce((sum, day) => sum + day.own, 0),
            averagePerWorkedDay: workedDays.length ? totalCollections / workedDays.length : 0,
            bulkCollections,
            bulkSharePercent: totalCollections ? bulkCollections * 100 / totalCollections : null,
            daysWithBulk: days.filter((day) => day.bulkBatchCount > 0).length,
        },
    };
}
