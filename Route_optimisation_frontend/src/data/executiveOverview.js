import {beatHasHouseRecords} from "./beatApiData.js";
import {buildScanVerification} from "./scanVerification.js";
import {BEAT_LIMIT_METERS, classifyByFence} from "./beatLocation.js";

// Length of the "last 30 days" window, ending on the selected date.
export const RECENT_WINDOW_DAYS = 30;

function addDays(date, days) {
    const timestamp = Date.parse(`${date}T00:00:00Z`);
    return Number.isFinite(timestamp)
        ? new Date(timestamp + days * 86400000).toISOString().slice(0, 10)
        : null;
}

export function verifierForSources(sources) {
    return buildScanVerification(sources.map((source) => ({
        ulbId: String(source.ulbId || ""),
        beats: source.data?.beats || [],
    })));
}

function beatKey(ulbId, beatId) {
    return `${ulbId}\u0000${beatId}`;
}

function employeeKey(ulbId, employeeId) {
    return `${ulbId}\u0000${employeeId}`;
}

function isValidDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const timestamp = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(timestamp) &&
        new Date(timestamp).toISOString().slice(0, 10) === value;
}

export function getTodayInTimeZone(timeZone, date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({type, value}) => [type, value]));
    return `${values.year}-${values.month}-${values.day}`;
}

export function getExecutiveMonitoringDates(sources) {
    const dates = new Set();
    sources.forEach((source) => {
        (source.data.beats || []).forEach((beat) => {
            (beat.routes || []).forEach((route) => {
                if (route.date) dates.add(route.date);
            });
            (beat.houses || []).forEach((house) => {
                (house.historyEvents || []).forEach((event) => {
                    if (event.date) dates.add(event.date);
                });
            });
        });
    });
    return [...dates].sort();
}

function getScopedSources(sources, ulbSelection) {
    return ulbSelection === "all"
        ? sources
        : sources.filter((source) => String(source.ulbId || "") === String(ulbSelection));
}

export function getExecutiveEmployees(sources, employeeListsByUlb, ulbSelection, ulbs) {
    const employees = new Map();
    Object.entries(employeeListsByUlb).forEach(([ulbId, employeeList]) => {
        if (ulbSelection !== "all" && String(ulbId) !== String(ulbSelection)) return;
        (employeeList.employees || []).forEach((employee) => {
            const id = String(employee.id);
            employees.set(employeeKey(ulbId, id), {
                id,
                ulbId,
                name: employee.name,
            });
        });
    });

    getScopedSources(sources, ulbSelection).forEach((source) => {
        (source.data.beats || []).forEach((beat) => {
            const id = String(beat.assignedEmployee?.id || "");
            if (!id) return;
            const ulbId = String(source.ulbId || "");
            const key = employeeKey(ulbId, id);
            if (!employees.has(key)) {
                employees.set(key, {
                    id,
                    ulbId,
                    name: beat.assignedEmployee.name || `Employee ${id}`,
                });
            }
        });
    });

    const ulbNames = new Map(ulbs.map((ulb) => [String(ulb.id), ulb.name]));
    return [...employees.values()]
        .map((employee) => ({
            ...employee,
            ulbName: ulbNames.get(employee.ulbId) || employee.ulbId,
        }))
        .sort((a, b) =>
            a.name.localeCompare(b.name) ||
            a.ulbName.localeCompare(b.ulbName) ||
            a.id.localeCompare(b.id)
        );
}

