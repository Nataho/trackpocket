const SVG_NS = 'http://www.w3.org/2000/svg';
const EXTRA_COLORS = [
  '#60a5fa',
  '#a78bfa',
  '#fb7185',
  '#2dd4bf',
  '#f97316',
  '#84cc16',
  '#e879f9',
  '#94a3b8'
];
const RANGES = [30, 90, 365];
const CALENDAR_WEEKS = 53;

function svgNode(name, attributes = {}, parent = null) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (parent) parent.append(node);
  return node;
}

function parseIsoDate(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

function isoDate(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-');
}

function fullDate(iso) {
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  }).format(parseIsoDate(iso));
}

function shortDate(iso, compact = false) {
  return new Intl.DateTimeFormat('en-PH', compact ? { month: 'short' } : { month: 'short', day: 'numeric' }).format(
    parseIsoDate(iso)
  );
}

function windowLabel(startIso, endIso) {
  const start = parseIsoDate(startIso);
  const end = parseIsoDate(endIso);
  const startOptions = { month: 'short', day: 'numeric' };
  if (start.getFullYear() !== end.getFullYear()) startOptions.year = 'numeric';
  const left = new Intl.DateTimeFormat('en-PH', startOptions).format(start);
  const right = new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  }).format(end);
  return left === right ? right : `${left} – ${right}`;
}

function money(cents) {
  const value = Number(cents) || 0;
  const sign = value < 0 ? '−' : '';
  return `${sign}₱${new Intl.NumberFormat('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(Math.abs(value) / 100)}`;
}

function signedMoney(cents) {
  const value = Number(cents) || 0;
  return value > 0 ? `+${money(value)}` : money(value);
}

