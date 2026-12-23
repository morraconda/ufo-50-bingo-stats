import { columnFinder, fetchSheetCsv } from "../lib/csv.js";
import { diskImageSrc, hasDisk } from "../lib/games.js";
import { SEASONS } from "../season/registry.js";

const ALL = "all";
// The "change" view: disks sit at their `to` position, with an arrow from where they were in `from`.
const SHIFT = { value: "shift", from: "Season 3", to: "Season 4", label: "S3 → S4" };

// Arrow colour by change in completion rate (percentage points), running red (completed
// less often) through yellow (about the same) to green (completed more often).
// `upTo` is each band's exclusive upper bound; the last band catches everything above.
const SHIFT_BANDS = [
  { upTo: -10, color: "#ef4444", label: "−10 or more" },
  { upTo: -5, color: "#f97316", label: "−5 to −10" },
  { upTo: -2, color: "#fbbf24", label: "−2 to −5" },
  { upTo: 2, color: "#fde047", label: "within ±2" },
  { upTo: 5, color: "#a3e635", label: "+2 to +5" },
  { upTo: 10, color: "#4ade80", label: "+5 to +10" },
  { upTo: Infinity, color: "#22c55e", label: "+10 or more" },
];

function shiftBand(delta) {
  return SHIFT_BANDS.findIndex((band) => delta < band.upTo);
}
const SVG_NS = "http://www.w3.org/2000/svg";

const statusEl = document.getElementById("graphStatus");
const svg = document.getElementById("scatterSvg");
const tabsEl = document.getElementById("seasonTabs");
const titleEl = document.getElementById("graphTitle");
const legendEl = document.getElementById("shiftLegend");

// Season name -> goal rows, filled once every sheet has loaded.
const rowsBySeason = new Map();
let activeSeason = ALL;

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle("error", isError);
}

async function loadSeason({ name, spreadsheetId }) {
  const table = await fetchSheetCsv(spreadsheetId);
  const find = columnFinder(table[0]);
  const index = { completedBy: find("completed"), game: find("game"), order: find("order") };

  const rows = table.slice(1).map((record) => ({
    game: (record[index.game] || "").trim(),
    completed: (record[index.completedBy] || "").trim() !== "",
    order: (record[index.order] || "").trim(),
  }));
  return [name, rows];
}

function aggregateByGame(rows) {
  const stats = new Map();

  for (const row of rows) {
    if (!row.game) continue;
    let entry = stats.get(row.game);
    if (!entry) {
      entry = { game: row.game, total: 0, completed: 0, orderSum: 0, orderCount: 0 };
      stats.set(row.game, entry);
    }

    entry.total += 1;
    if (row.completed) entry.completed += 1;

    const order = Number(row.order);
    if (row.order !== "" && !Number.isNaN(order)) {
      entry.orderSum += order;
      entry.orderCount += 1;
    }
  }

  return [...stats.values()]
    .map((entry) => ({
      game: entry.game,
      total: entry.total,
      completionPct: entry.total === 0 ? 0 : (entry.completed / entry.total) * 100,
      avgOrder: entry.orderCount === 0 ? null : entry.orderSum / entry.orderCount,
    }))
    .sort((a, b) => a.game.localeCompare(b.game));
}

// Axis bounds rounded out to whole steps, so the range fits whichever seasons are shown.
function niceRange(values, step, pad) {
  const min = Math.floor((Math.min(...values) - pad) / step) * step;
  const max = Math.ceil((Math.max(...values) + pad) / step) * step;
  const ticks = [];
  for (let v = min; v <= max + 1e-9; v += step) ticks.push(v);
  return { min, max, ticks };
}

function formatDelta(delta) {
  return `${delta >= 0 ? "+" : "−"}${Math.abs(delta).toFixed(1)} pp`;
}

function el(name, attrs = {}) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "href") {
      node.setAttributeNS("http://www.w3.org/1999/xlink", "href", v);
    } else {
      node.setAttribute(k, String(v));
    }
  }
  return node;
}

