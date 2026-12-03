import {BEAT_LIMIT_METERS, classifyByFence} from "./beatLocation.js";

function beatKey(ulbId, beatId) {
    return `${ulbId}\u0000${beatId}`;
}

/**
 * Collections outside the collecting employee's Beat. A house counts as outside when it lies more
 * than limitMeters outside that employee's own fence, whichever Beat lists it; houses inside the
 * fence or within limitMeters of it are the employee's Beat (a fence rebuild brings them inside).
 * When the location cannot be judged (no fence or no house coordinates), the house counts as
 * outside if it is in another Beat's list and not in the employee's own.
 */
export function findOutsideBeatCollectionAlerts(
    sources,
    ulbs,
    employeeListsByUlb,
    fromDate,
    toDate = fromDate,
    {limitMeters = BEAT_LIMIT_METERS} = {},
) {
    if (!fromDate || !toDate || fromDate > toDate) return [];

    const ulbNames = new Map(ulbs.map((ulb) => [String(ulb.id), ulb.name]));
    const employeeNames = new Map();
    const assignedBeatsByEmployee = new Map();
    const allBeats = sources.flatMap((source) =>
        (source.data.beats || []).map((beat) => ({
            beat,
            ulbId: String(source.ulbId || ""),
        }))
    );

    Object.values(employeeListsByUlb).forEach((employeeList) => {
        (employeeList.employees || []).forEach((employee) => {
            employeeNames.set(String(employee.id), employee.name);
        });
    });

    allBeats.forEach(({beat, ulbId}) => {
        const employeeId = String(beat.assignedEmployee?.id || "");
        if (!employeeId) return;
        if (!employeeNames.has(employeeId)) {
            employeeNames.set(employeeId, beat.assignedEmployee.name || `Employee ${employeeId}`);
        }
        const assignments = assignedBeatsByEmployee.get(employeeId) || [];
        assignments.push({
            key: beatKey(ulbId, beat.id),
            ulbId,
            beatName: beat.beatName,
        });
        assignedBeatsByEmployee.set(employeeId, assignments);
    });

    const fencesByEmployee = new Map();
    // Keyed by ULB too: employee IDs are not guaranteed unique across ULBs.
    const fenceKey = (ulbId, employeeId) => `${ulbId}\u0000${employeeId}`;
    allBeats.forEach(({beat, ulbId}) => {
        const employeeId = String(beat.assignedEmployee?.id || "");
        if (!employeeId) return;
        const key = fenceKey(ulbId, employeeId);
        fencesByEmployee.set(key, [...(fencesByEmployee.get(key) || []), ...(beat.fencePolygons || [])]);
    });
    // Houses listed in each employee's own Beats, for the fallback rule.
    const ownHouseKeys = new Set();
    allBeats.forEach(({beat, ulbId}) => {
        const employeeId = String(beat.assignedEmployee?.id || "");
        (beat.houses || []).forEach((house) => ownHouseKeys.add(`${employeeId}\u0000${ulbId}\u0000${house.houseId}`));
    });
    const zoneCache = new Map();
    const zoneOf = (employeeId, house, ulbId) => {
        const key = `${employeeId}\u0000${ulbId}\u0000${house.houseId}`;
        if (!zoneCache.has(key)) {
            zoneCache.set(key, classifyByFence(house, fencesByEmployee.get(fenceKey(ulbId, employeeId)), limitMeters));
        }
        return zoneCache.get(key);
    };

    const uniqueAlerts = new Map();
    allBeats.forEach(({beat: targetBeat, ulbId: targetUlbId}) => {
        (targetBeat.houses || []).forEach((house) => {
            (house.historyEvents || []).forEach((event) => {
                const employeeId = String(event.scannerUserId || "");
                if (!employeeId || !event.date || event.date < fromDate || event.date > toDate) return;
                const assignments = assignedBeatsByEmployee.get(employeeId) || [];
                if (!assignments.length) return;
                const ownListing = assignments.some((assignment) =>
                    assignment.key === beatKey(targetUlbId, targetBeat.id));
                const {zone, distanceMeters} = zoneOf(employeeId, house, targetUlbId);
                if (zone === "inside" || zone === "near") return;
                if (zone === "unknown" &&
                    (ownListing || ownHouseKeys.has(`${employeeId}\u0000${targetUlbId}\u0000${house.houseId}`))) return;

                const employeeUlbIds = [...new Set(assignments.map((assignment) => assignment.ulbId))];
                const employeeUlbNames = employeeUlbIds.map((id) => ulbNames.get(id) || id).filter(Boolean);
                const alertId = `${event.date}-${employeeId}-${targetUlbId}-${house.houseId}`;
                // A house listed in several Beats raises one alert; the employee's own listing is named last.
                if (uniqueAlerts.has(alertId) && ownListing) return;
                const alert = {
                    id: alertId,
                    date: event.date,
                    houseId: house.houseId,
                    employeeId,
                    employeeName: employeeNames.get(employeeId) || event.scannerName || `Employee ${employeeId}`,
                    employeeUlbName: employeeUlbNames.join(", ") || "Unknown",
                    ulbId: targetUlbId,
                    ulbName: ulbNames.get(targetUlbId) || targetUlbId || "Unknown",
                    beatName: ownListing ? `${targetBeat.beatName} (own list)` : targetBeat.beatName,
                    distanceMeters: zone === "outside" ? Math.round(distanceMeters) : null,
                    rule: zone === "outside" ? "location" : "list",
                };
                uniqueAlerts.set(alert.id, alert);
            });
        });
    });

    return [...uniqueAlerts.values()].sort((a, b) =>
        a.date.localeCompare(b.date) ||
        a.ulbName.localeCompare(b.ulbName) ||
        a.employeeName.localeCompare(b.employeeName) ||
        a.houseId.localeCompare(b.houseId)
    );
}

