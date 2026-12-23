import { DAY } from './model.mjs';

const shortDate = new Intl.DateTimeFormat('sv-SE', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const monthDate = new Intl.DateTimeFormat('sv-SE', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const yearDate = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeZone: 'UTC' });
const valueFormat = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const active = new Map();
const observer = new ResizeObserver(entries => {
  for (const entry of entries) active.get(entry.target)?.();
});

export function clearCharts() {
  for (const element of active.keys()) observer.unobserve(element);
  active.clear();
}

export function drawChart(target, { points, series, start, end, lines = [], markers = [], threshold, label, compact = false }) {
  const frame = document.createElement('div');
  frame.className = 'chart';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', label + '. Använd piltangenterna för att läsa värden.');
  canvas.tabIndex = 0;
  const tooltip = document.createElement('div');
  tooltip.className = 'tooltip';
  tooltip.id = target.id + '-value';
  tooltip.hidden = true;
  tooltip.setAttribute('role', 'status');
  tooltip.setAttribute('aria-live', 'polite');
  canvas.setAttribute('aria-describedby', tooltip.id);
  frame.append(canvas, tooltip);
  target.replaceChildren(frame);
  const context = canvas.getContext('2d');
  if (!context) return;
  const allValues = [
    ...points.flatMap(point => Object.values(point.values)),
    ...markers.flatMap(point => Object.values(point.values)),
    threshold,
  ].filter(Number.isFinite);
  let minimum = Math.min(...allValues, 50);
  let maximum = Math.max(...allValues, minimum + 1);
  if (compact || maximum < 10) minimum = 0;
  const intervals = compact ? 2 : 4;
  const roughStep = (maximum - minimum) / intervals;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = ([1, 2, 2.5, 5, 10].find(candidate => candidate * magnitude >= roughStep) || 10) * magnitude;
  minimum = Math.floor(minimum / step) * step;
  maximum = Math.ceil(maximum / step) * step;
  if (minimum === maximum) maximum += step;
  let width, height, x, y, plot, focused = null;
  const navigation = points.filter(point => series.some(item => Number.isFinite(point.values[item.key])));
  const events = markers.filter(point => series.some(item => Number.isFinite(point.values[item.key])));

  function paint() {
    width = frame.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    plot = { left: compact ? 27 : 42, right: width - 10, top: compact ? 9 : 23, bottom: height - (compact ? 14 : 27) };
    x = at => plot.left + (at - start) / Math.max(1, end - start) * (plot.right - plot.left);
    y = value => plot.bottom - (value - minimum) / (maximum - minimum) * (plot.bottom - plot.top);
    context.font = compact ? '9px Segoe UI, sans-serif' : '11px Segoe UI, sans-serif';
    context.textBaseline = 'middle';
    context.textAlign = 'right';
    for (let value = minimum; value <= maximum + 1e-8; value += step) {
      context.strokeStyle = '#e6e5df';
      context.fillStyle = '#5b6272';
      context.beginPath();
      context.moveTo(plot.left, y(value));
      context.lineTo(plot.right, y(value));
      context.stroke();
      context.fillText(Number(value.toFixed(2)).toLocaleString('sv-SE') + ' %', plot.left - 4, y(value));
    }
    if (Number.isFinite(threshold)) {
      context.strokeStyle = '#83899a';
      context.setLineDash([4, 3]);
      context.beginPath();
      context.moveTo(plot.left, y(threshold));
      context.lineTo(plot.right, y(threshold));
      context.stroke();
      context.setLineDash([]);
    }
    if (!compact) {
      const duration = end - start;
      const format = duration < 150 ? shortDate : duration < 1300 ? monthDate : yearDate;
      const ticks = Math.min(7, Math.floor(width / 105) + 1);
      const years = new Set();
      for (let i = 0; i < ticks; i++) {
        const time = Math.round(start + duration * i / (ticks - 1));
        const tick = format.format(time * DAY);
        if (years.has(tick)) continue;
        years.add(tick);
        context.fillStyle = '#5b6272';
        context.textAlign = i === 0 ? 'left' : i === ticks - 1 ? 'right' : 'center';
        context.fillText(tick, x(time), height - 8);
      }
    }
    for (const line of lines) {
      context.strokeStyle = '#a0a5b2';
      context.setLineDash([3, 4]);
      context.beginPath();
      context.moveTo(x(line.at), plot.top);
      context.lineTo(x(line.at), plot.bottom);
      context.stroke();
      context.setLineDash([]);
      if (!compact && line.label) {
        context.fillStyle = '#51596d';
        context.textAlign = x(line.at) > width - 65 ? 'right' : 'left';
        context.fillText(line.label, x(line.at), 9);
      }
    }
    for (const item of series) {
      context.strokeStyle = item.color;
      context.lineWidth = compact ? 1.65 : 2.25;
      context.lineJoin = 'round';
      context.lineCap = 'round';
      context.beginPath();
      let linked = false;
      const latest = navigation.findLast(point => Number.isFinite(point.values[item.key]));
      for (const point of points) {
        const value = point.values[item.key];
        if (!Number.isFinite(value)) {
          linked = false;
          continue;
        }
        if (linked && !point.breakBefore) context.lineTo(x(point.at), y(value));
        else context.moveTo(x(point.at), y(value));
        linked = true;
      }
      context.stroke();
      context.lineWidth = 1;
      context.fillStyle = item.color;
      if (latest) {
        context.beginPath();
        context.arc(x(latest.at), y(latest.values[item.key]), compact ? 2.4 : 3.2, 0, 2 * Math.PI);
        context.fill();
      }
      for (const point of events) {
        const value = point.values[item.key];
        if (!Number.isFinite(value)) continue;
        const cx = x(point.at), cy = y(value), radius = compact ? 2.6 : 4.5;
        context.beginPath();
        context.moveTo(cx, cy - radius);
        context.lineTo(cx + radius, cy);
        context.lineTo(cx, cy + radius);
        context.lineTo(cx - radius, cy);
        context.closePath();
        context.fill();
      }
    }
    if (focused) {
      context.strokeStyle = '#737d93';
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(x(focused.at), plot.top);
      context.lineTo(x(focused.at), plot.bottom);
      context.stroke();
    }
  }

  function read(point) {
    focused = point;
    paint();
    tooltip.hidden = !point;
    if (!point) return;
    const title = document.createElement('strong');
    title.textContent = point.label || fullDate.format(point.at * DAY);
    tooltip.replaceChildren(title);
    for (const item of series) {
      if (!Number.isFinite(point.values[item.key])) continue;
      const line = document.createElement('div');
      line.textContent = item.name + ' · ' + valueFormat.format(point.values[item.key]) + ' %';
      tooltip.append(line);
    }
    const at = x(point.at);
    tooltip.style.left = Math.max(1, Math.min(at + 7, frame.clientWidth - tooltip.offsetWidth - 1)) + 'px';
    tooltip.style.top = '12px';
  }

  const selectable = [...navigation, ...events].sort((a, b) => a.at - b.at);
  canvas.addEventListener('pointermove', event => {
    if (!selectable.length || !x) return;
    const offset = event.clientX - canvas.getBoundingClientRect().left;
    const nearest = selectable.reduce((best, point) =>
      Math.abs(x(point.at) - offset) <= Math.abs(x(best.at) - offset) ? point : best);
    if (nearest !== focused) read(nearest);
  });
  canvas.addEventListener('pointerleave', () => read(null));
  canvas.addEventListener('focus', () => read(selectable.at(-1)));
  canvas.addEventListener('blur', () => read(null));
  canvas.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Escape') return read(null);
    let index = selectable.indexOf(focused);
    if (event.key === 'Home') index = 0;
    if (event.key === 'End') index = selectable.length - 1;
    if (event.key === 'ArrowLeft') index--;
    if (event.key === 'ArrowRight') index++;
    read(selectable[Math.max(0, Math.min(index, selectable.length - 1))]);
  });
  active.set(frame, paint);
  observer.observe(frame);
  paint();
}