// `origins`, if given, maps game -> its earlier point; each disk then gets an arrow from there.
function renderScatter(allPoints, origins = null) {
  const points = allPoints.filter((p) => p.avgOrder !== null);
  const originOf = (p) => {
    const o = origins?.get(p.game);
    return o && o.avgOrder !== null ? o : null;
  };
  // The axes must fit the arrow tails as well as the disks.
  const extent = [...points, ...points.map(originOf).filter(Boolean)];

  const margin = { top: 60, right: 60, bottom: 80, left: 80 };
  const width = 1600;
  const height = 900;
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;

  const x = niceRange(extent.map((p) => p.completionPct), 5, 1);
  const y = niceRange(extent.map((p) => p.avgOrder), 1, 0.3);

  const xScale = (v) => margin.left + ((v - x.min) / (x.max - x.min)) * plotW;
  const yScale = (v) => margin.top + plotH - ((v - y.min) / (y.max - y.min)) * plotH;

  const g = el("g");

  for (const xv of x.ticks) {
    const gx = xScale(xv);
    g.appendChild(el("line", { class: "grid-line", x1: gx, x2: gx, y1: margin.top, y2: margin.top + plotH }));
  }
  for (const yv of y.ticks) {
    const gy = yScale(yv);
    g.appendChild(el("line", { class: "grid-line", x1: margin.left, x2: margin.left + plotW, y1: gy, y2: gy }));
  }

  g.appendChild(el("line", { class: "axis-line", x1: margin.left, x2: margin.left + plotW, y1: margin.top + plotH, y2: margin.top + plotH }));
  g.appendChild(el("line", { class: "axis-line", x1: margin.left, x2: margin.left, y1: margin.top, y2: margin.top + plotH }));

  for (const xv of x.ticks) {
    const label = el("text", { class: "axis-label", x: xScale(xv), y: margin.top + plotH + 25, "text-anchor": "middle" });
    label.textContent = `${xv}%`;
    g.appendChild(label);
  }
  for (const yv of y.ticks) {
    const label = el("text", { class: "axis-label", x: margin.left - 12, y: yScale(yv) + 5, "text-anchor": "end" });
    label.textContent = String(yv);
    g.appendChild(label);
  }

  const xTitle = el("text", { class: "axis-title", x: margin.left + plotW / 2, y: height - 20, "text-anchor": "middle" });
  xTitle.textContent = "Goal completion rate";
  g.appendChild(xTitle);
  const yTitle = el("text", {
    class: "axis-title",
    x: 24,
    y: margin.top + plotH / 2,
    "text-anchor": "middle",
    transform: `rotate(-90 24 ${margin.top + plotH / 2})`,
  });
  yTitle.textContent = "Average order when completed";
  g.appendChild(yTitle);

  // One arrowhead per colour band: a marker can't reliably take its line's colour across browsers.
  const defs = el("defs");
  SHIFT_BANDS.forEach((band, i) => {
    const marker = el("marker", {
      id: `shiftArrowHead${i}`,
      viewBox: "0 0 10 10",
      refX: 9,
      refY: 5,
      markerWidth: 7,
      markerHeight: 7,
      orient: "auto-start-reverse",
    });
    marker.appendChild(el("path", { fill: band.color, d: "M 0 0 L 10 5 L 0 10 z" }));
    defs.appendChild(marker);
  });
  g.appendChild(defs);

  const arrowsGroup = el("g", { class: "arrows-layer" });
  const pointsGroup = el("g", { class: "points-layer" });
  const labelsGroup = el("g", { class: "labels-layer" });
  const imgSize = 44;

  // Compute exact positions first so overlapping disk icons can be nudged apart.
  const displayPoints = points.map((p) => {
    const cx = xScale(p.completionPct);
    const cy = yScale(p.avgOrder);
    return { p, cx, cy, dx: cx, dy: cy };
  });

  // Separate icons that would otherwise sit on top of each other and hide one another.
  const minDist = imgSize * 0.95;
  for (let iter = 0; iter < 12; iter += 1) {
    let moved = false;
    for (let i = 0; i < displayPoints.length; i += 1) {
      for (let j = i + 1; j < displayPoints.length; j += 1) {
        const a = displayPoints[i];
        const b = displayPoints[j];
        let ddx = b.dx - a.dx;
        let ddy = b.dy - a.dy;
        let dist = Math.hypot(ddx, ddy);
        if (dist < minDist) {
          moved = true;
          if (dist < 0.01) {
            const angle = ((i * 47 + j * 13) % 360) * (Math.PI / 180);
            ddx = Math.cos(angle);
            ddy = Math.sin(angle);
            dist = 1;
          }
          const overlap = (minDist - dist) / 2;
          const ux = ddx / dist;
          const uy = ddy / dist;
          a.dx -= ux * overlap;
          a.dy -= uy * overlap;
          b.dx += ux * overlap;
          b.dy += uy * overlap;
        }
      }
    }
    if (!moved) break;
  }

  for (const { p, cx, cy, dx, dy } of displayPoints) {
    const origin = originOf(p);
    if (origin) {
      const ox = xScale(origin.completionPct);
      const oy = yScale(origin.avgOrder);
      const band = shiftBand(p.completionPct - origin.completionPct);
      const color = SHIFT_BANDS[band].color;
      arrowsGroup.appendChild(el("circle", { class: "shift-origin", stroke: color, cx: ox, cy: oy, r: 3 }));
      // Stop the arrow at the disk's rim so the head isn't hidden under the artwork.
      const len = Math.hypot(dx - ox, dy - oy);
      const stop = imgSize / 2 + 2;
      if (len > stop + 4) {
        arrowsGroup.appendChild(el("line", {
          class: "shift-arrow",
          stroke: color,
          x1: ox,
          y1: oy,
          x2: dx - ((dx - ox) / len) * stop,
          y2: dy - ((dy - oy) / len) * stop,
          "marker-end": `url(#shiftArrowHead${band})`,
        }));
      }
    }

    pointsGroup.appendChild(el("circle", { class: "point", cx, cy, r: 3 }));

    if (Math.hypot(dx - cx, dy - cy) > 2) {
      pointsGroup.appendChild(el("line", { class: "leader-line", x1: cx, y1: cy, x2: dx, y2: dy }));
    }

    // An unknown name would silently get Barbuta's disk, so skip it rather than mislabel it.
    if (!hasDisk(p.game)) {
      console.warn(`No disk artwork for game "${p.game}"`);
      continue;
    }
    const diskImg = el("image", {
      href: diskImageSrc(p.game, "./disks"),
      x: dx - imgSize / 2,
      y: dy - imgSize / 2,
      width: imgSize,
      height: imgSize,
      class: "game-disk",
    });
    const title = document.createElementNS(SVG_NS, "title");
    const describe = (q) => `${q.completionPct.toFixed(1)}% complete, avg order ${q.avgOrder.toFixed(2)} (${q.total} goals)`;
    title.textContent = origin
      ? `${p.game}\n${SHIFT.from}: ${describe(origin)}\n${SHIFT.to}: ${describe(p)}\n` +
        `Change: ${formatDelta(p.completionPct - origin.completionPct)} completion`
      : `${p.game}: ${describe(p)}`;
    diskImg.appendChild(title);
    labelsGroup.appendChild(diskImg);
  }

  g.appendChild(arrowsGroup);
  g.appendChild(pointsGroup);
  g.appendChild(labelsGroup);

  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  for (const node of svg.querySelectorAll(":scope > g")) node.remove();
  svg.appendChild(g);

  return points.length;
}

