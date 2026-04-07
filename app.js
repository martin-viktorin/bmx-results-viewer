const REPORTS_MANIFEST_URL = "./results/index.json";

const state = {
  availableReports: [],
  currentReport: null,
  currentData: null,
};

const reportSelect = document.getElementById("report-select");
const categorySelect = document.getElementById("category-select");
const riderSelect = document.getElementById("rider-select");
const chartsRoot = document.getElementById("charts-root");
const resultsRoot = document.getElementById("results-root");
const statusBanner = document.getElementById("status-banner");
const summaryEvent = document.getElementById("summary-event");
const summaryCategories = document.getElementById("summary-categories");
const summaryRiders = document.getElementById("summary-riders");
const categoryTemplate = document.getElementById("category-template");

async function init() {
  bindEvents();
  await loadReports();
}

function bindEvents() {
  reportSelect.addEventListener("change", handleReportSelection);
  categorySelect.addEventListener("change", handleCategoryChange);
  riderSelect.addEventListener("change", renderCurrentResults);
}

function setStatus(message, tone = "") {
  statusBanner.textContent = message;
  statusBanner.className = "status-banner";
  if (tone) {
    statusBanner.classList.add(`is-${tone}`);
  }
}

function setSummary(eventName = "Bez načtených dat", categoryCount = 0, riderCount = 0) {
  summaryEvent.textContent = eventName;
  summaryCategories.textContent = String(categoryCount);
  summaryRiders.textContent = String(riderCount);
}

async function loadReports(announce = false) {
  try {
    state.availableReports = await loadReportsFromManifest();

    populateReportSelect();

    if (!state.availableReports.length) {
      setStatus("Ve složce results zatím nejsou žádné HTML reporty.");
    } else {
      setStatus("");
    }

    if (state.availableReports.length) {
      reportSelect.value = state.currentReport?.id ?? state.availableReports[0].id;
      categorySelect.value = "";
      riderSelect.value = "";
      await loadReportById(reportSelect.value);
      return;
    }

    state.currentReport = null;
    state.currentData = null;
    setSummary();
    renderCurrentResults();
  } catch (error) {
    state.availableReports = [];
    populateReportSelect();
    setStatus(
      "Seznam závodů v results/index.json se nepodařilo načíst.",
      "error",
    );
    setSummary();
    state.currentData = null;
    renderCurrentResults();
  }
}

async function loadReportsFromManifest() {
  const response = await fetch(REPORTS_MANIFEST_URL, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Manifest results/index.json nelze načíst (${response.status})`);
  }

  const manifest = await response.json();
  const reports = Array.isArray(manifest.reports) ? manifest.reports : [];
  const baseUrl = new URL("./results/", window.location.href);

  return reports
    .filter((report) => report?.file)
    .map((report) => ({
      id: report.id ?? report.file.replace(/\.(html?|HTML?)$/, ""),
      label: report.label ?? report.file.replace(/\.(html?|HTML?)$/, ""),
      path: new URL(report.file, baseUrl).toString(),
      source: "manifest",
    }))
    .sort((left, right) => left.label.localeCompare(right.label, "cs"));
}

function populateReportSelect() {
  reportSelect.innerHTML = "";

  if (!state.availableReports.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Žádné reporty ve složce results";
    reportSelect.append(option);
    return;
  }

  for (const report of state.availableReports) {
    const option = document.createElement("option");
    option.value = report.id;
    option.textContent = report.label ?? report.id;
    reportSelect.append(option);
  }
}

async function handleReportSelection() {
  if (!reportSelect.value) {
    return;
  }

  categorySelect.value = "";
  riderSelect.value = "";
  await loadReportById(reportSelect.value);
}

async function loadReportById(reportId) {
  const report = state.availableReports.find((item) => item.id === reportId);
  if (!report) {
    return;
  }

  state.currentReport = report;
  setStatus("");

  try {
    const html = await loadReportContent(report);
    state.currentData = parseReportHtml(html, report.label ?? report.id);
    categorySelect.value = "";
    riderSelect.value = "";
    populateCategorySelect();
    populateRiderSelect();
    setSummary(
      state.currentData.eventTitle,
      state.currentData.categories.length,
      state.currentData.totalRiders,
    );
    renderCurrentResults();
    setStatus("");
  } catch (error) {
    state.currentData = null;
    categorySelect.value = "";
    riderSelect.value = "";
    populateCategorySelect();
    populateRiderSelect();
    setSummary();
    renderCurrentResults();
    setStatus(`Report "${report.label ?? report.id}" se nepodařilo načíst: ${error.message}`, "error");
  }
}

async function loadReportContent(report) {
  if (report.file) {
    return report.file.text();
  }

  if (!report.path) {
    throw new Error("Chybí cesta k HTML souboru.");
  }

  const response = await fetch(report.path, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Soubor vrací stav ${response.status}`);
  }

  const buffer = await response.arrayBuffer();
  return decodeHtmlBuffer(buffer);
}

