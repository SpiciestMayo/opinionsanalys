import {
  BLOCKS, CORE, DAY, ELECTIONS, METHODS, PARTIES, cycleAt, displayValues,
  effectsAt, electionComparison, estimate, houseResiduals, latestByHouse, monthsBefore, prepare, share,
} from './model.mjs';
import { clearCharts, drawChart } from './chart.mjs';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const safeUrl = value => /^https?:\/\//i.test(value) ? esc(value) : '#metod';
const number = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const two = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = new Intl.NumberFormat('sv-SE', { signDisplay: 'exceptZero', minimumFractionDigits: 1, maximumFractionDigits: 1 });
const dates = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeZone: 'UTC' });
const fmt = value => Number.isFinite(value) ? number.format(value) : '–';
const percent = value => Number.isFinite(value) ? fmt(value) + ' %' : '–';
const dateText = at => dates.format(at * DAY);
const signedText = value => Number.isFinite(value) ? signed.format(value) : '–';
const colorClass = value => value > .049 ? 'positive' : value < -.049 ? 'negative' : '';
const match = (start, end) => item => item.at >= start && item.at <= end;
const state = { method: 'weighted', unit: 'votes', adjust: false, years: 1, historyStart: null, election: 2026 };
const houseCache = new Map();
const modelCache = new Map();
let data, polls, exits, residuals;

function getEffects(at) {
  if (!houseCache.has(at)) houseCache.set(at, effectsAt(residuals, at));
  return houseCache.get(at);
}

function model(at, cycle) {
  const key = [at, cycle, state.method, state.adjust].join('/');
  if (!modelCache.has(key)) {
    modelCache.set(key, estimate(polls.filter(poll => poll.cycle === cycle), at,
      state.method, state.adjust ? getEffects(at) : {}));
  }
  return modelCache.get(key);
}

function partyInfo(key) {
  return PARTIES[key] || { name: key, color: '#596479' };
}

function blockValues(point) {
  const values = displayValues(point, state.unit);
  return Object.fromEntries(BLOCKS
    .map(group => [group.key, share(values, group.parties)]));
}

function countSeats(seats, parties) {
  return seats ? parties.reduce((total, party) => total + (seats[party] || 0), 0) : null;
}

function legend(container, series, election = false) {
  container.innerHTML = series.map(item =>
    `<span${item.title ? ' title="' + esc(item.title) + '"' : ''}><i class="${item.stripe ? 'striped' : ''}" style="--tone:${item.color}${item.stripe ? ';--stripe:' + item.stripe : ''}"></i>${esc(item.name)}</span>`).join('')
    + (election ? '<span><i class="diamond" style="--tone:#57627a"></i>Valresultat</span>' : '');
}

function renderSummary(latest) {
  $('summary-date').textContent = latest ? dateText(latest.at) : 'Inga mätningar';
  const metrics = latest ? blockValues(latest) : {};
  const showSeats = state.unit === 'seats' && latest?.seats;
  const cards = BLOCKS.map(group => {
    const value = metrics[group.key];
    const seats = showSeats ? countSeats(latest.seats, group.parties) : null;
    return `<div class="block-metric" style="--tone:${group.tone}">
      <div class="metric-label">${group.name}</div>
      <div class="metric-value">${fmt(value)}${Number.isFinite(value) ? '<span>%</span>' : ''}</div>
      <div class="metric-detail">${group.parties.join(' · ')}${seats === null ? '' : ' · ' + seats + ' mandat'}</div>
      <div class="block-bar" aria-hidden="true"><span style="width:${value || 0}%"></span>${showSeats ? '<i></i>' : ''}</div>
    </div>`;
  }).join('');
  $('summary-content').innerHTML = `<div class="block-metrics">${cards}</div>`;
  $('summary-method').textContent = latest
    ? latest.included.length + ' mätningar · ' + latest.institutes.length + ' institut' + (showSeats ? ' · 175 mandat för majoritet' : '')
    : 'Valperioden har ännu inga mätningar i källan.';
}

function historyRange(start, end) {
  const last = Math.max(start, end - 1);
  const requested = state.years ? monthsBefore(end, state.years * 12) : state.historyStart;
  const picked = Math.max(start, Math.min(last, requested));
  const label = dateText(picked);
  for (const range of document.querySelectorAll('.history-range')) {
    const control = range.querySelector('input');
    control.min = start;
    control.max = last;
    control.value = picked;
    control.setAttribute('aria-valuetext', label);
    range.querySelector('output').value = label;
    range.querySelector('.history-end').textContent = 'Till ' + dateText(end);
    for (const button of range.querySelectorAll('.history-presets button')) {
      button.setAttribute('aria-pressed', Number(button.dataset.years) === state.years);
    }
  }
  return picked;
}

