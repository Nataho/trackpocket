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

function money(cents) {
  const value = Number(cents) || 0;
  const sign = value < 0 ? '−' : '';
  return `${sign}₱${new Intl.NumberFormat('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(Math.abs(value) / 100)}`;
}

function compactMoney(cents) {
  const value = Number(cents) || 0;
  const sign = value < 0 ? '−' : '';
  const abs = Math.abs(value) / 100;
  if (abs >= 1_000_000) return `${sign}₱${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}m`;
  if (abs >= 1_000) return `${sign}₱${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return `${sign}₱${abs.toFixed(0)}`;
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
  if (!template || !wrap || !svg || !tooltip || !legend || !rangeButtons.length) return;

  let data;
  try {
    data = JSON.parse(template.content.textContent.trim());
  } catch {
    return;
  }
  if (!data?.dates?.length) return;

  const styles = getComputedStyle(document.documentElement);
  const cssVar = (name) => styles.getPropertyValue(name).trim() || '#888888';
  const totalColor = cssVar('--text');
  const palette = [cssVar('--accent'), cssVar('--action'), ...EXTRA_COLORS];
  const series = (data.series || []).map((account, index) => ({
    ...account,
    color: palette[index % palette.length],
    visible: true
  }));
  const state = {
    range: readSavedRange(),
    hoverIndex: null
  };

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

  function render() {
    tooltip.hidden = true;
    state.hoverIndex = null;
    const width = Math.max(280, Math.round(wrap.clientWidth));
    const height = Math.max(180, Math.round(wrap.clientHeight));
    const compact = width < 520;
    const count = Math.min(state.range, data.dates.length);
    const start = data.dates.length - count;
    const dates = data.dates.slice(start);
    const visible = series.filter((account) => account.visible);
    const allValues = [
      ...data.total.values.slice(start),
      ...visible.flatMap((account) => account.values.slice(start))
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
    svg.setAttribute('aria-label', `Balance history for the last ${count} days`);
    svgNode('title', {}, svg).textContent = `Balance over the last ${count} days`;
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
    svgNode(
      'stop',
      { offset: '0%', 'stop-color': cssVar('--accent'), 'stop-opacity': '0.5' },
      gradient
    );
    svgNode(
      'stop',
      { offset: '100%', 'stop-color': cssVar('--accent'), 'stop-opacity': '0' },
      gradient
    );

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
      ).textContent = shortDate(dates[index], state.range > 90);
    }

    const totalPoints = data.total.values
      .slice(start)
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
        .slice(start)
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
      const lastValue = Number(account.values[data.dates.length - 1]);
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
        { name: 'Total', value: data.total.values[start + index], color: totalColor, total: true },
        ...visible.map((account) => ({
          name: account.name,
          value: account.values[start + index],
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
      date.textContent = fullDate(dates[index]);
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
