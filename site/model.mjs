export const PARTIES = {
  S: { name: 'Socialdemokraterna', color: '#c94359' },
  M: { name: 'Moderaterna', color: '#3175bb' },
  SD: { name: 'Sverigedemokraterna', color: '#9b7109' },
  V: { name: 'Vänsterpartiet', color: '#a43f70' },
  C: { name: 'Centerpartiet', color: '#24816b' },
  KD: { name: 'Kristdemokraterna', color: '#5045a2' },
  MP: { name: 'Miljöpartiet', color: '#598030' },
  L: { name: 'Liberalerna', color: '#187d95' },
  FI: { name: 'Feministiskt initiativ', color: '#b75892' },
  PP: { name: 'Piratpartiet', color: '#784ba5' },
  MED: { name: 'Medborgerlig Samling', color: '#5d7287' },
};
export const CORE = ['V', 'S', 'MP', 'C', 'L', 'M', 'KD', 'SD'];
export const SEATS = 349;
export const DAY = 86_400_000;
export const day = iso => Date.parse(iso + 'T00:00:00Z') / DAY;
export const iso = value => new Date(value * DAY).toISOString().slice(0, 10);
export const ELECTIONS = [
  { year: 2014, date: '2014-09-14', votes: [5.72,31.01,6.89,6.11,5.42,23.33,4.57,12.86], other: { FI: 3.12 }, seats: [21,113,25,22,19,84,16,49] },
  { year: 2018, date: '2018-09-09', votes: [8,28.26,4.41,8.61,5.49,19.84,6.32,17.53], other: { FI: .46 }, seats: [28,100,16,31,20,70,22,62] },
  { year: 2022, date: '2022-09-11', votes: [6.75,30.33,5.08,6.71,4.61,19.10,5.34,20.54], seats: [24,107,18,24,16,68,19,73] },
  { year: 2026, date: '2026-09-13', votes: [8.40,28.02,6.12,7.03,5.34,19.85,6.17,17.48], seats: [30,99,22,25,19,70,22,62] },
  { year: 2030, date: '2030-09-08' },
].map(election => ({
  ...election,
  at: day(election.date),
  votes: election.votes && { ...Object.fromEntries(CORE.map((party, i) => [party, election.votes[i]])), ...election.other },
  seats: election.seats && Object.fromEntries(CORE.map((party, i) => [party, election.seats[i]])),
  source: election.year < 2022
    ? 'https://www.val.se/valresultat-och-statistik/riksdags--region--och-kommunval/tidigare-valresultat'
    : election.year === 2030
      ? 'https://www.val.se/val2026'
      : 'https://www.val.se/valresultat-och-statistik/riksdags--region--och-kommunval/valresultat-' + election.year,
}));

export const METHODS = {
  weighted: { label: 'Tidsvägt institutssnitt', short: 'Tidsvägt snitt', window: 60, limit: 2 },
  latest: { label: 'Senaste per institut', short: 'En per institut', window: 60, limit: 1 },
  simple: { label: 'Alla mätningar senaste 30 dagarna', short: '30-dagarssnitt', window: 30, limit: Infinity },
};