export function summarizeExecutiveOverview(
    sources,
    ulbs,
    employeeListsByUlb,
    ulbSelection,
    date,
    selectedEmployee = null,
    {verifier = verifierForSources(sources)} = {},
) {
    const allBeats = getScopedSources(sources, ulbSelection).flatMap((source) =>
        (source.data.beats || []).map((beat) => ({
            beat,
            ulbId: String(source.ulbId || ""),
            source,
        }))
    );
    const beats = selectedEmployee
        ? allBeats.filter(({beat, ulbId}) =>
            String(beat.assignedEmployee?.id || "") === String(selectedEmployee.id) &&
            ulbId === String(selectedEmployee.ulbId)
        )
        : allBeats;
    const ulbNames = new Map(ulbs.map((ulb) => [String(ulb.id), ulb.name]));
    const assignedBeatsByEmployee = new Map();
    const activeEmployees = new Set();
    const employees = new Map(
        getExecutiveEmployees(sources, employeeListsByUlb, ulbSelection, ulbs)
            .filter((employee) => !selectedEmployee ||
                employeeKey(employee.ulbId, employee.id) ===
                    employeeKey(selectedEmployee.ulbId, selectedEmployee.id))
            .map((employee) => [
                employeeKey(employee.ulbId, employee.id),
                employee,
            ]),
    );
    const counts = {inside: 0, outside: 0, other: 0, never: 0};
    const housesByPattern = {inside: [], outside: [], other: [], never: []};
    let totalHouses = 0;
    const ulbNameById = new Map(ulbs.map((ulb) => [String(ulb.id), ulb.name]));

    allBeats.forEach(({beat, ulbId}) => {
        const ownerId = String(beat.assignedEmployee?.id || "");
        if (!ownerId) return;
        const ownerKey = employeeKey(ulbId, ownerId);
        if (!employees.has(ownerKey) && (!selectedEmployee ||
            employeeKey(ulbId, ownerId) ===
                employeeKey(selectedEmployee.ulbId, selectedEmployee.id))) {
            employees.set(ownerKey, {
                id: ownerId,
                ulbId,
                name: beat.assignedEmployee.name || `Employee ${ownerId}`,
            });
        }
        const assignments = assignedBeatsByEmployee.get(ownerId) || [];
        assignments.push({key: beatKey(ulbId, beat.id), ulbId, beatName: beat.beatName});
        assignedBeatsByEmployee.set(ownerId, assignments);
    });

    beats.forEach(({beat, ulbId}) => {
        const ownerId = String(beat.assignedEmployee?.id || "");
        const ownerKey = employeeKey(ulbId, ownerId);
        if (beatHasHouseRecords(beat) && (beat.routes || []).some((route) =>
            route.date === date && route.trackPoints?.length > 0
        )) {
            activeEmployees.add(ownerKey);
        }
    });

    // A house ID listed in several Beats is one house: count it once, and treat every employee
    // whose Beat lists it as an owner.
    const houseKeyOf = (ulbId, beat, house, index) => {
        const id = house.houseId ?? house.house_id;
        return id != null && id !== "" ? `${ulbId}\u0000${id}` : `${ulbId}\u0000${beat.id}\u0000#${index}`;
    };
    const ownersByHouse = new Map();
    allBeats.forEach(({beat, ulbId}) => {
        const ownerId = String(beat.assignedEmployee?.id || "");
        (beat.houses || []).forEach((house, index) => {
            const key = houseKeyOf(ulbId, beat, house, index);
            if (!ownersByHouse.has(key)) ownersByHouse.set(key, new Set());
            if (ownerId) ownersByHouse.get(key).add(ownerId);
        });
    });
    // Each employee's fence, to judge where a collected house lies (see beatLocation.js).
    const fencesByEmployee = new Map();
    allBeats.forEach(({beat, ulbId}) => {
        const key = employeeKey(ulbId, String(beat.assignedEmployee?.id || ""));
        fencesByEmployee.set(key, [...(fencesByEmployee.get(key) || []), ...(beat.fencePolygons || [])]);
    });
    const uniqueHouses = new Map();
    beats.forEach(({beat, ulbId, source}) => {
        (beat.houses || []).forEach((house, index) => {
            const key = houseKeyOf(ulbId, beat, house, index);
            let entry = uniqueHouses.get(key);
            if (!entry) {
                entry = {key, house, ulbId, source, beat, events: new Map()};
                uniqueHouses.set(key, entry);
            }
            (house.historyEvents || []).forEach((event) => {
                entry.events.set(`${event.date}|${event.timestamp || ""}|${event.scannerUserId || ""}`, event);
            });
        });
    });

    const reportStart = beats.map(({beat}) => beat.fromDate).filter(Boolean).sort()[0] || null;
    const windowStart = addDays(date, -(RECENT_WINDOW_DAYS - 1));
    const recentFrom = reportStart && windowStart && reportStart > windowStart ? reportStart : windowStart;
    const today = {collected: 0, verified: 0, unverifiedBulk: 0};
    const recent = {collected: 0, verified: 0};

    uniqueHouses.forEach(({key, house, ulbId, source, beat, events}) => {
        totalHouses += 1;
        const owners = ownersByHouse.get(key) || new Set();
        const relevantEvents = [...events.values()]
            .filter((event) => event.date && event.date <= date && (!recentFrom || event.date >= recentFrom))
            .sort((a, b) =>
                a.date.localeCompare(b.date) ||
                (Date.parse(a.timestamp) || 0) - (Date.parse(b.timestamp) || 0)
            );
        const latestEvent = relevantEvents.at(-1);
        const checks = relevantEvents.map((event) => ({event, ...verifier.check(ulbId, house, event)}));
        const todayChecks = checks.filter(({event}) => event.date === date);
        if (todayChecks.length) {
            today.collected += 1;
            if (todayChecks.some((item) => item.verified)) today.verified += 1;
            else if (todayChecks.every((item) => item.bulk)) today.unverifiedBulk += 1;
        }
        if (checks.length) {
            recent.collected += 1;
            if (checks.some((item) => item.verified)) recent.verified += 1;
        }
        let category;
        if (!latestEvent) {
            counts.never += 1;
            category = "never";
        } else {
            const scannerId = String(latestEvent.scannerUserId || "");
            const scannerAssigned = Boolean(scannerId) && (assignedBeatsByEmployee.get(scannerId) || []).length > 0;
            // Location rule: inside the scanner's fence or within the limit of it is the scanner's
            // Beat; further away is outside. Without a fence or coordinates, use the house lists.
            const {zone} = scannerAssigned
                ? classifyByFence(house, fencesByEmployee.get(employeeKey(ulbId, scannerId)), BEAT_LIMIT_METERS)
                : {zone: "unknown"};
            const insideBeat = zone === "inside" || zone === "near" || (zone === "unknown" && owners.has(scannerId));
            if (scannerAssigned && insideBeat) {
                counts.inside += 1;
                category = "inside";
            } else if (scannerAssigned) {
                counts.outside += 1;
                category = "outside";
            } else {
                counts.other += 1;
                category = "other";
            }
        }
        housesByPattern[category].push({
            houseId: String(house.houseId || "Unknown house"),
            ulbId,
            ulbName: source?.ulbName || ulbNameById.get(ulbId) || ulbId,
            beatName: beat.beatName || `Beat ${beat.id}`,
            scannerId: latestEvent?.scannerUserId ? String(latestEvent.scannerUserId) : "",
            scannerName: latestEvent?.scannerName || "",
            scannedDate: latestEvent?.date || "",
        });
    });
    const listedHouseRows = beats.reduce((total, {beat}) => total + (beat.houses || []).length, 0);

    const totalEmployees = employees.size;
    const activeEmployeeCount = activeEmployees.size;
    const totalCollected = counts.inside + counts.outside + counts.other;
    const employeeStatusList = [...employees.entries()]
        .map(([key, employee]) => ({
            ...employee,
            ulbName: ulbNames.get(employee.ulbId) || employee.ulbId,
            isActive: activeEmployees.has(key),
        }))
        .sort((a, b) =>
            a.name.localeCompare(b.name) ||
            a.ulbName.localeCompare(b.ulbName) ||
            a.id.localeCompare(b.id)
        );
    const coveragePercent = totalHouses
        ? totalCollected * 100 / totalHouses
        : null;
    const collectionPattern = [
        {key: "inside", label: `Collected in own Beat (inside or within ${BEAT_LIMIT_METERS} m)`, count: counts.inside, color: "#16a34a"},
        {key: "outside", label: `Collected outside own Beat (more than ${BEAT_LIMIT_METERS} m)`, count: counts.outside, color: "#f97316"},
        {key: "other", label: "Collected by other / unknown scanner", count: counts.other, color: "#2563eb"},
        {key: "never", label: "No scan recorded", count: counts.never, color: "#dc2626"},
    ].map((item) => ({
        ...item,
        percent: totalHouses ? item.count * 100 / totalHouses : 0,
        houses: housesByPattern[item.key],
    }));

    return {
        ulbName: ulbSelection === "all"
            ? "All ULBs"
            : ulbNames.get(String(ulbSelection)) || "Selected ULB",
        employeeName: selectedEmployee?.name || "All employees",
        date,
        totalEmployees,
        activeEmployees: activeEmployeeCount,
        inactiveEmployees: Math.max(0, totalEmployees - activeEmployeeCount),
        activeEmployeeList: employeeStatusList.filter((employee) => employee.isActive),
        inactiveEmployeeList: employeeStatusList.filter((employee) => !employee.isActive),
        totalHouses,
        // House rows across Beat lists, and houses listed in more than one Beat.
        listedHouseRows,
        sharedHouses: [...uniqueHouses.keys()].filter((key) => (ownersByHouse.get(key)?.size || 0) > 1).length,
        // Collected at least once in the last 30 days (the collection pattern uses the same window).
        collectedHouses: totalCollected,
        coveragePercent,
        collectionPattern,
        today: {
            date,
            collected: today.collected,
            percent: totalHouses ? today.collected * 100 / totalHouses : null,
            verified: today.verified,
            verifiedPercent: today.collected ? today.verified * 100 / today.collected : null,
            unverifiedBulk: today.unverifiedBulk,
        },
        recent: {
            fromDate: recentFrom,
            toDate: date,
            days: recentFrom ? Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${recentFrom}T00:00:00Z`)) / 86400000) + 1 : null,
            collected: recent.collected,
            percent: totalHouses ? recent.collected * 100 / totalHouses : null,
            verified: recent.verified,
            verifiedPercent: recent.collected ? recent.verified * 100 / recent.collected : null,
        },
        verifyDistanceMeters: verifier.distanceMeters,
    };
}

export function averageExecutiveOverview(
    sources,
    ulbs,
    employeeListsByUlb,
    ulbSelection,
    fromDate,
    toDate,
    selectedEmployee = null,
) {
    if (!isValidDate(fromDate) || !isValidDate(toDate) || fromDate > toDate) {
        throw new Error("Choose a valid date range with the start date on or before the end date.");
    }

    const dailySummaries = [];
    const verifier = verifierForSources(sources);
    for (let day = Date.parse(`${fromDate}T00:00:00Z`);
        day <= Date.parse(`${toDate}T00:00:00Z`);
        day += 86400000) {
        const date = new Date(day).toISOString().slice(0, 10);
        dailySummaries.push(summarizeExecutiveOverview(
            sources,
            ulbs,
            employeeListsByUlb,
            ulbSelection,
            date,
            selectedEmployee,
            {verifier},
        ));
    }
    const average = (values) =>
        values.reduce((total, value) => total + value, 0) / dailySummaries.length;
    const latestSummary = dailySummaries.at(-1);
    const averageOf = (pick) => {
        const values = dailySummaries.map(pick).filter((value) => value != null);
        return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
    };
    return {
        ...latestSummary,
        date: `${fromDate} to ${toDate}`,
        averageDays: dailySummaries.length,
        activeEmployees: average(dailySummaries.map((summary) => summary.activeEmployees)),
        inactiveEmployees: average(dailySummaries.map((summary) => summary.inactiveEmployees)),
        totalHouses: average(dailySummaries.map((summary) => summary.totalHouses)),
        collectedHouses: average(dailySummaries.map((summary) => summary.collectedHouses)),
        coveragePercent: latestSummary.coveragePercent == null
            ? null
            : average(dailySummaries.map((summary) => summary.coveragePercent)),
        // Daily averages over the range; "recent" stays the 30 days ending on the range's last day.
        today: {
            ...latestSummary.today,
            date: `${fromDate} to ${toDate}`,
            collected: averageOf((summary) => summary.today.collected),
            percent: averageOf((summary) => summary.today.percent),
            verified: averageOf((summary) => summary.today.verified),
            verifiedPercent: averageOf((summary) => summary.today.verifiedPercent),
            unverifiedBulk: averageOf((summary) => summary.today.unverifiedBulk),
        },
        collectionPattern: latestSummary.collectionPattern.map((item, index) => ({
            ...item,
            count: average(dailySummaries.map((summary) =>
                summary.collectionPattern[index].count
            )),
            percent: average(dailySummaries.map((summary) =>
                summary.collectionPattern[index].percent
            )),
        })),
    };
}