function compactMoney(cents) {
  const value = Number(cents) || 0;
  const sign = value < 0 ? '−' : '';
  const abs = Math.abs(value) / 100;
  if (abs >= 1_000_000) return `${sign}₱${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}m`;
  if (abs >= 1_000) return `${sign}₱${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return `${sign}₱${abs.toFixed(0)}`;
}

function levelFor(count) {
  if (!count) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  if (count <= 4) return 3;
  return 4;
}

function readSavedRange() {
  try {
    const saved = Number(localStorage.getItem('tp.chartRange'));
    return RANGES.includes(saved) ? saved : 30;
  } catch {
    return 30;
  }
}

function saveRange(range) {
  try {
    localStorage.setItem('tp.chartRange', String(range));
  } catch {
    // Storage may be unavailable.
  }
}

function initChart(root) {
  const template = root.querySelector('template');
  const wrap = root.querySelector('.chart-wrap');
  const svg = root.querySelector('[data-chart-svg]');
  const tooltip = root.querySelector('[data-chart-tooltip]');
  const legend = root.querySelector('[data-chart-legend]');
  const rangeButtons = [...root.querySelectorAll('[data-chart-range]')];
  const windowLabelEl = root.querySelector('[data-chart-window]');
  const todayButton = root.querySelector('[data-chart-today]');
  const calGrid = root.querySelector('[data-calendar-grid]');
  const calMonths = root.querySelector('[data-calendar-months]');
  const calTooltip = root.querySelector('[data-calendar-tooltip]');
  const calScroll = root.querySelector('[data-calendar-scroll]');
  const calSelected = root.querySelector('[data-calendar-selected]');
  const calRecords = root.querySelector('[data-calendar-records]');
  const calNet = root.querySelector('[data-calendar-net]');
  if (!template || !wrap || !svg || !tooltip || !legend || !rangeButtons.length) return;

  let data;
  try {
    data = JSON.parse(template.content.textContent.trim());
  } catch {
    return;
  }
  if (!data?.dates?.length) return;

  const dates = data.dates;
  const dateIndex = new Map(dates.map((date, index) => [date, index]));
  const today = dates[dates.length - 1];

  const styles = getComputedStyle(document.documentElement);
  const cssVar = (name) => styles.getPropertyValue(name).trim() || '#888888';
  const totalColor = cssVar('--text');
  const accent = cssVar('--accent');
  const palette = [accent, cssVar('--action'), ...EXTRA_COLORS];
  const series = (data.series || []).map((account, index) => ({
    ...account,
    color: palette[index % palette.length],
    visible: true
  }));
  const state = {
    range: readSavedRange(),
    anchor: today,
    hoverIndex: null
  };
  const calButtons = new Map();

  function anchorIndex() {
    const index = dateIndex.get(state.anchor);
    return index === undefined ? dates.length - 1 : index;
  }

  function updateRangeButtons() {
    for (const button of rangeButtons) {
      const active = Number(button.dataset.chartRange) === state.range;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function renderLegend() {
    legend.replaceChildren();
    const totalItem = document.createElement('span');
    totalItem.className = 'chart-legend-item';
    const totalLine = document.createElement('span');
    totalLine.className = 'chart-legend-line is-total';
    totalLine.style.background = totalColor;
    totalItem.append(totalLine, document.createTextNode('Total'));
    legend.append(totalItem);

    for (const account of series) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `chart-legend-item${account.visible ? '' : ' is-off'}`;
      item.setAttribute('aria-pressed', account.visible ? 'true' : 'false');
      const line = document.createElement('span');
      line.className = 'chart-legend-line';
      line.style.background = account.color;
      item.append(line, document.createTextNode(account.name));
      item.addEventListener('click', () => {
        account.visible = !account.visible;
        item.classList.toggle('is-off', !account.visible);
        item.setAttribute('aria-pressed', account.visible ? 'true' : 'false');
        state.hoverIndex = null;
        render();
      });
      legend.append(item);
    }
  }

  /* ---------- Activity calendar ---------- */

  function hideCalendarTooltip() {
    if (calTooltip) calTooltip.hidden = true;
  }

  function showCalendarTooltip(button, iso, count) {
    if (!calTooltip) return;
    const index = dateIndex.get(iso);
    const net =
      index !== undefined
        ? Number(data.total.values[index]) - (index > 0 ? Number(data.total.values[index - 1]) : 0)
        : 0;
    calTooltip.replaceChildren();
    const strong = document.createElement('strong');
    strong.textContent = fullDate(iso);
    const span = document.createElement('span');
    span.textContent = count
      ? `${count} record${count === 1 ? '' : 's'} · net ${signedMoney(net)}`
      : 'No records';
    calTooltip.append(strong, span);
    calTooltip.hidden = false;

    const side = calTooltip.parentElement;
    if (!side) return;
    const sideRect = side.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    const tipWidth = calTooltip.offsetWidth || 150;
    let left = buttonRect.left - sideRect.left + buttonRect.width / 2;
    left = Math.max(tipWidth / 2 + 2, Math.min(left, sideRect.width - tipWidth / 2 - 2));
    const top = Math.max(22, buttonRect.top - sideRect.top - 4);
    calTooltip.style.left = `${left}px`;
    calTooltip.style.top = `${top}px`;
  }

  function handleCalendarKey(event, iso) {
    const steps = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
    const delta = steps[event.key];
    if (!delta) return;
    const index = dateIndex.get(iso);
    const target = index === undefined ? null : dates[index + delta];
    const targetButton = target ? calButtons.get(target) : null;
    if (!targetButton) return;
    event.preventDefault();
    setAnchor(target);
    targetButton.focus();
  }

  function buildCalendar() {
    if (!calGrid || !calMonths) return;
    const endDate = parseIsoDate(today);
    const gridEnd = new Date(
      endDate.getFullYear(),
      endDate.getMonth(),
      endDate.getDate() + (6 - endDate.getDay()),
      12
    );
    const gridStart = new Date(
      gridEnd.getFullYear(),
      gridEnd.getMonth(),
      gridEnd.getDate() - (CALENDAR_WEEKS - 1) * 7,
      12
    );
    const monthFormatter = new Intl.DateTimeFormat('en-PH', { month: 'short' });
    let lastMonth = -1;

    for (let week = 0; week < CALENDAR_WEEKS; week += 1) {
      const weekStart = new Date(
        gridStart.getFullYear(),
        gridStart.getMonth(),
        gridStart.getDate() + week * 7,
        12
      );
      const monthSpan = document.createElement('span');
      monthSpan.className = 'calendar-month';
      const month = weekStart.getMonth();
      if (month !== lastMonth) {
        monthSpan.textContent = monthFormatter.format(weekStart);
        lastMonth = month;
      }
      calMonths.append(monthSpan);

      const weekEl = document.createElement('div');
      weekEl.className = 'calendar-week';
      for (let row = 0; row < 7; row += 1) {
        const cellDate = new Date(
          gridStart.getFullYear(),
          gridStart.getMonth(),
          gridStart.getDate() + week * 7 + row,
          12
        );
        const iso = isoDate(cellDate);
        const future = iso > today;
        const index = dateIndex.get(iso);
        const count = index !== undefined ? Number(data.counts?.[index] || 0) : 0;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `calendar-day level-${levelFor(count)}`;
        if (iso === today) button.classList.add('is-today');
        button.dataset.date = iso;
        button.tabIndex = -1;

        if (future || index === undefined) {
          button.disabled = true;
          button.classList.add('is-future');
          button.setAttribute('aria-label', future ? `${fullDate(iso)} (future)` : fullDate(iso));
        } else {
          button.setAttribute('aria-label', `${fullDate(iso)}: ${count} record${count === 1 ? '' : 's'}`);
          button.addEventListener('click', () => setAnchor(iso));
          button.addEventListener('mouseenter', () => showCalendarTooltip(button, iso, count));
          button.addEventListener('mouseleave', hideCalendarTooltip);
          button.addEventListener('focus', () => showCalendarTooltip(button, iso, count));
          button.addEventListener('blur', hideCalendarTooltip);
          button.addEventListener('keydown', (event) => handleCalendarKey(event, iso));
          calButtons.set(iso, button);
        }
        weekEl.append(button);
      }
      calGrid.append(weekEl);
    }

    if (calScroll) {
      requestAnimationFrame(() => {
        calScroll.scrollLeft = calScroll.scrollWidth;
      });
      calScroll.addEventListener('scroll', hideCalendarTooltip, { passive: true });
    }
    window.addEventListener('scroll', hideCalendarTooltip, { passive: true });
  }

  function setAnchor(iso) {
    if (!dateIndex.has(iso)) return;
    state.anchor = iso;
    state.hoverIndex = null;
    hideCalendarTooltip();
    render();
  }

  function syncDateUi(startIndex, endIndex) {
    hideCalendarTooltip();
    if (windowLabelEl) {
      windowLabelEl.textContent = `Showing ${windowLabel(dates[startIndex], dates[endIndex])}`;
    }
    if (todayButton) todayButton.hidden = state.anchor === today;

    for (const [iso, button] of calButtons) {
      const selected = iso === state.anchor;
      button.classList.toggle('is-selected', selected);
      button.tabIndex = selected ? 0 : -1;
    }

    const index = anchorIndex();
    const count = Number(data.counts?.[index] || 0);
    const net =
      Number(data.total.values[index]) - (index > 0 ? Number(data.total.values[index - 1]) : 0);
    if (calSelected) calSelected.textContent = fullDate(state.anchor);
    if (calRecords) calRecords.textContent = String(count);
    if (calNet) calNet.textContent = signedMoney(net);
  }

  /* ---------- Line chart ---------- */

  function render() {
    tooltip.hidden = true;
    hideCalendarTooltip();
    state.hoverIndex = null;

    const endIndex = anchorIndex();
    const startIndex = Math.max(0, endIndex - (state.range - 1));
    const count = endIndex - startIndex + 1;
    const windowDates = dates.slice(startIndex, endIndex + 1);
    const width = Math.max(280, Math.round(wrap.clientWidth));
    const height = Math.max(180, Math.round(wrap.clientHeight));
    const compact = width < 520;
    const visible = series.filter((account) => account.visible);
    const allValues = [
      ...data.total.values.slice(startIndex, endIndex + 1),
      ...visible.flatMap((account) => account.values.slice(startIndex, endIndex + 1))
    ].map(Number);
    let min = Math.min(...allValues);
    let max = Math.max(...allValues);
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      min = 0;
      max = 100;
    }
    const rawMin = min;
    const rawMax = max;
    if (min === max) {
      const pad = Math.max(100, Math.abs(min) * 0.08);
      min -= pad;
      max += pad;
    } else {
      const pad = Math.max(100, (max - min) * 0.09);
      min -= pad;
      max += pad;
      // Keep a zero baseline readable when every wallet is positive or negative.
      if (rawMin >= 0 && min < 0) min = 0;
      if (rawMax <= 0 && max > 0) max = 0;
    }

    const padLeft = compact ? 43 : 52;
    const padRight = compact ? 11 : 16;
    const padTop = 13;
    const padBottom = 27;
    const chartWidth = width - padLeft - padRight;
    const chartHeight = height - padTop - padBottom;
    const xAt = (index) => padLeft + (count <= 1 ? chartWidth / 2 : (index / (count - 1)) * chartWidth);
    const yAt = (value) => padTop + ((max - value) / (max - min)) * chartHeight;

    svg.replaceChildren();
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.setAttribute(
      'aria-label',
      `Balance history from ${fullDate(windowDates[0])} to ${fullDate(windowDates[count - 1])}`
    );
    svgNode('title', {}, svg).textContent = `Balance from ${fullDate(windowDates[0])} to ${fullDate(
      windowDates[count - 1]
    )}`;
    svgNode(
      'desc',
      {},
      svg
    ).textContent = 'One line for the total balance and one for each active wallet.';

    const defs = svgNode('defs', {}, svg);
    const gradientId = `chart-area-${Math.random().toString(36).slice(2)}`;
    const gradient = svgNode(
      'linearGradient',
      { id: gradientId, x1: '0', y1: '0', x2: '0', y2: '1' },
      defs
    );
    svgNode('stop', { offset: '0%', 'stop-color': accent, 'stop-opacity': '0.5' }, gradient);
    svgNode('stop', { offset: '100%', 'stop-color': accent, 'stop-opacity': '0' }, gradient);

    const tickCount = compact ? 4 : 5;
    for (let tick = 0; tick < tickCount; tick += 1) {
      const ratio = tick / (tickCount - 1);
      const value = max - (max - min) * ratio;
      const y = padTop + chartHeight * ratio;
      svgNode(
        'line',
        {
          x1: padLeft,
          y1: y,
          x2: width - padRight,
          y2: y,
          class: 'chart-grid-line'
        },
        svg
      );
      svgNode(
        'text',
        {
          x: padLeft - 7,
          y: y + 3,
          'text-anchor': 'end',
          class: 'chart-axis-label'
        },
        svg
      ).textContent = compactMoney(value);
    }

    if (min < 0 && max > 0) {
      const zeroY = yAt(0);
      svgNode(
        'line',
        {
          x1: padLeft,
          y1: zeroY,
          x2: width - padRight,
          y2: zeroY,
          class: 'chart-zero-line'
        },
        svg
      );
    }

    const labelIndexes = new Set();
    if (compact) {
      labelIndexes.add(0);
      labelIndexes.add(Math.floor((count - 1) / 2));
      labelIndexes.add(count - 1);
    } else {
      for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
        labelIndexes.add(Math.round((count - 1) * fraction));
      }
    }
    for (const index of [...labelIndexes].sort((a, b) => a - b)) {
      if (index < 0 || index >= count) continue;
      const anchor = index === 0 ? 'start' : index === count - 1 ? 'end' : 'middle';
      svgNode(
        'text',
        {
          x: xAt(index),
          y: height - 7,
          'text-anchor': anchor,
          class: 'chart-axis-label'
        },
        svg
      ).textContent = shortDate(windowDates[index], state.range > 90);
    }

    const totalPoints = data.total.values
      .slice(startIndex, endIndex + 1)
      .map((value, index) => [xAt(index), yAt(Number(value))]);
    if (totalPoints.length) {
      const bottom = padTop + chartHeight;
      const areaPath = [
        `M ${totalPoints[0][0]} ${bottom}`,
        ...totalPoints.map(([x, y]) => `L ${x} ${y}`),
        `L ${totalPoints[totalPoints.length - 1][0]} ${bottom}`,
        'Z'
      ].join(' ');
      svgNode(
        'path',
        {
          d: areaPath,
          fill: `url(#${gradientId})`,
          class: 'chart-area'
        },
        svg
      );
    }

    for (const account of visible) {
      const points = account.values
        .slice(startIndex, endIndex + 1)
        .map((value, index) => [xAt(index), yAt(Number(value))]);
      if (points.length < 2) continue;
      svgNode(
        'path',
        {
          d: points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'} ${x} ${y}`).join(' '),
          stroke: account.color,
          class: 'chart-line'
        },
        svg
      );
    }

    if (totalPoints.length) {
      svgNode(
        'path',
        {
          d: totalPoints
            .map(([x, y], index) => `${index === 0 ? 'M' : 'L'} ${x} ${y}`)
            .join(' '),
          stroke: totalColor,
          class: 'chart-line chart-line--total'
        },
        svg
      );
      const [lastX, lastY] = totalPoints[totalPoints.length - 1];
      svgNode(
        'circle',
        {
          cx: lastX,
          cy: lastY,
          r: 4,
          fill: totalColor,
          class: 'chart-last-dot chart-last-dot--total'
        },
        svg
      );
    }
    for (const account of visible) {
      const lastValue = Number(account.values[endIndex]);
      svgNode(
        'circle',
        {
          cx: xAt(count - 1),
          cy: yAt(lastValue),
          r: 2.8,
          fill: account.color,
          class: 'chart-last-dot'
        },
        svg
      );
    }

    const crosshair = svgNode(
      'line',
      {
        y1: padTop,
        y2: padTop + chartHeight,
        class: 'chart-crosshair',
        visibility: 'hidden'
      },
      svg
    );
    const hoverDots = svgNode('g', {}, svg);
    const overlay = svgNode(
      'rect',
      {
        x: padLeft,
        y: padTop,
        width: chartWidth,
        height: chartHeight,
        fill: 'transparent',
        style: 'cursor: crosshair'
      },
      svg
    );

    function hideTooltip() {
      state.hoverIndex = null;
      tooltip.hidden = true;
      crosshair.setAttribute('visibility', 'hidden');
      hoverDots.replaceChildren();
    }

    function showAt(index) {
      if (index < 0 || index >= count) return;
      state.hoverIndex = index;
      const x = xAt(index);
      crosshair.setAttribute('x1', String(x));
      crosshair.setAttribute('x2', String(x));
      crosshair.setAttribute('visibility', 'visible');
      hoverDots.replaceChildren();
      const rows = [
        {
          name: 'Total',
          value: data.total.values[startIndex + index],
          color: totalColor,
          total: true
        },
        ...visible.map((account) => ({
          name: account.name,
          value: account.values[startIndex + index],
          color: account.color
        }))
      ];
      for (const row of rows) {
        svgNode(
          'circle',
          {
            cx: x,
            cy: yAt(Number(row.value)),
            r: 3.2,
            fill: row.color,
            class: 'chart-hover-dot'
          },
          hoverDots
        );
      }

      tooltip.replaceChildren();
      const date = document.createElement('div');
      date.className = 'chart-tooltip-date';
      date.textContent = fullDate(windowDates[index]);
      tooltip.append(date);
      for (const row of rows) {
        const line = document.createElement('div');
        line.className = `chart-tooltip-row${row.total ? ' is-total' : ''}`;
        const dot = document.createElement('span');
        dot.className = 'chart-tooltip-dot';
        dot.style.background = row.color;
        const name = document.createElement('span');
        name.className = 'chart-tooltip-name';
        name.textContent = row.name;
        const value = document.createElement('span');
        value.className = 'chart-tooltip-value';
        value.textContent = money(row.value);
        line.append(dot, name, value);
        tooltip.append(line);
      }
      tooltip.hidden = false;
      const tooltipWidth = tooltip.offsetWidth || 190;
      let left = x + 14;
      if (left + tooltipWidth > width - 6) left = x - tooltipWidth - 14;
      tooltip.style.left = `${Math.max(6, Math.min(left, width - tooltipWidth - 6))}px`;
      tooltip.style.top = '7px';
    }

    function indexFromEvent(event) {
      const rect = svg.getBoundingClientRect();
      const localX = event.clientX - rect.left;
      const ratio = (localX - padLeft) / chartWidth;
      return Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))));
    }

    overlay.addEventListener('pointermove', (event) => showAt(indexFromEvent(event)));
    overlay.addEventListener('pointerdown', (event) => showAt(indexFromEvent(event)));
    overlay.addEventListener('pointerleave', hideTooltip);
    overlay.addEventListener('pointercancel', hideTooltip);
    svg.addEventListener('pointerleave', hideTooltip);

    syncDateUi(startIndex, endIndex);
  }

  let frame = 0;
  function scheduleRender() {
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = 0;
      render();
    });
  }

  for (const button of rangeButtons) {
    button.addEventListener('click', () => {
      const range = Number(button.dataset.chartRange);
      if (!RANGES.includes(range)) return;
      state.range = range;
      saveRange(range);
      updateRangeButtons();
      render();
    });
  }

  todayButton?.addEventListener('click', () => {
    setAnchor(today);
    if (calScroll) calScroll.scrollLeft = calScroll.scrollWidth;
  });

  buildCalendar();
  renderLegend();
  updateRangeButtons();
  render();

  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(scheduleRender);
    observer.observe(wrap);
  } else {
    window.addEventListener('resize', scheduleRender);
  }
}

export function initBalanceCharts() {
  for (const root of document.querySelectorAll('[data-balance-chart]')) initChart(root);
}