function decodeHtmlBuffer(buffer) {
  const utf8Text = new TextDecoder("utf-8").decode(buffer);
  if (looksLikeMojibake(utf8Text)) {
    const repaired = repairMojibake(utf8Text);
    if (!looksLikeMojibake(repaired)) {
      return repaired;
    }
  }

  return utf8Text;
}

function looksLikeMojibake(text) {
  const matches = text.match(/[ÃÅÄ�]{2,}/g);
  return Boolean(matches && matches.length > 4);
}

function repairMojibake(text) {
  const bytes = Uint8Array.from(Array.from(text, (char) => char.charCodeAt(0) & 0xff));
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function parseReportHtml(html, fallbackTitle) {
  const documentRef = new DOMParser().parseFromString(html, "text/html");
  const eventTitle = cleanText(documentRef.querySelector("h1")?.textContent || fallbackTitle);
  const headerSummaries = Array.from(documentRef.querySelectorAll("h4"), (node) => cleanText(node.textContent));
  const categories = Array.from(documentRef.querySelectorAll("table.gridtable"), parseCategoryTable).filter(Boolean);
  const totalRiders = categories.reduce((sum, category) => sum + category.rows.length, 0);

  return {
    eventTitle,
    headerSummaries,
    totalRiders,
    ridersIndex: buildRidersIndex(categories),
    categories,
  };
}

function buildRidersIndex(categories) {
  return categories
    .flatMap((category) =>
      category.rows.map((row) => ({
        category: category.caption,
        ...row,
      })),
    )
    .sort((left, right) => left.name.localeCompare(right.name, "cs"));
}

function parseCategoryTable(table) {
  const caption = cleanText(table.querySelector("caption")?.textContent || "Neznámá kategorie");
  const rows = Array.from(table.querySelectorAll("tbody tr"));
  if (rows.length < 2) {
    return null;
  }

  const headerCells = Array.from(rows[0].querySelectorAll("th"), (cell) => cleanText(cell.textContent));
  const dataRows = rows.slice(1).map((row) => parseRiderRow(row, headerCells)).filter(Boolean);
  const roundColumns = headerCells.filter((header) => isRoundColumn(header));

  return {
    caption,
    rowCountLabel: extractRiderCount(caption),
    headerCells,
    roundColumns,
    rows: dataRows,
  };
}

function parseRiderRow(row, headers) {
  const cells = Array.from(row.querySelectorAll("td"));
  if (!cells.length) {
    return null;
  }

  const rider = {
    rank: "",
    plate: "",
    club: "",
    name: "",
    riderId: "",
    motoPoints: "",
    cells: {},
    searchText: "",
    nameText: "",
  };

  headers.forEach((header, index) => {
    const cell = cells[index];
    if (!cell) {
      return;
    }

    if (header === "Rank") {
      rider.rank = cleanText(cell.textContent);
      return;
    }

    if (header === "Plate") {
      rider.plate = cleanText(cell.textContent);
      return;
    }

    if (header === "Club") {
      rider.club = cleanText(cell.textContent);
      return;
    }

    if (header === "Name") {
      const parts = extractCellLines(cell);
      rider.name = parts[0] ?? "";
      rider.riderId = parts[1] ?? "";
      return;
    }

    if (header === "Moto-Points") {
      rider.motoPoints = cleanText(cell.textContent);
      return;
    }

    if (isRoundColumn(header)) {
      rider.cells[header] = parseStageCell(cell);
      return;
    }

    rider.cells[header] = {
      position: cleanText(cell.textContent),
      time: "",
      gate: "",
    };
  });

  rider.searchText = [
    rider.rank,
    rider.plate,
    rider.club,
    rider.name,
    rider.riderId,
    rider.motoPoints,
    ...Object.values(rider.cells).flatMap((cell) => [cell.position, cell.time, cell.gate]),
  ]
    .join(" ")
    .toLocaleLowerCase("cs");
  rider.nameText = rider.name.toLocaleLowerCase("cs");

  return rider;
}

function parseStageCell(cell) {
  const parts = extractCellLines(cell);
  return {
    position: parts[0] ?? "",
    time: parts[1] ?? "",
    gate: normalizeGate(parts[2] ?? ""),
  };
}

function extractCellLines(cell) {
  const html = cell.innerHTML
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/small>/gi, "\n")
    .replace(/<small[^>]*>/gi, "")
    .replace(/&nbsp;/gi, " ");

  const wrapper = document.createElement("div");
  wrapper.innerHTML = html;

  return cleanText(wrapper.textContent)
    .split("\n")
    .map((part) => cleanText(part))
    .filter(Boolean);
}