const sum = numbers => numbers.reduce((total, value) => total + value, 0);
const mean = numbers => numbers.length ? sum(numbers) / numbers.length : null;
const median = values => {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

export function allocate(votes) {
  const eligible = Object.entries(votes)
    .filter(([party, share]) => party !== 'ÖVR' && Number.isFinite(share) && share >= 4)
    .sort(([a], [b]) => a.localeCompare(b, 'sv'));
  const seats = Object.fromEntries(eligible.map(([party]) => [party, 0]));
  for (let i = 0; i < SEATS && eligible.length; i++) {
    let winner = null;
    let highest = -1;
    for (const [party, share] of eligible) {
      const quotient = share / (seats[party] ? 2 * seats[party] + 1 : 1.2);
      if (quotient > highest) {
        highest = quotient;
        winner = party;
      }
    }
    seats[winner]++;
  }
  return seats;
}

export function blockGroups(cycle, custom = {}) {
  const historical = cycle <= 2018;
  const left = ['V', 'S', 'MP'];
  const right = ['M', 'KD'];
  const outside = [];
  for (const [party, side] of [
    ['C', custom.C || (historical ? 'right' : 'left')],
    ['L', custom.L || 'right'],
    ['SD', historical ? 'outside' : 'right'],
  ]) {
    ({ left, right, outside })[side].push(party);
  }
  return [
    { key: 'left', name: 'Rödgröna sidan', parties: left, color: '#bd445e' },
    { key: 'right', name: historical ? 'Alliansen' : 'Högersidan', parties: right, color: '#3e69b4' },
    ...(outside.length ? [{ key: 'outside', name: 'Utanför blocken', parties: outside, color: '#9b7109' }] : []),
  ];
}

export function share(values, parties) {
  if (parties.some(party => !Number.isFinite(values[party]))) return null;
  return sum(parties.map(party => values[party]));
}

export function displayValues(point, unit) {
  if (unit === 'votes') return point.votes;
  if (!point.seats) return {};
  return Object.fromEntries(Object.keys(point.votes).map(party => [party, (point.seats[party] || 0) * 100 / SEATS]));
}

export function prepare(data) {
  const polls = data.polls.map(poll => ({ ...poll, at: day(poll.date) }))
    .sort((a, b) => a.at - b.at);
  return { polls: polls.filter(poll => !poll.exitPoll), exits: polls.filter(poll => poll.exitPoll) };
}

function nearestPeers(polls, index) {
  const poll = polls[index];
  const peers = new Map();
  for (let i = index - 1; i >= 0 && polls[i].at >= poll.at - 14; i--) {
    const peer = polls[i];
    if (peer.institute !== poll.institute && peer.cycle === poll.cycle && !peers.has(peer.institute))
      peers.set(peer.institute, peer);
  }
  for (let i = index + 1; i < polls.length && polls[i].at <= poll.at + 14; i++) {
    const peer = polls[i];
    const previous = peers.get(peer.institute);
    if (peer.institute !== poll.institute && peer.cycle === poll.cycle &&
      (!previous || peer.at - poll.at < Math.abs(previous.at - poll.at))) {
      peers.set(peer.institute, peer);
    }
  }
  return [...peers.values()];
}

export function houseResiduals(polls) {
  return polls.map((poll, index) => {
    const peers = nearestPeers(polls, index);
    const values = {};
    for (const party of CORE) {
      const comparison = peers.map(peer => peer.values[party]).filter(Number.isFinite);
      if (comparison.length >= 3 && Number.isFinite(poll.values[party])) {
        values[party] = poll.values[party] - median(comparison);
      }
    }
    return { at: poll.at, institute: poll.institute, values };
  });
}

export function effectsAt(residuals, at) {
  const byHouse = {};
  for (const residual of residuals) {
    if (residual.at > at - 14) break;
    if (residual.at < at - 365) continue;
    const house = byHouse[residual.institute] ??= {};
    for (const [party, value] of Object.entries(residual.values)) {
      (house[party] ??= []).push(value);
    }
  }
  for (const house of Object.values(byHouse)) {
    for (const [party, observations] of Object.entries(house)) {
      const n = observations.length;
      house[party] = { n, raw: mean(observations), effect: sum(observations) / (n + 8) };
    }
  }
  return byHouse;
}

function adjusted(values, effect) {
  if (!effect) return values;
  const core = CORE.filter(party => Number.isFinite(values[party]));
  const corrected = core.map(party => Math.max(0, values[party] - (effect[party]?.effect ?? 0)));
  const correctedTotal = sum(corrected);
  if (!correctedTotal) return values;
  const ratio = sum(core.map(party => values[party])) / correctedTotal;
  return { ...values, ...Object.fromEntries(core.map((party, i) => [party, corrected[i] * ratio])) };
}

export function estimate(polls, at, method, effects = {}) {
  const { window, limit } = METHODS[method];
  const houses = new Map();
  const included = [];
  for (let i = polls.length - 1; i >= 0; i--) {
    const poll = polls[i];
    if (poll.at > at) continue;
    if (at - poll.at > window) break;
    if (!houses.has(poll.institute)) houses.set(poll.institute, []);
    const house = houses.get(poll.institute);
    if (house.length >= limit) continue;
    const weight = method === 'weighted' ? 2 ** (-(at - poll.at) / 21) : 1;
    house.push({ weight, values: adjusted(poll.values, effects[poll.institute]) });
    included.push(poll);
  }
  if (!included.length) return null;
  const parties = new Set(included.flatMap(poll => Object.keys(poll.values)));
  const votes = {};
  for (const party of parties) {
    let weightTotal = 0;
    let weightedSum = 0;
    for (const items of houses.values()) {
      const available = items.filter(item => Number.isFinite(item.values[party]));
      const houseWeight = sum(available.map(item => item.weight));
      if (!houseWeight) continue;
      const divisor = method === 'weighted' ? available.length : 1;
      weightTotal += houseWeight / divisor;
      weightedSum += sum(available.map(item => item.weight * item.values[party])) / divisor;
    }
    votes[party] = weightedSum / weightTotal;
  }
  // Keep the seat estimate absent if any major party is absent from the model window.
  const seats = CORE.every(party => Number.isFinite(votes[party])) ? allocate(votes) : null;
  return { at, votes, seats, included, institutes: [...houses.keys()] };
}

export function latestByHouse(polls, limit = 2) {
  const counts = new Map();
  return polls.slice().reverse().filter(poll => {
    const count = counts.get(poll.institute) || 0;
    counts.set(poll.institute, count + 1);
    return count < limit;
  });
}

export function cycleAt(at) {
  return ELECTIONS.find(election => at <= election.at)?.year ?? 2030;
}

export function electionComparison(polls, election, method, effects = {}) {
  if (!election.votes) return null;
  const estimateAt = election.at - 1;
  const eligible = polls.filter(poll => poll.cycle === election.year && poll.at <= estimateAt);
  const point = estimate(eligible, estimateAt, method, effects);
  if (!point) return null;
  const mae = mean(CORE.filter(party => Number.isFinite(point.votes[party]))
    .map(party => Math.abs(point.votes[party] - election.votes[party])));
  return { point, mae };
}
