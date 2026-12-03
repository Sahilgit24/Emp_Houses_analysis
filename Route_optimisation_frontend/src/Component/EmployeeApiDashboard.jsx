import {useEffect, useMemo, useState} from "react";
import {
    analyzeHouseCoverage,
    getReportWindowDays,
    getHighPriorityAttentionHouses,
    getNextCollectionPriorities,
    getWeeklyWindows,
    isEmployeeActiveOnDate,
    summarizeCollectionPatterns,
    summarizeDailyEmployeeReport,
    summarizeWeeklyCoverageTrend,
    WEEKLY_TREND_STABLE_BAND_PP,
    groupHousesByScanGap,
    INTERMEDIATE_MAX_GAP_DAYS,
    REGULAR_MAX_GAP_DAYS,
} from "../data/employeePerformance.js";
import AnalysisHouseMapDialog from "./AnalysisHouseMapDialog.jsx";
import {buildDailyCollectionOverview} from "../data/dailyCollectionOverview.js";
import {BEAT_LIMIT_METERS, collectEmployeeHouseZones, summarizeGpsOutsideBeat} from "../data/beatLocation.js";
import {
    Activity,
    ArrowDownRight,
    ArrowRight,
    ArrowUpRight,
    CalendarDays,
    CalendarCheck,
    CalendarClock,
    CalendarRange,
    CircleAlert,
    CircleCheck,
    Clock3,
    History,
    Home,
    ListChecks,
    MapPinned,
    Percent,
    Radar,
    Repeat,
    TrendingUp,
    UserCheck,
    UsersRound,
    UserX,
} from "lucide-react";
import {Avatar, HeroIcon, MiniBar, SectionIcon, StatIcon} from "./common/Decor.jsx";
import {toneFromTextClass} from "./common/decorTones.js";

const ALL_EMPLOYEES = "all";

function formatNumber(value, digits = 0) {
    return Number(value || 0).toLocaleString(undefined, {maximumFractionDigits: digits});
}

function formatDate(value) {
    if (!value) return "Never";
    return new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
    });
}

function addDays(date, days) {
    if (!date) return null;
    const timestamp = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
    return Number.isFinite(timestamp)
        ? new Date(timestamp + days * 86400000).toISOString().slice(0, 10)
        : null;
}

// "+1.2 pp", "-0.8 pp", or "0.0 pp" for changes that round to zero (never "-0").
function formatSignedPoints(value) {
    if (Math.abs(value) < 0.05) return "0.0 pp";
    return `${value > 0 ? "+" : "-"}${formatNumber(Math.abs(value), 1)} pp`;
}

function formatShortDate(value) {
    return formatDate(value).replace(/\s\d{4}$/, "");
}

/** Vertical bars of weekly coverage; the latest week is highlighted, the dashed line is the earlier-weeks average. */
function WeeklyCoverageBars({weeks, earlierAverage}) {
    return (
        <div
            className="week-bars"
            style={{"--week-count": weeks.length, "--avg": Number.isFinite(earlierAverage) ? earlierAverage : 0}}
        >
            {Number.isFinite(earlierAverage) && (
                <span className="week-avg-line" aria-hidden="true">
                    <span>Avg {formatNumber(earlierAverage, 1)}%</span>
                </span>
            )}
            {weeks.map((week, index) => {
                const latest = index === weeks.length - 1;
                const measured = Number.isFinite(week.percent);
                return (
                    <div key={week.fromDate} className={`week-bar ${latest ? "is-latest" : ""}`}>
                        <span className="week-bar-value">{measured ? `${formatNumber(week.percent, 1)}%` : "—"}</span>
                        <div className="week-bar-track">
                            <span
                                className={`tone-${latest ? "teal" : "blue"}`}
                                style={{height: `${measured ? Math.max(1.5, Math.min(100, week.percent)) : 0}%`}}
                            />
                        </div>
                        <span className="week-bar-label">Week {index + 1}{latest ? " · latest" : ""}</span>
                        <span className="week-bar-dates">{formatShortDate(week.fromDate)} – {formatShortDate(week.toDate)}</span>
                    </div>
                );
            })}
        </div>
    );
}

/** Horizontal bars comparing two values that are already shown on the page. */
function ComparisonBars({rows, max}) {
    const scale = Math.max(1, max ?? Math.max(0, ...rows.map((row) => Number(row.value) || 0)));
    return (
        <div className="flex flex-col gap-3">
            {rows.map((row) => {
                const available = row.value != null && Number.isFinite(Number(row.value));
                const width = available ? Math.max(1.5, Math.min(100, Number(row.value) / scale * 100)) : 100;
                return (
                    <div key={row.key} className="compare-row">
                        <div className="compare-label">
                            <span className="truncate font-semibold text-slate-800">{row.label}</span>
                            {row.badge}
                        </div>
                        <div className={`compare-track ${available ? "" : "is-unavailable"}`}>
                            {available && <span className={`tone-${row.tone}`} style={{width: `${width}%`}}/>}
                        </div>
                        <span className={`compare-value ${available ? "" : "text-slate-400"}`}>{row.display}</span>
                    </div>
                );
            })}
        </div>
    );
}

/** Up / down / flat badge for a change that is already calculated. */
function DeltaBadge({value, children}) {
    const tone = value == null ? "slate" : value > 0 ? "emerald" : value < 0 ? "amber" : "slate";
    const Icon = value == null || value === 0 ? ArrowRight : value > 0 ? ArrowUpRight : ArrowDownRight;
    return (
        <span className={`delta-badge tone-${tone}`}>
            <Icon aria-hidden="true"/>
            {children}
        </span>
    );
}

/** One collection-pattern finding: icon, headline number, share of Beat houses, original sentence. */
function PatternTile({icon: Icon, tone, title, value, share, total, className = "", onClick, children}) {
    const content = (
        <>
            <div className="flex items-start gap-3">
                <span className="stat-icon" aria-hidden="true"><Icon/></span>
                <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900">{title}</p>
                    {value != null && <p className="pattern-value">{value}</p>}
                </div>
            </div>
            {share != null && <MiniBar value={share} total={total} tone={tone}/>}
            <p className="mt-2 text-sm leading-5 text-slate-600">{children}</p>
        </>
    );
    return (
        <li className={`pattern-tile tone-${tone} ${className}`} style={onClick ? {padding: 0} : undefined}>
            {onClick ? (
                <button
                    type="button"
                    onClick={onClick}
                    className="block h-full w-full rounded-[inherit] p-4 text-left transition hover:bg-slate-50 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
                >
                    {content}
                </button>
            ) : content}
        </li>
    );
}

// Corner icon for each card, chosen from the card's existing label.
const CARD_ICONS = [
    [/^Employees in ULB/, UsersRound],
    [/^Active on/, UserCheck],
    [/^No activity/, UserX],
    [/^Report pending/, Clock3],
    [/^Total Houses/, Home],
    [/^Collected by Me/, CircleCheck],
    [/^Collected by Other/, UsersRound],
    [/^Not (Collected|Scanned)/, CircleAlert],
    [/Coverage$/, Percent],
    [/^Attendance/, CalendarCheck],
    [/^Yesterday/, CalendarClock],
    [/^Houses collected/, Home],
    [/^Change vs/, TrendingUp],
    [/^Latest week/, CalendarRange],
    [/^Earlier weeks/, History],
    [/^Coverage change/, TrendingUp],
    [/^Direction/, ArrowUpRight],
];

function cardIconFor(label) {
    return CARD_ICONS.find(([pattern]) => pattern.test(String(label)))?.[1] || Activity;
}

function Card({label, value, detail, tone = "text-slate-900", onClick, barValue, barTotal}) {
    const accent = toneFromTextClass(tone);
    const content = (
        <>
            <div className="stat-card-head w-full">
                <p className="min-h-8 text-xs font-semibold uppercase leading-4 tracking-wide text-slate-500">{label}</p>
                <StatIcon icon={cardIconFor(label)} tone={accent}/>
            </div>
            <p className={`text-2xl font-bold ${tone}`}>{value}</p>
            {detail && <p className="mt-1 text-xs text-slate-500">{detail}</p>}
            <span className="block w-full"><MiniBar value={barValue} total={barTotal} tone={accent}/></span>
        </>
    );

    if (onClick) {
        return (
            <button
                type="button"
                onClick={onClick}
                className={`stat-card tone-${accent} flex h-full w-full flex-col items-start justify-start rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-green-300 hover:bg-green-50/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-600`}
            >
                {content}
            </button>
        );
    }

    return (
        <article className={`stat-card tone-${accent} h-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm`}>
            {content}
        </article>
    );
}