function seriesFor() {
  const end = polls.at(-1).at;
  const start = historyRange(polls[0].at - 1, end);
  const sampleStep = end - start > 240 ? 7 : 1;
  const timeline = new Set([start, end]);
  polls.filter(match(start, end)).forEach(poll => timeline.add(poll.at));
  ELECTIONS.filter(match(start, end)).forEach(item => {
    timeline.add(item.at);
    if (item.at < end) timeline.add(item.at + 1);
  });
  for (let at = start; at <= end; at += sampleStep) timeline.add(at);
  let priorCycle;
  const points = [...timeline].sort((a, b) => a - b).map(at => {
    const cycle = cycleAt(at);
    const point = model(at, cycle);
    const breakBefore = priorCycle !== cycle;
    priorCycle = cycle;
    return { at, point, breakBefore };
  });
  const markers = ELECTIONS.filter(election => election.votes)
    .filter(match(start, end)).map(election => ({
      ...election, label: 'Valresultat ' + election.year,
    }));
  const lines = markers.map(item => ({ at: item.at, label: 'Val ' + item.year }));
  return { points, markers, lines, start, end };
}

function renderCharts(latest, cycle) {
  clearCharts();
  const series = seriesFor();
  const modeText = state.unit === 'votes' ? 'Andel av rösterna' : 'Andel av riksdagens 349 mandat';
  $('trend-description').textContent = modeText + ' över tid med ' + METHODS[state.method].label.toLowerCase() + '.';
  $('party-description').textContent = modeText + '. Partikorten har egna y-skalor och visar förändringen över cirka 30 dagar.'
    + (state.unit === 'votes' ? ' Det streckade riktmärket visar 4-procentsspärren där den ryms i diagrammet.' : '');
  legend($('block-legend'), BLOCKS, series.markers.length > 0);
  drawChart($('block-chart'), {
    ...series,
    points: series.points.map(item => ({ ...item, values: item.point ? blockValues(item.point) : {} })),
    markers: series.markers.map(item => ({ ...item, values: blockValues(item) })),
    series: BLOCKS, threshold: state.unit === 'seats' ? 50 : undefined, label: 'Blockens utveckling',
  });
  const current = latest ? displayValues(latest, state.unit) : {};
  const previous = latest && model(latest.at - 30, cycle);
  const previousValues = previous ? displayValues(previous, state.unit) : {};
  $('party-grid').innerHTML = Object.keys(PARTIES).filter(party => CORE.includes(party)).map(party => {
    const info = partyInfo(party);
    const delta = Number.isFinite(current[party]) && Number.isFinite(previousValues[party])
      ? current[party] - previousValues[party] : null;
    return `<article class="party panel" style="--tone:${info.color}"><h3><span class="party-code">${party}</span>${info.name}</h3>
      <div class="party-number"><div class="metric-value">${fmt(current[party])}${Number.isFinite(current[party]) ? '<span>%</span>' : ''}</div>
      <div class="change ${colorClass(delta)}">${Number.isFinite(delta) ? signedText(delta) + ' pe' : '–'}</div></div>
      <div id="chart-${party}"></div></article>`;
  }).join('');
  const partyPoints = series.points.map(item => ({ ...item, values: item.point ? displayValues(item.point, state.unit) : {} }));
  const partyMarkers = series.markers.map(item => ({ ...item, values: displayValues(item, state.unit) }));
  const partiesInRange = new Set([...partyPoints, ...partyMarkers].flatMap(item => Object.keys(item.values)));
  const minor = [...partiesInRange].filter(party => party !== 'ÖVR' && !CORE.includes(party)).sort();
  const keys = [...Object.keys(PARTIES).filter(party => CORE.includes(party)), ...minor];
  const legendSeries = keys.map(party => ({ name: party, title: partyInfo(party).name, color: partyInfo(party).color }));
  legend($('party-legend'), legendSeries, partyMarkers.length > 0);
  function chartParties(element, keys, { label, compact = false, domain } = {}) {
    const keysOnly = item => ({
      ...item, values: Object.fromEntries(keys.map(party => [party, item.values[party]])),
    });
    const partySeries = keys.map(party => ({ key: party, ...partyInfo(party) }));
    drawChart(element, {
      ...series, points: partyPoints.map(keysOnly), markers: partyMarkers.map(keysOnly), series: partySeries,
      threshold: state.unit === 'votes' ? 4 : undefined,
      label: label || partySeries[0].name, compact, domain,
    });
  }
  chartParties($('party-chart'), keys, { label: 'Alla partiers utveckling' });
  chartParties($('party-zoom'), keys, { label: 'Partiernas utveckling mellan 0 och 10 procent', domain: { min: 0, max: 10, step: 2 } });
  CORE.forEach(party => chartParties($('chart-' + party), [party], { compact: true }));
}