function normalizeGate(value) {
  return value.replace(/^\{/, "").replace(/\}$/, "");
}

function cleanText(value) {
  return value
    .replace(/\r/g, "\n")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((part) => part.trim())
    .filter((part, index, all) => part || (all.length === 1 && index === 0))
    .join("\n")
    .trim();
}

function isRoundColumn(header) {
  return /^(Moto \d|Main-Finals|Semi-Finals|Quarter-Finals|Quarters|Final|Semi|Quarter)/i.test(header);
}

function extractRiderCount(caption) {
  const match = caption.match(/\((\d+)\s+Riders?\)/i);
  return match ? Number(match[1]) : null;
}

function renderCurrentResults() {
  resultsRoot.innerHTML = "";
  chartsRoot.innerHTML = "";

  if (!state.currentData) {
    populateCategorySelect();
    populateRiderSelect();
    resultsRoot.append(buildEmptyState());
    return;
  }

  const selectedCategory = categorySelect.value;
  const selectedRider = riderSelect.value;
  const categories = state.currentData.categories
    .map((category) => ({
      ...category,
      rows: category.rows.filter((row) => {
        const matchesCategory = !selectedCategory || category.caption === selectedCategory;
        const matchesRider = !selectedRider || row.name === selectedRider;
        return matchesCategory && matchesRider;
      }),
    }))
    .filter((category) => category.rows.length);

  renderChartsPanel(categories, selectedRider);

  if (!categories.length) {
    resultsRoot.append(buildEmptyState("Filtr nic nenašel", "Zkus jinou kategorii nebo jiného závodníka."));
    return;
  }

  categories.forEach((category) => {
    resultsRoot.append(renderCategory(category));
  });
}

function populateCategorySelect() {
  categorySelect.innerHTML = "";

  const allOption = document.createElement("option");
  allOption.value = "";
  allOption.textContent = "Všechny kategorie";
  categorySelect.append(allOption);

  if (!state.currentData?.categories?.length) {
    return;
  }

  state.currentData.categories.forEach((category) => {
    const option = document.createElement("option");
    option.value = category.caption;
    option.textContent = category.caption;
    categorySelect.append(option);
  });
}