function sortHouseDetails(details, category, assignedEmployeeId = "", scannerId = "") {
    const firstTimestamp = (detail) => {
        const candidates = [];
        if (category !== "other") {
            (detail.assignedCollectionDates || []).forEach((date) => {
                candidates.push(Date.parse(`${date}T00:00:00Z`));
            });
        }
        (detail.otherEmployeeCollectionRecords || []).forEach((record) => {
            if (!scannerId || String(record.scannerId || record.scannerName || "") === String(scannerId)) {
                candidates.push(record.timestamp);
            }
        });
        (detail.house.historyEvents || []).forEach((event) => {
            if (category === "own" && String(event.scannerUserId || "") !== String(assignedEmployeeId)) return;
            if (scannerId && String(event.scannerUserId || event.scannerName || "") !== String(scannerId)) return;
            candidates.push(Date.parse(event.timestamp || `${event.date}T00:00:00Z`));
        });
        const valid = candidates.filter(Number.isFinite);
        return valid.length ? Math.min(...valid) : Number.POSITIVE_INFINITY;
    };

    return [...details].sort((a, b) =>
        firstTimestamp(a) - firstTimestamp(b) ||
        a.house.houseId.localeCompare(b.house.houseId)
    );
}

function toHouseMapRows(details, statusLabel, markerStatus) {
    return details.map((detail) => ({
        house: detail.house,
        statusLabel: statusLabel || ({
            own: "Collected by assigned employee",
            other: "Collected by another employee",
            remaining: "Not collected in this period",
        }[detail.collectionCategory] || detail.status || "House in this Beat"),
        lastScannedDate: detail.lastRecordedDate || null,
        scannerName: detail.latestScannerName || null,
        beatName: detail.latestScannerBeatName || null,
        detailText: detail.attentionReason || null,
        currentGapDays: detail.currentGapDays,
        typicalIntervalDays: detail.typicalIntervalDays,
        markerStatus: markerStatus || ({
            own: "own",
            other: "other",
            remaining: "remaining",
        }[detail.collectionCategory] || "own"),
    }));
}

function EmptyRow({columns, children}) {
    return <tr><td colSpan={columns} className="p-6 text-center text-slate-500">{children}</td></tr>;
}

function EmployeeAnalysisFilters({
    employeeOptions,
    selectedEmployeeId,
    onSelectedEmployeeIdChange,
    isLoading,
}) {
    return (
        <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm font-medium text-slate-700">
                Employee
                <select
                    value={selectedEmployeeId}
                    onChange={(event) => onSelectedEmployeeIdChange(event.target.value)}
                    className="min-w-52 rounded border border-slate-300 bg-white p-2 disabled:bg-slate-100"
                >
                    <option value={ALL_EMPLOYEES}>
                        All employees{employeeOptions.length ? ` (${employeeOptions.length})` : ""}
                    </option>
                    {employeeOptions.map((employee) => (
                        <option
                            key={employee.id}
                            value={employee.id}
                            style={{color: employee.isActiveToday ? "#15803d" : employee.isReportLoaded ? "#475569" : "#b45309"}}
                        >
                            {employee.isActiveToday ? "●" : employee.isReportLoaded ? "○" : "◌"} {employee.name} · {employee.id} · {employee.activityStatus}{employee.boundaryIssues.length ? " · Invalid Beat boundary" : ""}{employee.isInactive ? " · Account inactive" : ""}
                        </option>
                    ))}
                </select>
                <span className="text-xs text-slate-500">
                    Green dot = active on the selected date. {isLoading ? "Reports are still loading." : "Activity requires GPS points and house records."}
                </span>
            </label>
        </div>
    );
}