function comparisonTable() {
  const years = ELECTIONS.filter(item => item.year >= 2018 && item.votes);
  return `<details class="compare"><summary>Jämför snittmetoder över tre val</summary><div class="table-wrap">
    <table aria-label="Snittmetodernas medelabsolutfel"><thead><tr><th scope="col">Metod</th>
      ${years.map(item => `<th scope="col">${item.year}</th>`).join('')}<th scope="col">Snitt</th></tr></thead><tbody>
      ${Object.entries(METHODS).map(([method, info]) => {
        const scores = years.map(item => electionComparison(polls, item, method,
          state.adjust ? getEffects(item.at - 1) : {})?.mae);
        const measured = scores.filter(Number.isFinite);
        const avg = measured.length ? measured.reduce((total, score) => total + score, 0) / measured.length : null;
        return `<tr><th scope="row">${info.label}</th>${[...scores, avg].map(score => `<td>${Number.isFinite(score) ? two.format(score) + ' pe' : '–'}</td>`).join('')}</tr>`;
      }).join('')}
    </tbody></table></div><p class="table-note">Medelabsolutfel över de åtta riksdagspartierna på dagen före respektive val. Lägre är närmare valresultatet.</p></details>`;
}

function renderElection() {
  const election = ELECTIONS.find(item => item.year === state.election);
  const source = `<a href="${safeUrl(election.source)}">Valmyndigheten ↗</a>`;
  if (!election.votes) {
    $('election-results').innerHTML = `<div class="analysis-head"><div><h3>Riksdagsvalet ${election.year}</h3>
      <p>Valdag ${dateText(election.at)}. Inget slutligt valresultat ännu.</p></div></div>${source}${comparisonTable()}`;
    return;
  }
  const result = electionComparison(polls, election, state.method, state.adjust ? getEffects(election.at - 1) : {});
  const exit = exits.find(item => item.cycle === election.year);
  const rows = [
    ...BLOCKS,
    ...[...CORE, ...Object.keys(election.votes).filter(party => !CORE.includes(party))]
      .map(party => ({ name: party, parties: [party], color: partyInfo(party).color })),
  ].map(item => {
    const isBlock = item.parties.length > 1;
    const projection = result ? share(result.point.votes, item.parties) : null;
    const outcome = share(election.votes, item.parties);
    const error = Number.isFinite(projection) ? projection - outcome : null;
    const label = isBlock
      ? `<span class="block-table-label" style="--tone:${item.color}">${item.name}</span>`
      : `<span class="party-code" style="--tone:${item.color}">${esc(item.name)}</span>`;
    return `<tr${isBlock ? ' class="block-result"' : ''}><th scope="row">${label}</th>
      <td>${percent(projection)}</td><td>${two.format(outcome)} %</td><td class="${colorClass(error)}">${signedText(error)}</td>
      <td>${countSeats(result?.point.seats, item.parties) ?? '–'}</td><td>${countSeats(election.seats, item.parties)}</td>
      ${exit ? `<td>${percent(share(exit.values, item.parties))}</td>` : ''}</tr>`;
  }).join('');
  $('election-results').innerHTML = `<div class="analysis-head"><div><h3>Riksdagsvalet ${election.year}</h3>
    <p>Valdag ${dateText(election.at)} · ${source}</p></div>
    ${result ? `<div class="analysis-mae">${two.format(result.mae)} pe medelabsolutfel</div>` : ''}</div>
    <div class="table-wrap"><table aria-label="Mätningar och valresultat ${election.year}"><thead><tr>
    <th scope="col">Block eller parti</th><th scope="col">Snitt före valet</th><th scope="col">Valresultat</th><th scope="col">Fel (pe)</th>
    <th scope="col">Modellmandat</th><th scope="col">Valmandat</th>${exit ? '<th scope="col">SVT VALU</th>' : ''}</tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p class="table-note">${result ? 'Sammanvägning den ' + dateText(result.point.at) + ' · ' + result.point.included.length + ' mätningar från ' + result.point.institutes.length + ' institut.' : 'Mätunderlag saknas före den här valdagen.'}
    ${exit ? ` Vallokalundersökning från <a href="${safeUrl(exit.source)}">SVT VALU</a>.` : ''}</p>
    ${electionHouseErrors(election)}${comparisonTable()}`;
}