function populateRiderSelect() {
  const currentValue = riderSelect.value;
  riderSelect.innerHTML = "";

  const allOption = document.createElement("option");
  allOption.value = "";
  allOption.textContent = "Všichni závodníci";
  riderSelect.append(allOption);

  if (!state.currentData?.ridersIndex?.length) {
    return;
  }

  const selectedCategory = categorySelect.value;
  const uniqueNames = [
    ...new Set(
      state.currentData.ridersIndex
        .filter((rider) => !selectedCategory || rider.category === selectedCategory)
        .map((rider) => rider.name)
        .filter(Boolean),
    ),
  ];

  uniqueNames.forEach((name) => {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    riderSelect.append(option);
  });

  if (uniqueNames.includes(currentValue)) {
    riderSelect.value = currentValue;
  } else {
    riderSelect.value = "";
  }
}

function handleCategoryChange() {
  populateRiderSelect();
  renderCurrentResults();
}

function renderChartsPanel(categories, selectedRiderName) {
  if (!state.currentData) {
    return;
  }

  const visibleRiders = categories.flatMap((category) =>
    category.rows.map((row) => ({
      category: category.caption,
      roundColumns: category.roundColumns,
      ...row,
    })),
  );

  if (!visibleRiders.length) {
    return;
  }

  let selectedRider = null;
  if (selectedRiderName) {
    selectedRider = visibleRiders.find((rider) => rider.name === selectedRiderName) ?? null;
  } else if (visibleRiders.length === 1) {
    selectedRider = visibleRiders[0];
  }

  if (!selectedRider) {
    const panel = document.createElement("section");
    panel.className = "charts-panel";
    panel.append(buildEmptyState("Grafy čekají na výběr závodníka", "Vyber kategorii a potom konkrétního závodníka v horních combo boxech."));
    chartsRoot.append(panel);
    return;
  }

  const panel = document.createElement("section");
  panel.className = "charts-panel";

  const header = document.createElement("div");
  header.className = "charts-header";
  header.innerHTML = `
    <div>
      <h2 class="charts-title">${escapeHtml(selectedRider.name)}</h2>
      <p class="charts-subtitle">${escapeHtml(selectedRider.category)} • číslo ${escapeHtml(selectedRider.plate || "—")} • ${escapeHtml(selectedRider.club || "bez klubu")}</p>
    </div>
  `;

  const meta = document.createElement("div");
  meta.className = "charts-meta";
  meta.append(buildChip(`Celkové pořadí ${selectedRider.rank || "—"}`));
  if (selectedRider.motoPoints) {
    meta.append(buildChip(`Moto body ${selectedRider.motoPoints}`));
  }
  meta.append(buildChip(`${countStages(selectedRider)} kol s daty`));
  header.append(meta);
  panel.append(header);

  const stages = buildStageSeries(selectedRider);
  const stageTimeBenchmarks = buildStageBenchmarks(state.currentData, selectedRider.category, "time");
  const stageGateBenchmarks = buildStageBenchmarks(state.currentData, selectedRider.category, "gate");
  const grid = document.createElement("div");
  grid.className = "charts-grid";
  grid.append(
    renderChartCard("Umístění v kolech", "Nižší hodnota znamená lepší výsledek.", stages, "position"),
    renderChartCard("Časy kol", "Zobrazený je cílový čas každého kola v sekundách.", stages, "time", stageTimeBenchmarks),
    renderChartCard("Starty", "Reakční čas na startu v sekundách.", stages, "gate", stageGateBenchmarks),
  );

  panel.append(grid);
  chartsRoot.append(panel);
}

function countStages(rider) {
  return Object.values(rider.cells).filter((cell) => cell?.position || cell?.time || cell?.gate).length;
}