function renderShift() {
  const fromRows = rowsBySeason.get(SHIFT.from) || [];
  const toRows = rowsBySeason.get(SHIFT.to) || [];
  const origins = new Map(aggregateByGame(fromRows).map((p) => [p.game, p]));
  const plotted = renderScatter(aggregateByGame(toRows), origins);

  titleEl.textContent = `All games scatter: ${SHIFT.from} → ${SHIFT.to}`;
  setStatus(
    `Plotted ${plotted} games at their ${SHIFT.to} position (${toRows.length} goals), ` +
      `each with an arrow from its ${SHIFT.from} position (${fromRows.length} goals).`,
  );
}

function buildLegend() {
  const title = document.createElement("span");
  title.className = "shift-legend-title";
  title.textContent = "Change in completion rate (percentage points):";
  legendEl.appendChild(title);

  for (const band of SHIFT_BANDS) {
    const item = document.createElement("span");
    item.className = "shift-legend-item";
    const swatch = document.createElement("span");
    swatch.className = "shift-legend-swatch";
    swatch.style.background = band.color;
    item.append(swatch, band.label);
    legendEl.appendChild(item);
  }
}

function render() {
  legendEl.hidden = activeSeason !== SHIFT.value;
  if (activeSeason === SHIFT.value) {
    renderShift();
  } else {
    const seasons = activeSeason === ALL ? SEASONS.map((s) => s.name) : [activeSeason];
    const rows = seasons.flatMap((name) => rowsBySeason.get(name) || []);
    const plotted = renderScatter(aggregateByGame(rows));

    const label = activeSeason === ALL ? "all seasons" : activeSeason;
    titleEl.textContent = `All games scatter: ${label}`;
    setStatus(`Plotted ${plotted} games from ${rows.length} goals (${label}).`);
  }

  for (const tab of tabsEl.querySelectorAll("button")) {
    tab.classList.toggle("active", tab.dataset.season === activeSeason);
  }
}

function buildTabs() {
  const options = [
    { value: ALL, label: "All seasons" },
    ...SEASONS.map((s) => ({ value: s.name, label: s.name })),
    { value: SHIFT.value, label: SHIFT.label },
  ];
  for (const { value, label } of options) {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "season-tab";
    tab.dataset.season = value;
    tab.textContent = label;
    tab.addEventListener("click", () => {
      activeSeason = value;
      render();
    });
    tabsEl.appendChild(tab);
  }
}

async function main() {
  buildTabs();
  buildLegend();
  try {
    const loaded = await Promise.all(SEASONS.map(loadSeason));
    for (const [name, rows] of loaded) rowsBySeason.set(name, rows);
    render();
  } catch (error) {
    setStatus(`Could not load data from Google Sheets: ${error.message}`, true);
  }
}

main();