function electionHouseErrors(election) {
  const institutions = latestByHouse(polls.filter(poll => poll.cycle === election.year &&
    poll.at < election.at && poll.at >= election.at - 60), 1);
  if (!institutions.length) return '';
  return `<details class="compare"><summary>Visa institutens sista mätningar mot valresultatet</summary>
    <div class="table-wrap"><table aria-label="Institutens avvikelser från valresultatet i procentenheter">
    <thead><tr><th scope="col">Institut</th><th scope="col" class="align-left">Datum</th>${CORE.map(party => `<th scope="col">${party}</th>`).join('')}</tr></thead>
    <tbody>${institutions.map(poll => `<tr><th scope="row">${esc(poll.institute)}</th><td class="align-left">${dateText(poll.at)}</td>
    ${CORE.map(party => {
      const error = poll.values[party] - election.votes[party];
      return `<td class="${colorClass(error)}">${signedText(error)}</td>`;
    }).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="table-note">Senaste tillgängliga mätningen per institut under de sista 60 dagarna. Tabellen visar mätningens avvikelse från valresultatet i procentenheter.</p></details>`;
}

function renderHouses(latest) {
  const election = ELECTIONS.find(item => item.year === state.election);
  const at = $('house-date').value === 'election'
    ? election.votes ? election.at - 1 : polls.findLast(poll => poll.cycle === election.year)?.at
    : latest?.at;
  const effects = Number.isFinite(at) ? getEffects(at) : {};
  $('house-description').textContent = Number.isFinite(at)
    ? 'Skattad skillnad mot samtida mätningar, beräknad ' + dateText(at) + '.'
    : 'Inga jämförelser i vald period.';
  const names = Object.keys(effects).filter(name => Object.keys(effects[name]).length).sort((a, b) => a.localeCompare(b, 'sv'));
  $('house-table').innerHTML = names.length ? `<div class="table-wrap"><table aria-label="Huseffekter per institut och parti"><thead>
    <tr><th scope="col">Institut</th>${CORE.map(party => `<th scope="col">${party}</th>`).join('')}</tr></thead>
    <tbody>${names.map(name => `<tr><th scope="row">${esc(name)}</th>${CORE.map(party => {
      const item = effects[name][party];
      return item ? `<td><span class="house-cell ${colorClass(item.effect)}" title="Rå avvikelse ${signedText(item.raw)} pe">${signedText(item.effect)}</span>
        <span class="house-n">(${item.n})</span></td>` : '<td>–</td>';
    }).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="table-note">Dämpad avvikelse i procentenheter. Antal jämförelser inom parentes.</p>`
    : '<p class="table-note">Det finns för få samtida institut för att skatta en huseffekt vid den här tidpunkten.</p>';
}

function renderPolls(cycle, latest) {
  const scoped = $('poll-scope').value === 'cycle';
  const currentPolls = polls.filter(poll => poll.cycle === cycle);
  const rows = latestByHouse(scoped ? currentPolls : polls);
  const institutes = scoped ? data.institutes[cycle] : Object.values(data.institutes).flat();
  const observed = new Set(rows.map(poll => poll.institute));
  const noPolls = [...new Set(institutes)].filter(name => !observed.has(name));
  const periodMissing = scoped ? []
    : data.institutes[cycle].filter(name => !currentPolls.some(poll => poll.institute === name));
  const included = new Set(latest?.included ?? []);
  const minor = [...new Set(rows.flatMap(poll => Object.keys(poll.values)))]
    .filter(party => !CORE.includes(party) && party !== 'ÖVR').sort();
  const columns = [...CORE, ...minor, 'ÖVR'];
  const basis = { publication: 'Publiceringsdatum', period: 'Mätperiodens slut', approximate: 'Ungefärligt datum' };
  $('poll-table').innerHTML = `<div class="table-wrap"><table aria-label="Senaste mätningar per institut">
    <thead><tr><th scope="col">Datum</th><th scope="col" class="align-left">Institut</th>
    ${columns.map(party => `<th scope="col">${esc(party)}</th>`).join('')}<th scope="col">Källa</th></tr></thead>
    <tbody>${rows.map(poll => `<tr class="${included.has(poll) ? 'poll-used' : ''}"><th scope="row" title="${basis[poll.dateBasis]} · ${esc(poll.period)}">${poll.dateBasis === 'approximate' ? '≈ ' : ''}${dateText(poll.at)}</th>
    <td class="align-left">${esc(poll.institute)}</td>${columns.map(party => `<td>${poll.rounded?.[party] ? esc(poll.rounded[party]) : percent(poll.values[party])}</td>`).join('')}
    <td><a href="${safeUrl(poll.source)}" aria-label="Källa för ${esc(poll.institute)}, ${dateText(poll.at)}">Källa ↗</a></td></tr>`).join('')}</tbody></table></div>
    <p class="table-note">Blå kant markerar mätningar i den aktuella sammanvägningen. ≈ markerar ungefärligt datum.
    ${state.method === 'simple' ? 'Tätare mätningar kan ingå i snittet även när bara de två senaste visas här.' : ''}</p>
    ${noPolls.length ? `<p class="table-note">Listade institut utan mätvärden i urvalet · ${esc(noPolls.join(', '))}.</p>` : ''}
    ${periodMissing.length ? `<p class="table-note">Listade institut utan mätvärden i valperioden · ${esc(periodMissing.join(', '))}.</p>` : ''}`;
}

function render() {
  const last = polls.at(-1);
  const latest = model(last.at, last.cycle);
  renderSummary(latest);
  renderCharts(latest, last.cycle);
  renderElection();
  renderHouses(latest);
  renderPolls(last.cycle, latest);
}

async function main() {
  const response = await fetch('./data/polls.json');
  if (!response.ok) throw new Error('Datan svarade med HTTP ' + response.status);
  data = await response.json();
  ({ polls, exits } = prepare(data));
  if (!polls.length) throw new Error('Inga institutserier kunde läsas in');
  residuals = houseResiduals(polls);
  $('method').innerHTML = Object.entries(METHODS).map(([key, info]) =>
    `<option value="${key}" title="${info.label}">${info.short || info.label}</option>`).join('');
  $('election').innerHTML = ELECTIONS.slice().reverse().map(item =>
    `<option value="${item.year}">Valet ${item.year}</option>`).join('');
  $('source-links').innerHTML = Object.entries(data.sources).map(([year, url]) =>
    `<a href="${safeUrl(url)}">Wikipedia ${year} ↗</a>`).join('');
  $('election').value = state.election;
  $('freshness').innerHTML = 'Senaste mätningen <strong>' + dateText(polls.at(-1).at) + '</strong>';
  let historyFrame = 0;
  function scheduleCharts() {
    if (historyFrame) return;
    historyFrame = requestAnimationFrame(() => {
      historyFrame = 0;
      const last = polls.at(-1);
      renderCharts(model(last.at, last.cycle), last.cycle);
    });
  }
  for (const place of document.querySelectorAll('[data-history-controls]')) {
    const range = $('history-controls').content.cloneNode(true);
    const control = range.querySelector('input');
    control.id = place.dataset.historyControls;
    range.querySelector('label').htmlFor = control.id;
    range.querySelector('output').setAttribute('for', control.id);
    control.addEventListener('input', event => {
      state.historyStart = event.target.valueAsNumber;
      state.years = null;
      scheduleCharts();
    });
    for (const button of range.querySelectorAll('.history-presets button')) {
      button.addEventListener('click', () => {
        state.years = Number(button.dataset.years);
        scheduleCharts();
      });
    }
    place.replaceChildren(range);
  }
  $('dashboard').hidden = false;
  render();
  $('method').addEventListener('change', event => { state.method = event.target.value; render(); });
  $('correction').addEventListener('change', event => { state.adjust = event.target.checked; render(); });
  $('election').addEventListener('change', event => { state.election = Number(event.target.value); render(); });
  document.querySelectorAll('input[name=unit]').forEach(input =>
    input.addEventListener('change', () => { state.unit = input.value; render(); }));
  for (const id of ['house-date', 'poll-scope']) $(id).addEventListener('change', render);
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

main().catch(error => {
  console.error(error);
  $('dashboard').hidden = true;
  $('freshness').textContent = '';
  $('load-error').textContent = 'Opinionsdatan kunde inte laddas. Ladda om sidan för att försöka igen.';
  $('load-error').hidden = false;
});