function buildStageSeries(rider) {
  return Object.entries(rider.cells)
    .map(([label, cell]) => ({
      label,
      position: parsePositionValue(cell?.position),
      time: parseLocaleNumber(cell?.time),
      gate: parseLocaleNumber(cell?.gate),
      rawPosition: cell?.position || "—",
      rawTime: cell?.time || "—",
      rawGate: cell?.gate || "—",
    }))
    .filter((stage) => stage.position !== null || stage.time !== null || stage.gate !== null);
}

function buildStageBenchmarks(currentData, categoryName, metric) {
  if (!currentData?.ridersIndex?.length) {
    return null;
  }

  const benchmarkEntries = currentData.ridersIndex
    .filter((rider) => !categoryName || rider.category === categoryName)
    .flatMap((rider) =>
      Object.entries(rider.cells).map(([stageLabel, cell]) => ({
        riderName: rider.name,
        category: rider.category,
        stageLabel,
        value: parseLocaleNumber(cell?.[metric]),
      })),
    )
    .filter((entry) => entry.value !== null);

  if (!benchmarkEntries.length) {
    return null;
  }

  const grouped = new Map();

  benchmarkEntries.forEach((entry) => {
    const current = grouped.get(entry.stageLabel);
    if (!current) {
      grouped.set(entry.stageLabel, { best: entry, worst: entry });
      return;
    }

    if (entry.value < current.best.value) {
      current.best = entry;
    }

    if (entry.value > current.worst.value) {
      current.worst = entry;
    }
  });

  return grouped;
}

function renderChartCard(title, description, stages, metric, summary = null) {
  const card = document.createElement("article");
  card.className = "chart-card";

  const heading = document.createElement("h3");
  heading.textContent = title;
  card.append(heading);

  const copy = document.createElement("p");
  copy.textContent = description;
  card.append(copy);

  if ((metric === "time" || metric === "gate") && summary instanceof Map) {
    const benchmarkBox = document.createElement("div");
    benchmarkBox.className = "chart-benchmarks";

    stages
      .filter((stage) => stage.time !== null)
      .forEach((stage) => {
        const stageBenchmark = summary.get(stage.label);
        if (!stageBenchmark) {
          return;
        }

        const line = document.createElement("p");
        line.className = "secondary-text";
        line.textContent =
          `${stage.label}: nejlepší ${formatSeconds(stageBenchmark.best.value)} s (${stageBenchmark.best.riderName}), ` +
          `nejhorší ${formatSeconds(stageBenchmark.worst.value)} s (${stageBenchmark.worst.riderName})`;
        benchmarkBox.append(line);
      });

    if (benchmarkBox.childElementCount) {
      card.append(benchmarkBox);
    }
  }

  const data = stages
    .map((stage) => ({
      label: stage.label,
      value: stage[metric],
      raw: metric === "position" ? stage.rawPosition : metric === "time" ? stage.rawTime : stage.rawGate,
      benchmark: (metric === "time" || metric === "gate") && summary instanceof Map ? summary.get(stage.label) ?? null : null,
    }))
    .filter((item) => item.value !== null);

  if (!data.length) {
    const empty = document.createElement("p");
    empty.className = "secondary-text";
    empty.textContent = "Pro tento graf nejsou v reportu dostupná data.";
    card.append(empty);
    return card;
  }

  card.append(buildLineChartSvg(data, {
    formatter: (value) => metric === "position" ? String(value) : formatSeconds(value),
    invert: metric === "position",
    pointColor: (metric === "time" || metric === "gate") ? resolveTimePointColor : null,
    segmentColor: (metric === "time" || metric === "gate") ? resolveTimeSegmentColor : null,
    benchmarkOverlay: metric === "time" || metric === "gate",
  }));
  return card;
}