export default function EmployeeApiDashboard({
    beatData,
    employeeList,
    dateSelection = "live",
    appliedRange = null,
    availableDates = [],
    loadedEmployeeIds = [],
    isLoading = false,
    isActive = false,
}) {
    const beats = useMemo(() => beatData?.beats || [], [beatData]);
    const [selectedEmployeeId, setSelectedEmployeeId] = useState(ALL_EMPLOYEES);
    const [houseMapDialog, setHouseMapDialog] = useState(null);

    const activityDate = appliedRange?.toDate ||
        (dateSelection === "live" ? availableDates.at(-1) || null : dateSelection || availableDates.at(-1) || null);
    const beatsByEmployee = useMemo(() => {
        const byEmployee = new Map();
        beats.forEach((item) => {
            const id = String(item.assignedEmployee?.id || item.beatUserId || "");
            if (!id) return;
            const assignedBeats = byEmployee.get(id) || [];
            assignedBeats.push(item);
            byEmployee.set(id, assignedBeats);
        });
        return byEmployee;
    }, [beats]);
    const loadedEmployeeIdSet = useMemo(
        () => new Set(loadedEmployeeIds.map(String)),
        [loadedEmployeeIds],
    );
    const employeeOptions = useMemo(() => {
        const source = employeeList?.employees || beats.map((item) => ({
            id: String(item.assignedEmployee.id),
            name: item.assignedEmployee.name,
        }));
        const uniqueEmployees = [...new Map(source.map((employee) => [String(employee.id), {
            id: String(employee.id),
            name: employee.name,
            isInactive: employee.isInactive,
            hasBeat: employee.hasBeat,
        }])).values()].sort((a, b) => a.name.localeCompare(b.name));
        return uniqueEmployees.map((employee) => {
            const assignedBeats = beatsByEmployee.get(employee.id) || [];
            const isReportLoaded = loadedEmployeeIdSet.has(employee.id) ||
                (!loadedEmployeeIds.length && assignedBeats.length > 0);
            const isActiveToday = isEmployeeActiveOnDate(assignedBeats, employee.id, activityDate);
            return {
                ...employee,
                isReportLoaded,
                isActiveToday,
                activityStatus: isActiveToday
                    ? "Active today"
                    : employee.hasBeat === false && !isReportLoaded
                        ? "No Beat assigned"
                    : isLoading && !isReportLoaded
                        ? "Report loading"
                        : !activityDate
                        ? "Date unavailable"
                        : isReportLoaded
                            ? "No activity today"
                            : "Report unavailable",
                beatNames: [...new Set(assignedBeats.map((item) => item.beatName).filter(Boolean))],
                boundaryIssues: assignedBeats.flatMap((item) => item.geofenceIssues || []),
                houseCount: assignedBeats.reduce((total, item) => total + (item.houses || []).length, 0),
                gpsPointCount: assignedBeats.reduce((total, item) =>
                    total + (item.routes || [])
                        .filter((route) => route.date === activityDate)
                        .reduce((count, route) => count + (route.trackPoints?.length || 0), 0),
                0),
            };
        });
    }, [activityDate, beats, beatsByEmployee, employeeList, isLoading, loadedEmployeeIdSet, loadedEmployeeIds.length]);
    useEffect(() => {
        if (selectedEmployeeId !== ALL_EMPLOYEES &&
            !employeeOptions.some((employee) => employee.id === selectedEmployeeId)) {
            setSelectedEmployeeId(ALL_EMPLOYEES);
        }
    }, [employeeOptions, selectedEmployeeId]);
    useEffect(() => {
        if (isActive) setSelectedEmployeeId(ALL_EMPLOYEES);
    }, [isActive]);

    const activeEmployeeCount = employeeOptions.filter((employee) => employee.isActiveToday).length;
    const inactiveEmployeeCount = employeeOptions.filter((employee) =>
        Boolean(activityDate) && employee.isReportLoaded && !employee.isActiveToday
    ).length;
    const unavailableEmployeeCount = employeeOptions.length - activeEmployeeCount - inactiveEmployeeCount;
    const allEmployeeReportDate = appliedRange
        ? `${appliedRange.fromDate} to ${appliedRange.toDate}`
        : activityDate || "Date unavailable";

    const beat = beats.find((item) =>
        String(item.assignedEmployee.id) === selectedEmployeeId
    ) || null;
    const analysisDateOptions = useMemo(() => {
        if (!beat) return [];
        const dates = new Set();
        (beat.routes || []).forEach((route) => dates.add(route.date));
        (beat.houses || []).forEach((house) => {
            (house.history?.collectionDates || []).forEach((date) => dates.add(date));
            if (house.scanningDate) dates.add(house.scanningDate.slice(0, 10));
        });
        if (beat.toDate) dates.add(beat.toDate);
        return [...dates]
            .filter((date) =>
                (!beat.fromDate || date >= beat.fromDate) &&
                (!beat.toDate || date <= beat.toDate)
            )
            .sort();
    }, [beat]);
    const routes = useMemo(() => (beat?.routes || []).filter((route) =>
        (!beat?.fromDate || route.date >= beat.fromDate) &&
        (!beat?.toDate || route.date <= beat.toDate)
    ), [beat]);
    const effectiveEndDate = appliedRange?.toDate || (dateSelection === "live"
        ? analysisDateOptions.at(-1) || beat?.toDate || null
        : dateSelection || analysisDateOptions.at(-1) || beat?.toDate || null);
    const rollingStartDate = addDays(effectiveEndDate, -29);
    const dataStartDate = beat?.fromDate || analysisDateOptions[0] || effectiveEndDate;
    const selectedPeriodStart = appliedRange?.fromDate || rollingStartDate;
    const effectiveStartDate = selectedPeriodStart && dataStartDate > selectedPeriodStart
        ? dataStartDate
        : selectedPeriodStart || dataStartDate;
    const analysisRoutes = useMemo(() => routes.filter((route) =>
        (!effectiveStartDate || route.date >= effectiveStartDate) &&
        (!effectiveEndDate || route.date <= effectiveEndDate)
    ), [effectiveEndDate, effectiveStartDate, routes]);
    const reportWindowDays = getReportWindowDays(effectiveStartDate, effectiveEndDate);
    const reportWindowLabel = reportWindowDays == null
        ? "available reporting period"
        : `${formatNumber(reportWindowDays)}-day reporting period`;
    const otherBeats = useMemo(() => beats.filter((item) => item.id !== beat?.id), [beats, beat?.id]);
    const houseCoverage = useMemo(
        () => analyzeHouseCoverage(
            beat?.houses || [],
            analysisRoutes,
            effectiveStartDate,
            effectiveEndDate,
            beat?.assignedEmployee,
            otherBeats,
        ),
        [analysisRoutes, beat, effectiveEndDate, effectiveStartDate, otherBeats],
    );
    const selectedDateCoverage = useMemo(
        () => beat && effectiveEndDate
            ? analyzeHouseCoverage(
                beat.houses,
                [],
                effectiveEndDate,
                effectiveEndDate,
                beat.assignedEmployee,
            )
            : null,
        [beat, effectiveEndDate],
    );
    const dailyOverview = useMemo(
        () => beat && effectiveStartDate && effectiveEndDate
            ? buildDailyCollectionOverview(beat.houses, routes, beat.assignedEmployee.id, effectiveStartDate, effectiveEndDate)
            : null,
        [beat, effectiveEndDate, effectiveStartDate, routes],
    );
    const selectedDay = dailyOverview?.days.find((day) => day.date === effectiveEndDate) || null;
    // Coverage for each full 7-day week of the selected period, oldest first.
    const weeklyCoverage = useMemo(() => {
        if (!beat || !effectiveStartDate || !effectiveEndDate) return [];
        const totalHouseCount = beat.houses.length;
        return getWeeklyWindows(effectiveStartDate, effectiveEndDate).map((week) => {
            const weekRoutes = (beat.routes || []).filter((route) =>
                route.date >= week.fromDate && route.date <= week.toDate
            );
            const coverage = analyzeHouseCoverage(
                beat.houses,
                weekRoutes,
                week.fromDate,
                week.toDate,
                beat.assignedEmployee,
                otherBeats,
            );
            return {
                ...week,
                percent: totalHouseCount > 0 ? coverage.collectedAtLeastOnce * 100 / totalHouseCount : null,
            };
        });
    }, [beat, effectiveEndDate, effectiveStartDate, otherBeats]);
    const weeklyTrend = useMemo(() => summarizeWeeklyCoverageTrend(weeklyCoverage), [weeklyCoverage]);
    // Houses this employee scanned (in any Beat's list), by where they lie relative to his fence:
    // within BEAT_LIMIT_METERS is his Beat; further away is collected outside the Beat.
    const beatZones = useMemo(
        () => beat
            ? collectEmployeeHouseZones(beats, beat.assignedEmployee.id, {
                fromDate: effectiveStartDate,
                toDate: effectiveEndDate,
                fencePolygons: beat.fencePolygons,
            })
            : null,
        [beat, beats, effectiveEndDate, effectiveStartDate],
    );
    const outsideBeatAnalysis = useMemo(() => {
        const byBeat = new Map();
        (beatZones?.outside || []).forEach((item) => {
            const listing = item.listedIn.find((entry) => entry.beatId !== beat?.id) || item.listedIn[0];
            const key = item.inOwnList && item.listedIn.length === 1 ? "own" : listing.beatId;
            const name = key === "own" ? "My Beat list (house lies outside the fence)" : listing.beatName;
            if (!byBeat.has(key)) byBeat.set(key, {beatId: key, beatName: name, items: []});
            byBeat.get(key).items.push(item);
        });
        return {
            totalHouses: beatZones?.outside.length || 0,
            nearHouses: beatZones?.near.length || 0,
            unknownHouses: beatZones?.unknown.length || 0,
            byBeat: [...byBeat.values()]
                .map((group) => ({...group, count: group.items.length}))
                .sort((a, b) => b.count - a.count),
        };
    }, [beat?.id, beatZones]);
    const gpsOutsideBeat = useMemo(
        () => beat && effectiveEndDate ? summarizeGpsOutsideBeat(beat.routes, beat.fencePolygons, effectiveEndDate) : null,
        [beat, effectiveEndDate],
    );
    const historicalRoutes = useMemo(
        () => (beat?.routes || []).filter((route) =>
            !effectiveEndDate || route.date <= effectiveEndDate
        ),
        [beat, effectiveEndDate],
    );
    const historicalHouseCoverage = useMemo(
        () => analyzeHouseCoverage(
            beat?.houses || [],
            historicalRoutes,
            null,
            effectiveEndDate,
            beat?.assignedEmployee,
            otherBeats,
        ),
        [beat, effectiveEndDate, historicalRoutes, otherBeats],
    );
    const dailyEmployeeReport = useMemo(
        () => summarizeDailyEmployeeReport(historicalHouseCoverage, historicalRoutes, effectiveEndDate),
        [effectiveEndDate, historicalHouseCoverage, historicalRoutes],
    );
    const nextCollectionPriorities = useMemo(
        () => getNextCollectionPriorities(
            historicalHouseCoverage,
            effectiveEndDate,
        ),
        [effectiveEndDate, historicalHouseCoverage],
    );
    const highPriorityHouses = useMemo(
        () => getHighPriorityAttentionHouses(nextCollectionPriorities),
        [nextCollectionPriorities],
    );
    const noScanHistoryHouses = useMemo(
        () => historicalHouseCoverage.details
            .filter((detail) => !detail.collectionDates.length)
            .sort((a, b) => a.house.houseId.localeCompare(b.house.houseId)),
        [historicalHouseCoverage],
    );
    const housesOverdueUpToWeek = useMemo(
        () => historicalHouseCoverage.details
            .filter((detail) =>
                detail.status === "Overdue" &&
                detail.currentGapDays != null &&
                detail.typicalIntervalDays != null &&
                detail.currentGapDays - detail.typicalIntervalDays * 1.5 <= 7
            )
            .sort((a, b) =>
                ((a.currentGapDays ?? 0) - (a.typicalIntervalDays ?? 0) * 1.5) -
                    ((b.currentGapDays ?? 0) - (b.typicalIntervalDays ?? 0) * 1.5) ||
                a.house.houseId.localeCompare(b.house.houseId)
            ),
        [historicalHouseCoverage],
    );
    const noScanHistoryCount = noScanHistoryHouses.length;
    const collectionPatterns = useMemo(
        () => summarizeCollectionPatterns(historicalHouseCoverage),
        [historicalHouseCoverage],
    );
    const scanGapStartDate = beat?.fromDate || effectiveStartDate;
    const scanGapGroups = useMemo(
        () => groupHousesByScanGap(historicalHouseCoverage.details, scanGapStartDate, effectiveEndDate),
        [effectiveEndDate, historicalHouseCoverage, scanGapStartDate],
    );
    const attentionCounts = useMemo(() => {
        const counts = {regular: 0, lowFrequency: 0, needsAttention: 0, overdue: 0, withHistory: 0};
        historicalHouseCoverage.details.forEach((detail) => {
            if (detail.collectionDays) counts.withHistory += 1;
            if (detail.status === "Regular") counts.regular += 1;
            else if (detail.status === "Low Frequency") counts.lowFrequency += 1;
            else if (detail.status === "Needs Attention") counts.needsAttention += 1;
            else if (detail.status === "Overdue") counts.overdue += 1;
        });
        return counts;
    }, [historicalHouseCoverage]);

    const otherEmployeeGroups = useMemo(() => {
        const employees = new Map();
        houseCoverage.details.forEach((detail) => {
            detail.otherEmployeeCollectionRecords.forEach((record) => {
                const employeeKey = record.scannerId || record.scannerName;
                if (!employeeKey) return;
                const group = employees.get(employeeKey) || {
                    employeeKey,
                    employeeName: record.scannerName || `Employee ${record.scannerId}`,
                    houses: new Map(),
                };
                group.houses.set(detail.house.houseId, detail);
                employees.set(employeeKey, group);
            });
        });
        return [...employees.values()]
            .map((group) => ({
                ...group,
                houses: sortHouseDetails([...group.houses.values()], "other", "", group.employeeKey),
            }))
            .sort((a, b) => a.employeeName.localeCompare(b.employeeName));
    }, [houseCoverage]);
    const otherEmployeeHouseDetails = useMemo(
        () => sortHouseDetails(
            [...new Map(otherEmployeeGroups.flatMap((group) =>
                group.houses.map((detail) => [detail.house.houseId, detail])
            )).values()],
            "other", beat?.assignedEmployee?.id,
        ),
        [beat?.assignedEmployee?.id, otherEmployeeGroups],
    );

    const ownCount = houseCoverage.assignedEmployeeCollected;
    const otherCount = houseCoverage.otherEmployeeCollected;
    const remainingCount = houseCoverage.remainingWithoutHistory;
    const totalHouses = beat?.houses.length || 0;
    const reportTotalHouses = beat?.reportedTotalHouses ?? totalHouses;
    const reportScannedHouses = beat?.totalScannedHouses ??
        houseCoverage.assignedEmployeeCollected + houseCoverage.otherEmployeeCollected;
    const reportNotScannedHouses = beat?.totalNotScannedHouses ??
        houseCoverage.remainingWithoutHistory;
    const dailyHouseCountChange = dailyEmployeeReport?.houseCountChange ?? 0;
    const beatCoveragePercent = totalHouses
        ? (ownCount + otherCount) * 100 / totalHouses
        : null;
    const ownCoveragePercent = totalHouses ? ownCount * 100 / totalHouses : null;
    const regularRate = attentionCounts.withHistory
        ? attentionCounts.regular * 100 / attentionCounts.withHistory
        : null;
    const openHouseMap = (title, description, houses, geofencePolygons = beat.fencePolygons) => {
        setHouseMapDialog({title, description, houses, geofencePolygons});
    };
    const collectionHouseDetails = (coverage, category) => sortHouseDetails(
        coverage.details.filter((detail) => category === "all" ||
            (category === "own" && detail.collectionCategory === "own") ||
            (category === "other" && detail.collectionCategory === "other") ||
            (category === "remaining" && detail.collectionCategory === "remaining")),
        category, beat.assignedEmployee.id,
    );
    const openScanGapMap = (group) => {
        const config = {
            regular: ["Scanned regularly", "own", `never more than ${REGULAR_MAX_GAP_DAYS} days between scans`],
            intermediate: ["Intermediate gap", "attention", `longest gap between scans of ${REGULAR_MAX_GAP_DAYS + 1} to ${INTERMEDIATE_MAX_GAP_DAYS} days`],
            long: ["Long gap", "remaining", `went more than ${INTERMEDIATE_MAX_GAP_DAYS} days without a scan at least once`],
            notScanned: ["Never scanned", "remaining", "no scan in this period"],
        }[group];
        const [label, markerStatus, rule] = config;
        const details = scanGapGroups[group].slice().sort((a, b) =>
            (b.longestGapDays ?? 0) - (a.longestGapDays ?? 0) ||
            String(a.house.houseId).localeCompare(String(b.house.houseId)));
        openHouseMap(
            `${label} (${formatNumber(details.length)})`,
            `Houses in ${beat.beatName} that ${rule}, from ${formatDate(scanGapStartDate)} to ${formatDate(effectiveEndDate)}. Select a house to highlight it on the map and view its details.`,
            details.map((detail) => ({
                ...toHouseMapRows([detail], label, markerStatus)[0],
                detailText: group === "notScanned"
                    ? "No scan in this period"
                    : `Longest gap: ${formatNumber(detail.longestGapDays)} days · scanned on ${formatNumber(detail.collectionDays)} days`,
            })),
        );
    };
    const openCoverageMap = (coverage, category, label, periodLabel) => {
        const details = collectionHouseDetails(coverage, category);
        const statusLabel = category === "own"
            ? "Collected by assigned employee"
            : category === "other"
                ? "Collected by another employee"
                : category === "remaining"
                    ? "Not collected in this period"
                    : null;
        openHouseMap(
            `${label} (${formatNumber(details.length)})`,
            `${periodLabel} Select a house to highlight it on the map and view its details.`,
            toHouseMapRows(details, statusLabel, category === "all" ? "own" : category),
        );
    };
    const zoneMapRows = (items, statusLabel, markerStatus) => items.map((item) => ({
        house: item.house,
        statusLabel,
        lastScannedDate: item.dates.at(-1) || null,
        scannerName: beat.assignedEmployee.name,
        beatName: item.listedIn.map((entry) => entry.beatName).join(", "),
        detailText: `${formatNumber(item.distanceMeters)} m outside ${beat.beatName} · collected on ${formatNumber(item.dates.length)} day(s)`,
        markerStatus,
    }));
    const outsideBeatMapRows = (group) => zoneMapRows(group.items, `Collected outside ${beat.beatName}`, "remaining");

    if (selectedEmployeeId === ALL_EMPLOYEES) {
        return (
            <div className="h-full overflow-y-auto bg-slate-50 p-4">
                <div className="mx-auto flex max-w-7xl flex-col gap-4">
                    <header className="page-hero page-hero-violet">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="page-hero-row">
                                <HeroIcon icon={UsersRound} tone="violet"/>
                                <div className="page-hero-text">
                                <h1 className="text-2xl font-bold text-slate-900">Employee Analysis</h1>
                                <p className="mt-1 text-sm text-slate-600">
                                    Daily activity across employees in the ULB selected in shared Filters.
                                </p>
                                </div>
                            </div>
                            <EmployeeAnalysisFilters
                                employeeOptions={employeeOptions}
                                selectedEmployeeId={selectedEmployeeId}
                                onSelectedEmployeeIdChange={setSelectedEmployeeId}
                                isLoading={isLoading}
                            />
                        </div>
                        <p className="mt-3 text-xs text-slate-500">
                            Activity date: {allEmployeeReportDate}
                            {appliedRange ? " · Status indicators use the range end date." : ""}
                        </p>
                    </header>

                    <section aria-label="All employee daily activity" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        <Card label="Employees in ULB" value={formatNumber(employeeOptions.length)} />
                        <Card label="Active on selected date" value={formatNumber(activeEmployeeCount)} tone="text-green-700" barValue={activeEmployeeCount} barTotal={employeeOptions.length} />
                        <Card label="No activity on selected date" value={formatNumber(inactiveEmployeeCount)} tone="text-slate-700" barValue={inactiveEmployeeCount} barTotal={employeeOptions.length} />
                        <Card
                            label="Report pending / unavailable"
                            value={formatNumber(unavailableEmployeeCount)}
                            detail="Not counted as inactive"
                            tone="text-amber-700"
                        />
                    </section>

                    <section aria-labelledby="employee-activity-list-heading" className="overflow-hidden rounded-xl bg-white shadow-sm">
                        <div className="p-4">
                            <h2 id="employee-activity-list-heading" className="section-heading font-semibold text-slate-900"><SectionIcon icon={Activity} tone="blue"/>All employees</h2>
                            <p className="mt-1 text-sm text-slate-600">
                                Select an employee in the dropdown for their full collection and house analysis.
                            </p>
                        </div>
                        <div className="max-h-[34rem] overflow-auto">
                            <table className="w-full min-w-[680px] text-left text-sm">
                                <thead className="sticky top-0 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                                    <tr>
                                        <th scope="col" className="p-3">Employee</th>
                                        <th scope="col" className="p-3">Assigned Beat</th>
                                        <th scope="col" className="p-3">Houses</th>
                                        <th scope="col" className="p-3">GPS points</th>
                                        <th scope="col" className="p-3">Activity</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {employeeOptions.map((employee) => {
                                        const statusClass = employee.isActiveToday
                                            ? "text-green-700"
                                            : employee.isReportLoaded
                                                ? "text-slate-600"
                                                : "text-amber-700";
                                        return (
                                            <tr key={employee.id} className="border-t border-slate-100">
                                                <th scope="row" className="p-3 font-medium text-slate-800">
                                                    <span className="person-cell">
                                                        <Avatar name={employee.name}/>
                                                        <span>
                                                            {employee.name}
                                                            <span className="ml-2 text-xs font-normal text-slate-500">ID: {employee.id}</span>
                                                        </span>
                                                    </span>
                                                </th>
                                                <td className="p-3 text-slate-600">
                                                    {employee.beatNames.length ? employee.beatNames.join(", ") : "No Beat report"}
                                                </td>
                                                <td className="p-3 tabular-nums text-slate-600">{formatNumber(employee.houseCount)}</td>
                                                <td className="p-3 tabular-nums text-slate-600">{formatNumber(employee.gpsPointCount)}</td>
                                                <td className={`p-3 font-medium ${statusClass}`}>
                                                    <span className={`status-pill tone-${employee.isActiveToday ? "emerald" : employee.isReportLoaded ? "slate" : "amber"}`}>
                                                        {employee.activityStatus}
                                                    </span>
                                                    {employee.boundaryIssues.length > 0 && (
                                                        <span
                                                            className="status-pill tone-amber ml-1"
                                                            title={`${employee.boundaryIssues.join(". ")}. The invalid part was ignored.`}
                                                        >
                                                            Invalid Beat boundary
                                                        </span>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                    {!employeeOptions.length && (
                                        <EmptyRow columns={5}>
                                            {!employeeList
                                                ? isLoading
                                                    ? "Loading the selected ULB's employee list and reports…"
                                                    : "Select a ULB above to load employee data."
                                                : "The selected ULB has no employees in the employee API response."}
                                        </EmptyRow>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </section>
                </div>
            </div>
        );
    }

    if (!selectedEmployeeId) {
        return (
            <div className="h-full overflow-y-auto bg-slate-50 p-4">
                <section className="page-hero page-hero-violet mx-auto flex max-w-7xl flex-col gap-4">
                    <div className="page-hero-row">
                        <HeroIcon icon={UsersRound} tone="violet"/>
                        <div className="page-hero-text">
                        <h1 className="text-2xl font-bold text-slate-900">Employee Analysis</h1>
                        <p className="mt-1 text-sm text-slate-600">Choose an employee from the ULB selected above.</p>
                        </div>
                    </div>
                    <EmployeeAnalysisFilters
                        employeeOptions={employeeOptions}
                        selectedEmployeeId={selectedEmployeeId}
                        onSelectedEmployeeIdChange={setSelectedEmployeeId}
                        isLoading={isLoading}
                    />
                    <p role="status" className="rounded border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                        {!employeeList
                            ? "Select a ULB above to load its employee data."
                            : !employeeOptions.length
                                ? "The selected ULB has no employees in the employee API response."
                                : "Select an employee to view their analysis."}
                    </p>
                </section>
            </div>
        );
    }

    if (!beat) {
        return (
            <div className="h-full overflow-y-auto bg-slate-50 p-4">
                <section className="page-hero page-hero-violet mx-auto flex max-w-7xl flex-col gap-4">
                    <div className="page-hero-row">
                        <HeroIcon icon={UsersRound} tone="violet"/>
                        <div className="page-hero-text">
                        <h1 className="text-2xl font-bold text-slate-900">Employee Analysis</h1>
                        <p className="mt-1 text-sm text-slate-600">Choose an employee with a loaded report.</p>
                        </div>
                    </div>
                    <EmployeeAnalysisFilters
                        employeeOptions={employeeOptions}
                        selectedEmployeeId={selectedEmployeeId}
                        onSelectedEmployeeIdChange={setSelectedEmployeeId}
                        isLoading={isLoading}
                    />
                    <p role="status" className="rounded border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                        No report data is available for this employee. Check the API loading status above and retry if needed.
                    </p>
                </section>
            </div>
        );
    }

    return (
        <div className="h-full overflow-y-auto bg-slate-50 p-4">
            <div className="mx-auto flex w-full max-w-7xl flex-col gap-4">
                <header className="page-hero page-hero-violet">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="page-hero-row">
                            <HeroIcon icon={UsersRound} tone="violet"/>
                            <div className="page-hero-text">
                            <h1 className="text-2xl font-bold text-slate-900">Employee Analysis</h1>
                            <p className="mt-1 text-sm text-slate-600">
                                House coverage and collection regularity for {beat.assignedEmployee.name}.
                            </p>
                            </div>
                        </div>
                        <EmployeeAnalysisFilters
                            employeeOptions={employeeOptions}
                            selectedEmployeeId={selectedEmployeeId}
                            onSelectedEmployeeIdChange={setSelectedEmployeeId}
                            isLoading={isLoading}
                        />
                    </div>
                    <p className="mt-3 text-xs text-slate-500">
                        {beat.beatName} · {formatDate(effectiveStartDate)} to {formatDate(effectiveEndDate)} · {reportWindowLabel}
                    </p>
                    {beat.geofenceIssues?.length > 0 && (
                        <p role="note" className="mt-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
                            Invalid Beat boundary: {beat.geofenceIssues.join(". ")}. The invalid part was ignored
                            {beat.fencePolygons.length ? "; the valid part of the boundary is used." : ", so inside/outside-Beat checks are unavailable for this Beat."}
                        </p>
                    )}
                </header>

                <section aria-labelledby="beat-status-heading" className="flex flex-col gap-3">
                    <div>
                        <div>
                            <h2 id="beat-status-heading" className="section-heading text-lg font-semibold text-slate-900"><SectionIcon icon={Home} tone="emerald"/>Beat Collection Status</h2>
                            <p className="mt-1 text-sm text-slate-600">
                                In the selected {reportWindowLabel}, {formatNumber(totalHouses)} houses in My Beat: {formatNumber(ownCount)} collected by Me,{" "}
                                {formatNumber(otherCount)} by other employees, and {formatNumber(remainingCount)} not collected.
                                {" "}Overall Beat coverage is {beatCoveragePercent == null ? "unavailable" : `${formatNumber(beatCoveragePercent, 1)}%`}.
                            </p>
                        </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                        <Card
                            label="Total Houses in My Beat"
                            value={formatNumber(totalHouses)}
                            onClick={() => openCoverageMap(houseCoverage, "all", "All houses in My Beat", `All houses in ${beat.beatName}.`)}
                        />
                        <Card label="Collected by Me" value={formatNumber(ownCount)} tone="text-green-700" barValue={ownCount} barTotal={totalHouses}
                            onClick={() => openCoverageMap(houseCoverage, "own", "Collected by Me", `Houses collected by ${beat.assignedEmployee.name} in the selected ${reportWindowLabel}.`)}
                            detail={`${ownCoveragePercent == null ? "Unavailable" : `${formatNumber(ownCoveragePercent, 1)}%`} in the selected reporting window; scanner must match the assigned employee.`} />
                        <Card label="Collected by Other Employees" value={formatNumber(otherCount)} tone="text-amber-700" barValue={otherCount} barTotal={totalHouses}
                            onClick={() => openCoverageMap(houseCoverage, "other", "Collected by Other Employees", `Houses collected by other employees in the selected ${reportWindowLabel}.`)}
                            detail="In the selected reporting window; these houses still belong to My Beat." />
                        <Card label="Not Collected" value={formatNumber(remainingCount)} tone="text-red-700" barValue={remainingCount} barTotal={totalHouses}
                            onClick={() => openCoverageMap(houseCoverage, "remaining", "Not Collected", `Houses without an identified employee scan in the selected ${reportWindowLabel}.`)}
                            detail="No identified employee scan in the selected reporting window." />
                        <Card label="Overall Beat Coverage" value={beatCoveragePercent == null ? "Unavailable" : `${formatNumber(beatCoveragePercent, 1)}%`}
                            detail="Houses collected by Me or Others in the selected reporting window ÷ total houses." />
                    </div>
                    <p className="rounded border border-slate-200 bg-white p-3 text-sm text-slate-700">
                        <span className="font-semibold">Full report period ({formatDate(beat.fromDate)} to {formatDate(beat.toDate)}):</span>{" "}
                        {formatNumber(reportTotalHouses)} total houses · {formatNumber(reportScannedHouses)} scanned ·{" "}
                        {formatNumber(reportNotScannedHouses)} not scanned.
                    </p>
                    {selectedDateCoverage && (
                        <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3">
                            <h3 className="section-heading font-semibold text-slate-900"><SectionIcon icon={Radar} tone="blue"/>
                                Selected date collection status · {formatDate(effectiveEndDate)}
                            </h3>
                            <p className="mt-1 text-sm text-slate-600">
                                Counts each HouseId once using its ScanningDates entry for this date.
                            </p>
                            {selectedDay?.bulkHouses > 0 && (
                                <p role="note" className="mt-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
                                    {formatNumber(selectedDay.bulkHouses)} of the {formatNumber(selectedDay.collected)} houses on this date were stamped in {formatNumber(selectedDay.bulkBatchCount)} bulk batch{selectedDay.bulkBatchCount === 1 ? "" : "es"} (largest: {formatNumber(selectedDay.largestBatch)} houses at exactly {selectedDay.largestBatchTime}). Houses marked together in the same second were not scanned one by one, so this count may be higher than the work done.
                                    {selectedDay.gpsPoints
                                        ? ` GPS on this date: ${formatNumber(selectedDay.gpsPoints)} points, ${selectedDay.firstGpsTime.slice(0, 5)}–${selectedDay.lastGpsTime.slice(0, 5)}.`
                                        : " No GPS route point was recorded on this date."}
                                </p>
                            )}
                            <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                                <Card
                                    label="Total Houses"
                                    value={formatNumber(totalHouses)}
                                    onClick={() => openCoverageMap(selectedDateCoverage, "all", "All houses on selected date", `All houses in ${beat.beatName}; collection status is evaluated for ${formatDate(effectiveEndDate)}.`)}
                                />
                                <Card label="Collected by Me" value={formatNumber(selectedDateCoverage.assignedEmployeeCollected)} tone="text-green-700" barValue={selectedDateCoverage.assignedEmployeeCollected} barTotal={totalHouses}
                                    onClick={() => openCoverageMap(selectedDateCoverage, "own", "Collected by Me on selected date", `Houses collected by ${beat.assignedEmployee.name} on ${formatDate(effectiveEndDate)}.`)} />
                                <Card label="Collected by Other Employees" value={formatNumber(selectedDateCoverage.otherEmployeeCollected)} tone="text-amber-700" barValue={selectedDateCoverage.otherEmployeeCollected} barTotal={totalHouses}
                                    onClick={() => openCoverageMap(selectedDateCoverage, "other", "Collected by Other Employees on selected date", `Houses collected by other employees on ${formatDate(effectiveEndDate)}.`)} />
                                <Card label="Not Scanned on Selected Date" value={formatNumber(selectedDateCoverage.remainingWithoutHistory)} tone="text-red-700" barValue={selectedDateCoverage.remainingWithoutHistory} barTotal={totalHouses}
                                    onClick={() => openCoverageMap(selectedDateCoverage, "remaining", "Not Scanned on Selected Date", `Houses with no identified employee scan on ${formatDate(effectiveEndDate)}.`)} />
                                <Card
                                    label="Selected Date Coverage"
                                    value={totalHouses
                                        ? `${formatNumber(selectedDateCoverage.collectedAtLeastOnce * 100 / totalHouses, 1)}%`
                                        : "Unavailable"}
                                    detail="Unique houses scanned on this date ÷ total houses."
                                />
                            </div>
                            {gpsOutsideBeat && (
                                <p className={`mt-3 rounded border p-2 text-xs ${gpsOutsideBeat.percent >= 20 ? "border-amber-300 bg-amber-50 text-amber-900" : "border-slate-200 bg-white text-slate-700"}`}>
                                    {gpsOutsideBeat.points
                                        ? <>GPS outside the Beat on this date: <span className="font-semibold">{formatNumber(gpsOutsideBeat.outside)} of {formatNumber(gpsOutsideBeat.points)} points ({formatNumber(gpsOutsideBeat.percent, 1)}%)</span> were more than {gpsOutsideBeat.limitMeters} m outside the boundary of {beat.beatName}.</>
                                        : "No GPS points on this date, so time outside the Beat cannot be measured."}
                                </p>
                            )}
                        </div>
                    )}
                    <p className="rounded border border-slate-200 bg-white p-3 text-sm text-slate-700">
                        <span className="font-semibold">Historical house patterns through {formatDate(effectiveEndDate)}:</span>{" "}
                        {formatNumber(attentionCounts.regular)} regular · {formatNumber(attentionCounts.lowFrequency)} low frequency ·{" "}
                        {formatNumber(attentionCounts.overdue)} overdue · {formatNumber(attentionCounts.needsAttention)} with recurring long gaps ·{" "}
                        {formatNumber(nextCollectionPriorities.length)} requiring attention ({formatNumber(highPriorityHouses.length)} high priority) ·{" "}
                        {formatNumber(collectionPatterns.noRecordedCollection)} with no scan recorded in the available BeatWiseReport history.
                        {regularRate == null ? "" : ` ${formatNumber(regularRate, 1)}% of houses with collection history are within their observed pattern.`}
                        {" "}Outside-Beat houses collected by this employee: {beats.length > 1
                            ? formatNumber(outsideBeatAnalysis.totalHouses)
                            : "unavailable without other Beat data"}.
                    </p>
                    <p className="text-xs text-slate-500">
                        Collection categories use ScannerUserId matched to the assigned employee. Scans without an employee ID are included in scan frequency but are not attributed to Me or Others.
                    </p>
                </section>

                <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="border-b border-slate-100 pb-4">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                            Collection follow-up
                        </p>
                        <h2 className="section-heading mt-1 text-lg font-semibold text-slate-900"><SectionIcon icon={ListChecks} tone="amber"/>
                            House Attention Queue
                        </h2>
                        <p className="mt-1 max-w-3xl text-sm leading-5 text-slate-600">
                            Review houses with no ScanningDates entry in the available report history, or houses that are overdue by up to 7 days beyond their usual collection interval. Missing scan history does not prove a house was never cleaned.
                        </p>
                    </div>
                    <div className="mt-4 grid gap-3 md:grid-cols-2">
                        <button
                            type="button"
                            onClick={() => openHouseMap(
                                `No scan recorded (${formatNumber(noScanHistoryHouses.length)})`,
                                "These houses have no ScanningDates entry in the available BeatWiseReport history through the selected date. This does not claim that they were never cleaned.",
                                toHouseMapRows(noScanHistoryHouses, "No scan recorded in available history", "remaining"),
                            )}
                            className="group flex min-h-24 items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-left transition hover:border-slate-300 hover:bg-slate-100 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
                        >
                            <span>
                                <span className="block font-semibold text-slate-900">No scan recorded</span>
                                <span className="mt-1 block text-xs text-slate-600">No ScanningDates entry in the available report history</span>
                            </span>
                            <span className="shrink-0 text-2xl font-bold tabular-nums text-slate-900">
                                {formatNumber(noScanHistoryCount)}
                                <span className="sr-only"> houses</span>
                            </span>
                        </button>
                        <button
                            type="button"
                            onClick={() => openHouseMap(
                                `Overdue by up to 7 days (${formatNumber(housesOverdueUpToWeek.length)})`,
                                `These houses have passed 1.5 times their typical collection interval and are no more than 7 days beyond that due point, through ${formatDate(effectiveEndDate)}.`,
                                toHouseMapRows(housesOverdueUpToWeek, "Overdue by up to 7 days", "attention"),
                            )}
                            className="group flex min-h-24 items-center justify-between gap-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-left transition hover:border-amber-300 hover:bg-amber-100 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500"
                        >
                            <span>
                                <span className="block font-semibold text-amber-950">Overdue by up to 7 days</span>
                                <span className="mt-1 block text-xs text-amber-800">Past 1.5× the typical interval, by no more than 7 days</span>
                            </span>
                            <span className="shrink-0 text-2xl font-bold tabular-nums text-amber-950">
                                {formatNumber(housesOverdueUpToWeek.length)}
                                <span className="sr-only"> houses</span>
                            </span>
                        </button>
                    </div>
                </section>

                <section className="rounded-xl bg-white p-4 shadow-sm">
                    <div>
                        <h2 className="section-heading text-lg font-semibold text-slate-900"><SectionIcon icon={UsersRound} tone="amber"/>Houses Collected by Other Employees</h2>
                        <p className="mt-1 text-xs text-slate-600">
                            These houses belong to My Beat. Select an employee to see the houses they collected.
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => openHouseMap(
                            `Collected by other employees (${formatNumber(otherEmployeeHouseDetails.length)})`,
                            "Houses from My Beat collected by other employees in the selected reporting period.",
                            toHouseMapRows(otherEmployeeHouseDetails, "Collected by another employee", "other"),
                        )}
                        className="mt-3 rounded border border-slate-200 bg-white px-3 py-2 text-left text-sm font-semibold text-slate-800 transition hover:border-green-300 hover:bg-green-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-600"
                    >
                        Total: {formatNumber(houseCoverage.otherEmployeeCollected)} distinct houses · {formatNumber(otherEmployeeGroups.length)} other employees
                    </button>
                    <div className="mt-2 max-h-[24rem] overflow-auto rounded border border-slate-200">
                        {otherEmployeeGroups.length ? otherEmployeeGroups.map((group) => (
                            <button
                                type="button"
                                key={group.employeeKey}
                                onClick={() => openHouseMap(
                                    `${group.employeeName} (${formatNumber(group.houses.length)} houses)`,
                                    `My Beat houses collected by ${group.employeeName} in the selected reporting period.`,
                                    toHouseMapRows(group.houses, `Collected by ${group.employeeName}`, "other"),
                                )}
                                className="flex w-full items-center justify-between gap-3 border-b border-slate-100 p-3 text-left text-sm transition last:border-b-0 hover:bg-green-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-green-600"
                            >
                                <span className="font-medium text-slate-800">{group.employeeName}</span>
                                <span className="text-slate-600">{formatNumber(group.houses.length)} houses · View map</span>
                            </button>
                        )) : (
                            <p className="p-6 text-center text-sm text-slate-500">
                                No My Beat houses have an identified scan by another employee in this period.
                            </p>
                        )}
                    </div>
                </section>

                <section className="rounded-xl bg-white p-4 shadow-sm">
                    <div>
                        <h2 className="section-heading text-lg font-semibold text-slate-900"><SectionIcon icon={MapPinned} tone="violet"/>My Collection Outside My Beat</h2>
                        <p className="mt-1 text-xs text-slate-600">
                            Houses {beat.assignedEmployee.name} scanned in this period, in any Beat&apos;s list, by where they lie relative to the boundary of {beat.beatName}. Within {BEAT_LIMIT_METERS} m of the boundary still counts as My Beat, and Rebuild Beat Geofence brings those houses inside the fence, unless they sit in a neighbouring Beat&apos;s area that holds more of its own houses (then the area stays with the neighbour and the rebuild lists them). More than {BEAT_LIMIT_METERS} m away is collected outside My Beat.
                        </p>
                    </div>
                    {!beat.fencePolygons?.length ? (
                        <p className="mt-3 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                            This Beat has no valid boundary, so collection outside the Beat cannot be measured.
                        </p>
                    ) : (
                        <>
                            <div className="mt-3 grid gap-3 sm:grid-cols-3">
                                <Card
                                    label="Inside My Beat"
                                    value={formatNumber(beatZones?.inside.length || 0)}
                                    tone="text-green-700"
                                    detail="Inside the boundary."
                                />
                                <Card
                                    label={`Within ${BEAT_LIMIT_METERS} m of the boundary`}
                                    value={formatNumber(outsideBeatAnalysis.nearHouses)}
                                    tone="text-amber-700"
                                    detail="Counts as My Beat; Rebuild Beat Geofence adds them unless the neighbouring Beat has more of its own houses in that spot."
                                    onClick={outsideBeatAnalysis.nearHouses ? () => openHouseMap(
                                        `Within ${BEAT_LIMIT_METERS} m of the boundary (${formatNumber(outsideBeatAnalysis.nearHouses)})`,
                                        `Houses ${beat.assignedEmployee.name} collected just outside ${beat.beatName}. They count as My Beat and a fence rebuild brings them inside.`,
                                        zoneMapRows(beatZones.near, `Within ${BEAT_LIMIT_METERS} m of ${beat.beatName}`, "attention"),
                                    ) : undefined}
                                />
                                <Card
                                    label="Collected outside My Beat"
                                    value={formatNumber(outsideBeatAnalysis.totalHouses)}
                                    tone="text-red-700"
                                    detail={`More than ${BEAT_LIMIT_METERS} m outside the boundary.`}
                                    onClick={outsideBeatAnalysis.totalHouses ? () => openHouseMap(
                                        `Collected outside My Beat (${formatNumber(outsideBeatAnalysis.totalHouses)})`,
                                        `Houses ${beat.assignedEmployee.name} collected more than ${BEAT_LIMIT_METERS} m outside ${beat.beatName} in the selected reporting period.`,
                                        zoneMapRows(beatZones.outside, `Collected outside ${beat.beatName}`, "remaining"),
                                    ) : undefined}
                                />
                            </div>
                            <div className="mt-3 max-h-56 overflow-auto rounded border border-slate-200">
                                <table className="w-full min-w-[650px] text-left text-sm">
                                    <thead className="sticky top-0 bg-slate-50 text-xs font-semibold text-slate-600">
                                        <tr><th className="p-3">Beat list the house is in</th><th className="p-3">Houses outside My Beat</th><th className="p-3">House IDs (furthest first)</th></tr>
                                    </thead>
                                    <tbody>
                                        {outsideBeatAnalysis.byBeat.map((group) => (
                                            <tr key={group.beatId} className="border-t border-slate-100">
                                                <td className="p-3">{group.beatName}</td>
                                                <td className="p-3">
                                                    <button
                                                        type="button"
                                                        onClick={() => openHouseMap(
                                                            `${group.beatName} (${formatNumber(group.count)} houses)`,
                                                            `Houses ${beat.assignedEmployee.name} collected more than ${BEAT_LIMIT_METERS} m outside ${beat.beatName}, listed in ${group.beatName}.`,
                                                            outsideBeatMapRows(group),
                                                        )}
                                                        className="font-semibold text-red-800 underline decoration-red-300 underline-offset-2 hover:text-red-950"
                                                    >
                                                        {formatNumber(group.count)} · View map
                                                    </button>
                                                </td>
                                                <td className="p-3 text-slate-700">
                                                    {group.items.slice(0, 12).map((item) => `${item.house.houseId} (${formatNumber(item.distanceMeters)} m)`).join(", ")}
                                                    {group.items.length > 12 ? ` and ${formatNumber(group.items.length - 12)} more` : ""}
                                                </td>
                                            </tr>
                                        ))}
                                        {!outsideBeatAnalysis.byBeat.length && (
                                            <EmptyRow columns={3}>No house was collected more than {BEAT_LIMIT_METERS} m outside My Beat in this period.</EmptyRow>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                            {outsideBeatAnalysis.unknownHouses > 0 && (
                                <p className="mt-2 text-xs text-slate-500">
                                    {formatNumber(outsideBeatAnalysis.unknownHouses)} collected house(s) have no coordinates and are not placed.
                                </p>
                            )}
                        </>
                    )}
                </section>

                <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div>
                        <h2 className="section-heading text-lg font-semibold text-slate-900"><SectionIcon icon={CalendarCheck} tone="blue"/>
                            Daily Attendance &amp; Collection
                        </h2>
                        <p className="mt-1 text-xs text-slate-600">
                            Compares {formatDate(effectiveEndDate)} with the immediately previous day. Attendance follows your rule: no GPS points means Absent.
                        </p>
                    </div>
                    <div className="insight-panel mt-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="insight-panel-title"><CalendarDays aria-hidden="true"/>Houses collected</p>
                            <DeltaBadge value={dailyHouseCountChange}>
                                {`${dailyHouseCountChange > 0 ? "+" : ""}${formatNumber(dailyHouseCountChange)} houses`}
                            </DeltaBadge>
                        </div>
                        <div className="mt-3">
                            <ComparisonBars rows={[
                                {
                                    key: "selected",
                                    label: formatDate(effectiveEndDate),
                                    value: dailyEmployeeReport?.selectedDateHouseCount || 0,
                                    display: `${formatNumber(dailyEmployeeReport?.selectedDateHouseCount || 0)} houses`,
                                    tone: "blue",
                                    badge: dailyEmployeeReport?.selectedDateAttendance && (
                                        <span className={`status-pill tone-${dailyEmployeeReport.selectedDateAttendance === "Present" ? "emerald" : "red"}`}>
                                            {dailyEmployeeReport.selectedDateAttendance}
                                        </span>
                                    ),
                                },
                                {
                                    key: "previous",
                                    label: formatDate(dailyEmployeeReport?.previousDate),
                                    value: dailyEmployeeReport?.previousDateHouseCount || 0,
                                    display: `${formatNumber(dailyEmployeeReport?.previousDateHouseCount || 0)} houses`,
                                    tone: "slate",
                                    badge: dailyEmployeeReport?.previousDateAttendance && (
                                        <span className={`status-pill tone-${dailyEmployeeReport.previousDateAttendance === "Present" ? "emerald" : "red"}`}>
                                            {dailyEmployeeReport.previousDateAttendance}
                                        </span>
                                    ),
                                },
                            ]}/>
                        </div>
                    </div>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                        <Card
                            label={`Attendance · ${formatDate(effectiveEndDate)}`}
                            value={dailyEmployeeReport?.selectedDateAttendance || "Unavailable"}
                            tone={dailyEmployeeReport?.selectedDateAttendance === "Present" ? "text-green-700" : "text-red-700"}
                            detail={dailyEmployeeReport?.selectedDateAttendance === "Absent"
                                ? `Absent by GPS rule · ${formatNumber(dailyEmployeeReport?.selectedDateGpsPointCount || 0)} GPS points recorded.`
                                : `${formatNumber(dailyEmployeeReport?.selectedDateGpsPointCount || 0)} GPS points recorded.`}
                        />
                        <Card
                            label={`Yesterday · ${formatDate(dailyEmployeeReport?.previousDate)}`}
                            value={dailyEmployeeReport?.previousDateAttendance || "Unavailable"}
                            tone={dailyEmployeeReport?.previousDateAttendance === "Present" ? "text-green-700" : "text-red-700"}
                            detail={`${formatNumber(dailyEmployeeReport?.previousDateGpsPointCount || 0)} GPS points recorded; no GPS means Absent.`}
                        />
                        <Card
                            label="Houses collected · selected day"
                            value={`${formatNumber(dailyEmployeeReport?.selectedDateHouseCount || 0)} houses`}
                            detail="Unique HouseIds scanned by the assigned employee."
                        />
                        <Card
                            label="Houses collected · yesterday"
                            value={`${formatNumber(dailyEmployeeReport?.previousDateHouseCount || 0)} houses`}
                            detail="Unique HouseIds scanned on the previous calendar day."
                        />
                        <Card
                            label="Change vs yesterday"
                            value={`${dailyHouseCountChange > 0 ? "+" : ""}${formatNumber(dailyHouseCountChange)} houses`}
                            tone={dailyHouseCountChange > 0 ? "text-green-700" : dailyHouseCountChange < 0 ? "text-amber-700" : "text-slate-900"}
                            detail="Difference in unique assigned-employee house scans."
                        />
                    </div>
                </section>

                {(beat.historyWarnings?.unmatchedCollectionRecords > 0 ||
                    beat.historyWarnings?.ambiguousReferenceRecords > 0) && (
                    <p role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                        {formatNumber(beat.historyWarnings.unmatchedCollectionRecords)} route collection record(s) did not match a house in this Beat and are not counted unless they match a house in another loaded Beat.
                        {beat.historyWarnings.ambiguousReferenceRecords > 0 &&
                            ` ${formatNumber(beat.historyWarnings.ambiguousReferenceRecords)} ambiguous reference record(s) were excluded from house history.`}
                    </p>
                )}
                <section aria-labelledby="coverage-trend-heading" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div>
                        <h2 id="coverage-trend-heading" className="section-heading text-lg font-semibold text-slate-900"><SectionIcon icon={TrendingUp} tone="teal"/>Coverage Trend</h2>
                        <p className="mt-1 max-w-3xl text-sm leading-5 text-slate-600">
                            Weekly coverage is the share of Beat houses scanned by you or another employee during each 7-day week of the selected period, ending on {formatDate(effectiveEndDate)}. The latest week is compared with the average of the earlier weeks; a change smaller than {WEEKLY_TREND_STABLE_BAND_PP} percentage point is treated as stable.
                        </p>
                    </div>
                    {weeklyCoverage.length > 0 ? (
                        <div className="insight-panel mt-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="insight-panel-title"><TrendingUp aria-hidden="true"/>Weekly coverage</p>
                                <DeltaBadge value={weeklyTrend.changePercentagePoints == null || Math.abs(weeklyTrend.changePercentagePoints) >= 0.05 ? weeklyTrend.changePercentagePoints : 0}>
                                    {weeklyTrend.changePercentagePoints == null
                                        ? "Needs two full weeks"
                                        : `${formatSignedPoints(weeklyTrend.changePercentagePoints)} vs earlier weeks`}
                                </DeltaBadge>
                            </div>
                            <WeeklyCoverageBars weeks={weeklyCoverage} earlierAverage={weeklyTrend.earlierAverage}/>
                        </div>
                    ) : (
                        <p role="status" className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
                            The selected period is shorter than one full 7-day week, so weekly coverage cannot be shown. Choose a longer date range.
                        </p>
                    )}
                    <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        <Card
                            label="Latest week"
                            value={weeklyTrend.latest ? `${formatNumber(weeklyTrend.latest.percent, 1)}%` : "Unavailable"}
                            detail={weeklyTrend.latest
                                ? `${formatDate(weeklyTrend.latest.fromDate)} to ${formatDate(weeklyTrend.latest.toDate)}`
                                : "No full week in the selected period."}
                            tone="text-teal-700"
                        />
                        <Card
                            label="Earlier weeks average"
                            value={weeklyTrend.earlierAverage == null ? "Unavailable" : `${formatNumber(weeklyTrend.earlierAverage, 1)}%`}
                            detail={weeklyTrend.earlierAverage == null
                                ? "At least two full weeks are needed for a comparison."
                                : `Average of the ${weeklyTrend.earlierWeekCount} week${weeklyTrend.earlierWeekCount === 1 ? "" : "s"} before the latest week.`}
                        />
                        <Card
                            label="Coverage change"
                            value={weeklyTrend.changePercentagePoints == null
                                ? "Unavailable"
                                : formatSignedPoints(weeklyTrend.changePercentagePoints)}
                            detail="Latest week minus the earlier-weeks average, in percentage points."
                            tone={weeklyTrend.changePercentagePoints >= 0.05
                                ? "text-green-700"
                                : weeklyTrend.changePercentagePoints <= -0.05
                                    ? "text-amber-700"
                                    : "text-slate-900"}
                        />
                        <Card
                            label="Direction"
                            value={weeklyTrend.trend === "Insufficient data" ? "Unavailable" : weeklyTrend.trend}
                            detail={weeklyTrend.trend === "Insufficient data"
                                ? "At least two full weeks are needed for a comparison."
                                : `Stable means within ±${WEEKLY_TREND_STABLE_BAND_PP} percentage point of the earlier-weeks average.`}
                            tone={weeklyTrend.trend === "Improving"
                                ? "text-green-700"
                                : weeklyTrend.trend === "Declining"
                                    ? "text-red-700"
                                    : "text-slate-900"}
                        />
                    </div>
                </section>

                <section aria-labelledby="collection-pattern-heading" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div>
                        <h2 id="collection-pattern-heading" className="section-heading text-lg font-semibold text-slate-900"><SectionIcon icon={Repeat} tone="violet"/>Collection Pattern</h2>
                        <p className="mt-1 max-w-3xl text-sm leading-5 text-slate-600">
                            Houses grouped by the longest gap between their scans over the report period, {formatDate(scanGapStartDate)} to {formatDate(effectiveEndDate)}, counting the days before the first scan and after the last. Select a box to see its houses on the map.
                        </p>
                    </div>
                    <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        <PatternTile
                            icon={CircleCheck}
                            tone="emerald"
                            title="Scanned regularly"
                            value={formatNumber(scanGapGroups.regular.length)}
                            share={scanGapGroups.regular.length}
                            total={totalHouses}
                            onClick={() => openScanGapMap("regular")}
                        >
                            Never more than {REGULAR_MAX_GAP_DAYS} days between scans: collected daily or every other day.
                        </PatternTile>
                        <PatternTile
                            icon={Clock3}
                            tone="amber"
                            title="Intermediate gap"
                            value={formatNumber(scanGapGroups.intermediate.length)}
                            share={scanGapGroups.intermediate.length}
                            total={totalHouses}
                            onClick={() => openScanGapMap("intermediate")}
                        >
                            Longest gap between scans of {REGULAR_MAX_GAP_DAYS + 1} to {INTERMEDIATE_MAX_GAP_DAYS} days.
                        </PatternTile>
                        <PatternTile
                            icon={CircleAlert}
                            tone="red"
                            title="Long gap"
                            value={formatNumber(scanGapGroups.long.length)}
                            share={scanGapGroups.long.length}
                            total={totalHouses}
                            onClick={() => openScanGapMap("long")}
                        >
                            Went more than {INTERMEDIATE_MAX_GAP_DAYS} days without a scan at least once.
                        </PatternTile>
                        <PatternTile
                            icon={UserX}
                            tone="slate"
                            title="Never scanned"
                            value={formatNumber(scanGapGroups.notScanned.length)}
                            share={scanGapGroups.notScanned.length}
                            total={totalHouses}
                            onClick={() => openScanGapMap("notScanned")}
                        >
                            No scan at all in this period.
                        </PatternTile>
                    </ul>
                </section>

                <AnalysisHouseMapDialog
                    open={Boolean(houseMapDialog)}
                    onOpenChange={(open) => {
                        if (!open) setHouseMapDialog(null);
                    }}
                    title={houseMapDialog?.title || ""}
                    description={houseMapDialog?.description || ""}
                    houses={houseMapDialog?.houses || []}
                    geofencePolygons={houseMapDialog?.geofencePolygons || beat.fencePolygons || []}
                />
            </div>
        </div>
    );
}
