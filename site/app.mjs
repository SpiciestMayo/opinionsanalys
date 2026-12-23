import {
  BLOCKS, CORE, DAY, ELECTIONS, METHODS, PARTIES, cycleAt, displayValues,
  effectsAt, electionComparison, estimate, houseResiduals, latestByHouse, prepare, share,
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
const state = { cycle: 2030, method: 'weighted', unit: 'votes', adjust: false, range: 'all', historyStart: null, election: 2026 };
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
    `<span><i class="${item.stripe ? 'striped' : ''}" style="--tone:${item.color}${item.stripe ? ';--stripe:' + item.stripe : ''}"></i>${esc(item.name)}</span>`).join('')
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
  const active = state.cycle === 'all' && state.range === 'all';
  $('history-range').hidden = !active;
  if (!active) return start;
  const control = $('history-start');
  control.min = start;
  control.max = Math.max(start, end - 1);
  control.value = state.historyStart ?? start;
  const picked = control.valueAsNumber;
  const label = dateText(picked);
  $('history-value').value = label;
  $('history-end').textContent = 'Till ' + dateText(end);
  control.setAttribute('aria-valuetext', label);
  return picked;
}

function seriesFor(selected) {
  const election = ELECTIONS.find(item => item.year === state.cycle);
  const first = selected[0]?.at;
  const last = selected.at(-1)?.at;
  if (!Number.isFinite(first)) {
    $('history-range').hidden = true;
    return null;
  }
  const end = Math.max(last, election?.votes ? election.at : last);
  const start = state.range === 'all'
    ? historyRange(first - 1, end)
    : Math.max(first - 1, end - Number(state.range));
  if (state.range !== 'all') $('history-range').hidden = true;
  const sampleStep = end - start > 240 ? 7 : 1;
  const timeline = new Set([start, end]);
  selected.filter(match(start, end)).forEach(poll => timeline.add(poll.at));
  ELECTIONS.filter(match(start, end)).forEach(item => {
    timeline.add(item.at);
    if (item.at < end) timeline.add(item.at + 1);
  });
  for (let at = start; at <= end; at += sampleStep) timeline.add(at);
  let priorCycle;
  const points = [...timeline].sort((a, b) => a - b).map(at => {
    const cycle = state.cycle === 'all' ? cycleAt(at) : state.cycle;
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

function renderCharts(selected, latest, cycle) {
  clearCharts();
  const series = seriesFor(selected);
  const modeText = state.unit === 'votes' ? 'Andel av rösterna' : 'Andel av riksdagens 349 mandat';
  $('trend-description').textContent = modeText + ' över tid med ' + METHODS[state.method].label.toLowerCase() + '.';
  $('party-description').textContent = modeText + '. Varje parti har en egen y-skala. Förändringen avser cirka 30 dagar.'
    + (state.unit === 'votes' ? ' Det streckade riktmärket visar 4-procentsspärren där den ryms i diagrammet.' : '');
  if (!series) {
    legend($('block-legend'), BLOCKS);
    for (const id of ['party-grid', 'historical-chart']) $(id).replaceChildren();
    $('block-chart').textContent = 'Valperioden har ännu inga mätningar.';
    $('historical-panel').hidden = true;
    return;
  }
  legend($('block-legend'), BLOCKS, series.markers.length > 0);
  drawChart($('block-chart'), {
    ...series,
    points: series.points.map(item => ({ ...item, values: item.point ? blockValues(item.point) : {} })),
    markers: series.markers.map(item => ({ ...item, values: blockValues(item) })),
    series: BLOCKS, threshold: state.unit === 'seats' ? 50 : undefined, label: 'Blockens utveckling',
  });
  if ($('history-range').hidden) {
    const note = document.createElement('p');
    note.className = 'chart-note';
    note.textContent = dateText(series.start) + ' – ' + dateText(series.end);
    $('block-chart').append(note);
  }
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
  function chartParties(element, keys, compact) {
    const keysOnly = item => ({
      ...item, values: Object.fromEntries(keys.map(party => [party, item.values[party]])),
    });
    const partySeries = keys.map(party => ({ key: party, ...partyInfo(party) }));
    drawChart(element, {
      ...series, points: partyPoints.map(keysOnly), markers: partyMarkers.map(keysOnly), series: partySeries,
      threshold: state.unit === 'votes' && compact ? 4 : undefined,
      label: compact ? partySeries[0].name : 'Historiska partier', compact,
    });
  }
  CORE.forEach(party => chartParties($('chart-' + party), [party], true));
  const historicalParties = new Set(partyPoints.flatMap(item => Object.keys(item.values))
    .filter(party => party !== 'ÖVR' && !CORE.includes(party)));
  $('historical-panel').hidden = !historicalParties.size;
  if (historicalParties.size) {
    const keys = [...historicalParties].sort();
    legend($('historical-legend'), keys.map(partyInfo), partyMarkers.some(item => keys.some(key => Number.isFinite(item.values[key]))));
    chartParties($('historical-chart'), keys, false);
  }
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

function renderPolls(selected, latest) {
  const scoped = $('poll-scope').value === 'cycle' && state.cycle !== 'all';
  const rows = latestByHouse(scoped ? selected : polls);
  const institutes = scoped ? data.institutes[state.cycle] : Object.values(data.institutes).flat();
  const observed = new Set(rows.map(poll => poll.institute));
  const noPolls = [...new Set(institutes)].filter(name => !observed.has(name));
  const periodMissing = !scoped && state.cycle !== 'all'
    ? data.institutes[state.cycle].filter(name => !selected.some(poll => poll.institute === name)) : [];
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
  const selected = state.cycle === 'all' ? polls : polls.filter(poll => poll.cycle === state.cycle);
  const last = selected.at(-1);
  const cycle = last?.cycle ?? state.cycle;
  const latest = last ? model(last.at, last.cycle) : null;
  renderSummary(latest);
  renderCharts(selected, latest, cycle);
  renderElection();
  renderHouses(latest);
  renderPolls(selected, latest);
}

async function main() {
  const response = await fetch('./data/polls.json');
  if (!response.ok) throw new Error('Datan svarade med HTTP ' + response.status);
  data = await response.json();
  ({ polls, exits } = prepare(data));
  if (!polls.length) throw new Error('Inga institutserier kunde läsas in');
  residuals = houseResiduals(polls);
  $('method').innerHTML = Object.entries(METHODS).map(([key, info]) =>
    `<option value="${key}" title="${info.label}">${info.short}</option>`).join('');
  $('election').innerHTML = ELECTIONS.slice().reverse().map(item =>
    `<option value="${item.year}">Valet ${item.year}</option>`).join('');
  $('source-links').innerHTML = Object.entries(data.sources).map(([year, url]) =>
    `<a href="${safeUrl(url)}">Wikipedia ${year} ↗</a>`).join('');
  $('election').value = state.election;
  $('freshness').innerHTML = 'Senaste mätningen <strong>' + dateText(polls.at(-1).at) + '</strong>';
  $('dashboard').hidden = false;
  render();
  $('cycle').addEventListener('change', event => {
    state.cycle = event.target.value === 'all' ? 'all' : Number(event.target.value);
    $('range').options[0].textContent = state.cycle === 'all' ? 'Hela historiken' : 'Hela valperioden';
    if (state.cycle === 'all') {
      state.range = 'all';
      $('range').value = 'all';
    }
    if (state.cycle !== 'all' && state.cycle !== 2030) {
      state.election = state.cycle;
      $('election').value = state.election;
    }
    render();
  });
  $('method').addEventListener('change', event => { state.method = event.target.value; render(); });
  $('range').addEventListener('change', event => { state.range = event.target.value; render(); });
  let historyFrame = 0;
  $('history-start').addEventListener('input', event => {
    state.historyStart = event.target.valueAsNumber;
    if (historyFrame) return;
    historyFrame = requestAnimationFrame(() => {
      historyFrame = 0;
      if (state.cycle !== 'all' || state.range !== 'all') return;
      const last = polls.at(-1);
      renderCharts(polls, model(last.at, last.cycle), last.cycle);
    });
  });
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