function buildLineChartSvg(data, options = {}) {
  const width = 760;
  const height = 340;
  const padding = { top: 28, right: 44, bottom: 64, left: 70 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;
  const values = data.flatMap((item) => {
    const series = [item.value];
    if (item.benchmark) {
      series.push(item.benchmark.best.value, item.benchmark.worst.value);
    }
    return series;
  });
  let min = Math.min(...values);
  let max = Math.max(...values);

  if (min === max) {
    const offset = min === 0 ? 1 : Math.abs(min * 0.1);
    min -= offset;
    max += offset;
  } else {
    const rangePadding = (max - min) * 0.08;
    min -= rangePadding;
    max += rangePadding;
  }

  const xStep = data.length > 1 ? innerWidth / (data.length - 1) : 0;
  const valueToY = (value) => {
    const ratio = (value - min) / (max - min);
    const adjustedRatio = options.invert ? 1 - ratio : ratio;
    return padding.top + innerHeight - adjustedRatio * innerHeight;
  };

  const points = data.map((item, index) => ({
    ...item,
    x: padding.left + index * xStep,
    y: valueToY(item.value),
    benchmarkYBest: item.benchmark ? valueToY(item.benchmark.best.value) : null,
    benchmarkYWorst: item.benchmark ? valueToY(item.benchmark.worst.value) : null,
  }));

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("class", "chart-svg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Graf průběhu hodnot");

  const baseline = createSvgElement("line", {
    x1: padding.left,
    y1: padding.top + innerHeight,
    x2: padding.left + innerWidth,
    y2: padding.top + innerHeight,
    class: "chart-axis",
  });
  svg.append(baseline);

  const yAxis = createSvgElement("line", {
    x1: padding.left,
    y1: padding.top,
    x2: padding.left,
    y2: padding.top + innerHeight,
    class: "chart-axis",
  });
  svg.append(yAxis);

  [min, (min + max) / 2, max].forEach((tickValue) => {
    const y = valueToY(tickValue);
    svg.append(createSvgElement("line", {
      x1: padding.left,
      y1: y,
      x2: padding.left + innerWidth,
      y2: y,
      class: "chart-grid-line",
    }));
    const tick = createSvgElement("text", {
      x: padding.left - 10,
      y: y + 4,
      "text-anchor": "end",
      class: "chart-label",
    });
    tick.textContent = options.formatter ? options.formatter(tickValue) : String(Math.round(tickValue));
    svg.append(tick);
  });

  if (options.benchmarkOverlay) {
    points.forEach((point) => {
      if (!point.benchmark) {
        return;
      }

      const prefersLeftLabel = point.x > padding.left + innerWidth - 70;
      const labelX = prefersLeftLabel ? point.x - 8 : point.x + 8;
      const labelAnchor = prefersLeftLabel ? "end" : "start";

      svg.append(createSvgElement("line", {
        x1: point.x,
        y1: point.benchmarkYBest,
        x2: point.x,
        y2: point.benchmarkYWorst,
        class: "chart-benchmark-range",
      }));

      svg.append(createSvgElement("circle", {
        cx: point.x,
        cy: point.benchmarkYBest,
        r: 4,
        class: "chart-benchmark-best",
      }));

      svg.append(createSvgElement("circle", {
        cx: point.x,
        cy: point.benchmarkYWorst,
        r: 4,
        class: "chart-benchmark-worst",
      }));

      const bestLabel = createSvgElement("text", {
        x: labelX,
        y: point.benchmarkYBest - 6,
        "text-anchor": labelAnchor,
        class: "chart-benchmark-label chart-benchmark-label-best",
      });
      bestLabel.textContent = `best ${formatSeconds(point.benchmark.best.value)}`;
      svg.append(bestLabel);

      const worstLabel = createSvgElement("text", {
        x: labelX,
        y: point.benchmarkYWorst + 14,
        "text-anchor": labelAnchor,
        class: "chart-benchmark-label chart-benchmark-label-worst",
      });
      worstLabel.textContent = `worst ${formatSeconds(point.benchmark.worst.value)}`;
      svg.append(worstLabel);
    });
  }

  if (typeof options.segmentColor === "function" && points.length > 1) {
    for (let index = 1; index < points.length; index += 1) {
      const previousPoint = points[index - 1];
      const currentPoint = points[index];
      svg.append(createSvgElement("line", {
        x1: previousPoint.x,
        y1: previousPoint.y,
        x2: currentPoint.x,
        y2: currentPoint.y,
        class: "chart-line chart-line-segment",
        stroke: options.segmentColor(previousPoint, currentPoint),
      }));
    }
  } else {
    const polyline = createSvgElement("polyline", {
      points: points.map((point) => `${point.x},${point.y}`).join(" "),
      class: "chart-line",
    });
    svg.append(polyline);
  }

  points.forEach((point) => {
    svg.append(createSvgElement("circle", {
      cx: point.x,
      cy: point.y,
      r: 4.5,
      class: "chart-point",
      fill: typeof options.pointColor === "function" ? options.pointColor(point) : undefined,
    }));

    const valueLabel = createSvgElement("text", {
      x: point.x,
      y: point.y - 10,
      "text-anchor": "middle",
      class: "chart-value",
    });
    valueLabel.textContent = point.raw;
    svg.append(valueLabel);

    const xLabel = createSvgElement("text", {
      x: point.x,
      y: height - 14,
      "text-anchor": "middle",
      class: "chart-label",
    });
    xLabel.textContent = point.label;
    svg.append(xLabel);
  });

  return svg;
}

function createSvgElement(tagName, attributes) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tagName);
  Object.entries(attributes).forEach(([key, value]) => {
    if (value === undefined || value === null) {
      return;
    }
    element.setAttribute(key, String(value));
  });
  return element;
}