/**
 * Groups outside-Beat alerts for display: one entry per collection ULB, each listing the
 * employees who collected there and, for every employee, the houses they scanned.
 * The alerts themselves are unchanged; this only arranges them.
 */
export function groupAlertsByUlb(alerts) {
    const ulbs = new Map();
    alerts.forEach((alert) => {
        const ulbName = alert.ulbName || "Unknown";
        // Group by the ULB's ID (names are not guaranteed unique); fall back to the name without an ID.
        const ulbKey = alert.ulbId ? `id:${alert.ulbId}` : `name:${ulbName}`;
        let ulb = ulbs.get(ulbKey);
        if (!ulb) {
            ulb = {ulbKey, ulbId: alert.ulbId || "", ulbName, alerts: [], employees: new Map()};
            ulbs.set(ulbKey, ulb);
        }
        ulb.alerts.push(alert);
        // Employee IDs are only unique within their own ULB, so the key includes it.
        const employeeKey = `${alert.employeeUlbName || ""}\u0000${alert.employeeId}`;
        let employee = ulb.employees.get(employeeKey);
        if (!employee) {
            employee = {
                key: employeeKey,
                employeeId: alert.employeeId,
                employeeName: alert.employeeName,
                employeeUlbName: alert.employeeUlbName,
                alerts: [],
            };
            ulb.employees.set(employeeKey, employee);
        }
        employee.alerts.push(alert);
    });

    const summarize = (items) => {
        const dates = items.map((alert) => alert.date).sort();
        return {
            alertCount: items.length,
            houseCount: new Set(items.map((alert) => alert.houseId)).size,
            beatNames: [...new Set(items.map((alert) => alert.beatName).filter(Boolean))].sort(),
            firstDate: dates[0] || "",
            lastDate: dates.at(-1) || "",
        };
    };

    return [...ulbs.values()]
        .map((ulb) => {
            const employees = [...ulb.employees.values()]
                .map((employee) => ({...employee, ...summarize(employee.alerts)}))
                .sort((a, b) => b.alertCount - a.alertCount || a.employeeName.localeCompare(b.employeeName));
            return {
                ulbKey: ulb.ulbKey,
                ulbId: ulb.ulbId,
                ulbName: ulb.ulbName,
                alerts: ulb.alerts,
                employees,
                ...summarize(ulb.alerts),
            };
        })
        .sort((a, b) => b.alertCount - a.alertCount || a.ulbName.localeCompare(b.ulbName));
}
