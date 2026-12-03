// Where a house or GPS point lies relative to an employee's Beat fence. One rule for every tab:
//   inside   - inside the fence
//   near     - outside the fence by at most BEAT_LIMIT_METERS: still the employee's Beat; a
//              "Rebuild Beat Geofence" brings these houses inside the fence
//   outside  - more than BEAT_LIMIT_METERS outside the fence: collected outside the Beat
//   unknown  - no fence or no coordinates, so the location cannot be judged
import {isInsidePolygon} from "./routeBeatData.js";

export const BEAT_LIMIT_METERS = 100;

const RAD = Math.PI / 180;
const METERS_PER_DEGREE_LAT = 110574;
const METERS_PER_DEGREE_LON = 111320;

// Fence rings are arrays of [lat, lon]; points are {lat, lon}.
const hasCoordinates = (point) => Number.isFinite(point?.lat) && Number.isFinite(point?.lon);
const usableRings = (fencePolygons) => (fencePolygons || []).filter((ring) => Array.isArray(ring) && ring.length >= 3);

/** 0 when the point is inside any ring, otherwise metres to the nearest fence edge; null if unknown. */
export function distanceToFenceMeters(point, fencePolygons) {
    const rings = usableRings(fencePolygons);
    if (!rings.length || !hasCoordinates(point)) return null;
    if (rings.some((ring) => isInsidePolygon(point, ring))) return 0;
    const cosLat = Math.cos(point.lat * RAD);
    const toXY = ([lat, lon]) => [lon * METERS_PER_DEGREE_LON * cosLat, lat * METERS_PER_DEGREE_LAT];
    const [x, y] = toXY([point.lat, point.lon]);
    let best = Infinity;
    rings.forEach((ring) => {
        for (let index = 0; index < ring.length; index += 1) {
            const [ax, ay] = toXY(ring[index]);
            const [bx, by] = toXY(ring[(index + 1) % ring.length]);
            const dx = bx - ax;
            const dy = by - ay;
            const lengthSquared = dx * dx + dy * dy;
            const t = lengthSquared ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSquared)) : 0;
            best = Math.min(best, Math.hypot(ax + t * dx - x, ay + t * dy - y));
        }
    });
    return best;
}

export function classifyByFence(point, fencePolygons, limitMeters = BEAT_LIMIT_METERS) {
    const distanceMeters = distanceToFenceMeters(point, fencePolygons);
    if (distanceMeters == null) return {zone: "unknown", distanceMeters: null};
    if (distanceMeters === 0) return {zone: "inside", distanceMeters: 0};
    return {zone: distanceMeters <= limitMeters ? "near" : "outside", distanceMeters};
}

/** Fence of every Beat assigned to the employee (an employee normally has one Beat report). */
export function fenceOfEmployee(beats, employeeId) {
    return (beats || [])
        .filter((beat) => String(beat.assignedEmployee?.id || beat.beatUserId || "") === String(employeeId))
        .flatMap((beat) => beat.fencePolygons || []);
}

/**
 * Houses the employee scanned between fromDate and toDate, in any Beat's house list, grouped
 * by where they lie relative to the employee's fence. Each House ID appears once.
 * Item: {house, distanceMeters, dates, inOwnList, listedIn: [{beatId, beatName}]}
 */
export function collectEmployeeHouseZones(beats, employeeId, {
    fromDate = null,
    toDate = null,
    limitMeters = BEAT_LIMIT_METERS,
    fencePolygons = null,
} = {}) {
    const id = String(employeeId || "");
    const fence = fencePolygons || fenceOfEmployee(beats, id);
    const ownBeatIds = new Set((beats || [])
        .filter((beat) => String(beat.assignedEmployee?.id || beat.beatUserId || "") === id)
        .map((beat) => beat.id));
    const items = new Map();
    (beats || []).forEach((beat) => {
        (beat.houses || []).forEach((house, index) => {
            const dates = (house.historyEvents || [])
                .filter((event) => String(event.scannerUserId || "") === id && event.date &&
                    (!fromDate || event.date >= fromDate) && (!toDate || event.date <= toDate))
                .map((event) => event.date);
            if (!id || !dates.length) return;
            const key = String(house.houseId ?? house.house_id ?? `${beat.id}#${index}`);
            let item = items.get(key);
            if (!item) {
                item = {house, dates: new Set(), inOwnList: false, listedIn: []};
                items.set(key, item);
            }
            dates.forEach((date) => item.dates.add(date));
            if (ownBeatIds.has(beat.id)) item.inOwnList = true;
            item.listedIn.push({beatId: beat.id, beatName: beat.beatName});
        });
    });
    const zones = {inside: [], near: [], outside: [], unknown: [], limitMeters};
    items.forEach((item) => {
        const {zone, distanceMeters} = classifyByFence(item.house, fence, limitMeters);
        zones[zone].push({...item, dates: [...item.dates].sort(), distanceMeters});
    });
    zones.outside.sort((a, b) => b.distanceMeters - a.distanceMeters);
    zones.near.sort((a, b) => b.distanceMeters - a.distanceMeters);
    return zones;
}

/** GPS points of one day that lie more than limitMeters outside the fence. */
export function summarizeGpsOutsideBeat(routes, fencePolygons, date, limitMeters = BEAT_LIMIT_METERS) {
    if (!usableRings(fencePolygons).length) return null;
    const points = (routes || []).filter((route) => route.date === date).flatMap((route) => route.trackPoints || []);
    const outside = points.filter((point) => {
        const distance = distanceToFenceMeters(point, fencePolygons);
        return distance != null && distance > limitMeters;
    }).length;
    return {
        points: points.length,
        outside,
        percent: points.length ? outside * 100 / points.length : null,
        limitMeters,
    };
}