function parsePositionValue(value) {
  if (!value) {
    return null;
  }

  const match = value.match(/(\d+)/);
  return match ? Number(match[1]) : null;
}

function parseLocaleNumber(value) {
  if (!value) {
    return null;
  }

  const normalized = value.replace(",", ".").trim();
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatSeconds(value) {
  return value.toFixed(3).replace(".", ",");
}

function resolveTimePointColor(point) {
  if (!point.benchmark) {
    return "#2f80ed";
  }

  return getBenchmarkColor(point.value, point.benchmark.best.value, point.benchmark.worst.value);
}

function resolveTimeSegmentColor(leftPoint, rightPoint) {
  const leftColor = resolveTimePointColor(leftPoint);
  const rightColor = resolveTimePointColor(rightPoint);
  return mixHexColors(leftColor, rightColor);
}

function getBenchmarkColor(value, bestValue, worstValue) {
  if (bestValue === worstValue) {
    return "#2f80ed";
  }

  const ratio = clamp((value - bestValue) / (worstValue - bestValue), 0, 1);
  const bestColor = { r: 47, g: 128, b: 237 };
  const worstColor = { r: 244, g: 114, b: 54 };

  return rgbToHex({
    r: Math.round(bestColor.r + (worstColor.r - bestColor.r) * ratio),
    g: Math.round(bestColor.g + (worstColor.g - bestColor.g) * ratio),
    b: Math.round(bestColor.b + (worstColor.b - bestColor.b) * ratio),
  });
}

function mixHexColors(leftHex, rightHex) {
  const left = hexToRgb(leftHex);
  const right = hexToRgb(rightHex);

  return rgbToHex({
    r: Math.round((left.r + right.r) / 2),
    g: Math.round((left.g + right.g) / 2),
    b: Math.round((left.b + right.b) / 2),
  });
}

function hexToRgb(hex) {
  const normalized = hex.replace("#", "");
  return {
    r: parseInt(normalized.slice(0, 2), 16),
    g: parseInt(normalized.slice(2, 4), 16),
    b: parseInt(normalized.slice(4, 6), 16),
  };
}

function rgbToHex(rgb) {
  return `#${[rgb.r, rgb.g, rgb.b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function buildEmptyState(title = "Zatím tu nejsou žádná data", description = "Nahraj HTML report nebo vyber jiný závod.") {
  const section = document.createElement("section");
  section.className = "empty-state";
  section.innerHTML = `<h2>${escapeHtml(title)}</h2><p>${escapeHtml(description)}</p>`;
  return section;
}

function renderCategory(category) {
  const fragment = categoryTemplate.content.cloneNode(true);
  const card = fragment.querySelector(".category-card");
  const meta = fragment.querySelector(".category-meta");
  const title = fragment.querySelector(".category-title");
  const stats = fragment.querySelector(".category-stats");
  const thead = fragment.querySelector("thead");
  const tbody = fragment.querySelector("tbody");

  meta.textContent = "Kategorie";
  title.textContent = category.caption;
  stats.append(buildChip(`${category.rows.length} zobrazených jezdců`));
  if (category.rowCountLabel) {
    stats.append(buildChip(`${category.rowCountLabel} jezdců v reportu`));
  }
  if (category.roundColumns.length) {
    stats.append(buildChip(`${category.roundColumns.length} sledovaných kol`));
  }

  const headerRow = document.createElement("tr");
  ["Rank", "Plate", "Jezdec", "Klub", "Moto body", ...category.roundColumns].forEach((label) => {
    const th = document.createElement("th");
    th.textContent = label;
    headerRow.append(th);
  });
  thead.append(headerRow);

  category.rows.forEach((row) => {
    const tr = document.createElement("tr");
    tr.append(renderRankCell(row.rank));
    tr.append(renderTextCell(row.plate));
    tr.append(renderRiderCell(row.name, row.riderId));
    tr.append(renderClubCell(row.club));
    tr.append(renderTextCell(row.motoPoints || "—", "secondary-text"));

    category.roundColumns.forEach((header) => {
      tr.append(renderStageTableCell(row.cells[header]));
    });

    tbody.append(tr);
  });

  return card;
}

function buildChip(label) {
  const chip = document.createElement("span");
  chip.className = "chip";
  chip.textContent = label;
  return chip;
}

function renderRankCell(value) {
  const td = document.createElement("td");
  const pill = document.createElement("span");
  pill.className = "rank-pill";
  pill.textContent = value || "—";
  td.append(pill);
  return td;
}

function renderTextCell(value, className = "") {
  const td = document.createElement("td");
  if (className) {
    td.className = className;
  }
  td.textContent = value || "—";
  return td;
}

function renderRiderCell(name, riderId) {
  const td = document.createElement("td");
  const strong = document.createElement("div");
  strong.className = "rider-name";
  strong.textContent = name || "—";
  td.append(strong);

  if (riderId) {
    const meta = document.createElement("div");
    meta.className = "rider-meta";
    meta.textContent = riderId;
    td.append(meta);
  }

  return td;
}

function renderClubCell(club) {
  const td = document.createElement("td");
  const div = document.createElement("div");
  div.className = "club-name";
  div.textContent = club || "—";
  td.append(div);
  return td;
}

function renderStageTableCell(stage) {
  const td = document.createElement("td");
  td.className = "stage-cell";

  const box = document.createElement("div");
  box.className = "stage-box";

  const position = document.createElement("div");
  position.className = "stage-position";
  position.textContent = stage?.position || "—";
  box.append(position);

  const time = document.createElement("div");
  time.className = "stage-time";
  time.textContent = stage?.time || "Bez času";
  box.append(time);

  const gate = document.createElement("div");
  gate.className = "stage-gate";
  gate.textContent = stage?.gate ? `Start: ${stage.gate}` : "Start: —";
  box.append(gate);

  td.append(box);
  return td;
}

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

init();



