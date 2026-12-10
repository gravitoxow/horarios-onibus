// Planejador de trajetos (Connection Scan Algorithm) que roda no próprio celular.
// Entrada: a rede do dia (net-<dia>.json), origem, destino e horário de saída em minutos.

const WALK_SPEED = 1.2; // m/s
const WALK_DETOUR = 1.3;
const MAX_ACCESS = 1200; // metros até o primeiro ponto / do último ponto
const TRANSFER_MIN = 1; // minutos mínimos para trocar de ônibus no mesmo ponto
const WINDOW = 240; // minutos considerados a partir da saída

export function dist(a, b) {
  const R = 6371000, toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]), dLon = toRad(b[1] - a[1]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
const walkMin = (m) => Math.max(1, Math.round((m * WALK_DETOUR) / WALK_SPEED / 60));

/** Prepara a rede uma vez (pés em lista de adjacência). */
export function prepare(net) {
  const foot = Array.from({ length: net.stops.length }, () => []);
  for (const [a, b, m] of net.foot) {
    foot[a].push([b, m]);
    foot[b].push([a, m]);
  }
  return { ...net, footAdj: foot };
}

function buildConnections(net, t0) {
  // [partida, chegada, pontoA, pontoB, viagem, padrão, índice no padrão]
  const conns = [];
  const trips = [];
  net.pats.forEach((p, pi) => {
    const span = p.o[p.o.length - 1];
    for (const d of p.d) {
      if (d + span < t0 || d > t0 + WINDOW) continue;
      const trip = trips.length;
      trips.push({ p: pi, d });
      for (let i = 0; i < p.s.length - 1; i++) {
        const dep = d + p.o[i], arr = d + p.o[i + 1];
        if (arr < t0) continue;
        conns.push([dep, arr, p.s[i], p.s[i + 1], trip, pi, i]);
      }
    }
  });
  conns.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return { conns, trips };
}

function nearStops(net, pt, max = MAX_ACCESS) {
  const out = [];
  net.stops.forEach((s, i) => {
    const d = dist(pt, s);
    if (d <= max) out.push([i, d]);
  });
  return out.sort((a, b) => a[1] - b[1]).slice(0, 60);
}

/**
 * Uma busca de chegada mais cedo.
 * banned: conjunto de índices de linha que não podem ser usadas (para gerar alternativas).
 */
function scan(net, cs, origin, dest, t0, banned) {
  const n = net.stops.length;
  const arrT = new Float64Array(n).fill(Infinity);
  const how = new Array(n); // { walk: [fromStop|-1, min] } ou { conn: [entrada, saída] }
  const tripIn = new Map(); // viagem -> índice da conexão de embarque

  for (const [s, d] of nearStops(net, origin)) {
    const t = t0 + walkMin(d);
    if (t < arrT[s]) {
      arrT[s] = t;
      how[s] = { walk: [-1, walkMin(d)] };
    }
  }
  const egress = new Map(nearStops(net, dest).map(([s, d]) => [s, walkMin(d)]));
  const direct = walkMin(dist(origin, dest));
  let best = direct <= 40 ? t0 + direct : Infinity;
  let bestStop = -1;

  const { conns, trips } = cs;
  for (let k = 0; k < conns.length; k++) {
    const c = conns[k];
    if (c[0] >= best) break;
    if (banned.has(net.pats[c[5]].l)) continue;
    const trip = c[4];
    let onboard = tripIn.has(trip);
    if (!onboard) {
      const need = how[c[2]]?.conn ? arrT[c[2]] + TRANSFER_MIN : arrT[c[2]];
      if (need <= c[0]) {
        tripIn.set(trip, k);
        onboard = true;
      }
    }
    if (!onboard) continue;
    if (c[1] < arrT[c[3]]) {
      arrT[c[3]] = c[1];
      how[c[3]] = { conn: [tripIn.get(trip), k] };
      const eg = egress.get(c[3]);
      if (eg !== undefined && c[1] + eg < best) {
        best = c[1] + eg;
        bestStop = c[3];
      }
      for (const [s2, m] of net.footAdj[c[3]]) {
        const t = c[1] + m;
        if (t < arrT[s2]) {
          arrT[s2] = t;
          how[s2] = { walk: [c[3], m] };
          const eg2 = egress.get(s2);
          if (eg2 !== undefined && t + eg2 < best) {
            best = t + eg2;
            bestStop = s2;
          }
        }
      }
    }
  }
  if (best === Infinity) return null;
  if (bestStop < 0) {
    return { dep: t0, arr: best, legs: [{ type: 'walk', from: null, to: null, dep: t0, arr: best, min: direct }] };
  }
  // Reconstrói o caminho de trás para frente
  const legs = [];
  const eg = egress.get(bestStop);
  legs.push({ type: 'walk', from: bestStop, to: null, dep: arrT[bestStop], arr: arrT[bestStop] + eg, min: eg });
  let s = bestStop;
  let guard = 0;
  while (s >= 0 && guard++ < 50) {
    const h = how[s];
    if (!h) break;
    if (h.walk) {
      const [from, m] = h.walk;
      legs.push({ type: 'walk', from: from >= 0 ? from : null, to: s, dep: arrT[s] - m, arr: arrT[s], min: m });
      s = from;
    } else {
      const [ki, ko] = h.conn;
      const cin = conns[ki], cout = conns[ko];
      const p = net.pats[cin[5]];
      legs.push({
        type: 'bus',
        line: net.lines[p.l],
        headsign: p.h,
        pat: cin[5],
        fromIdx: cin[6],
        toIdx: cout[6] + 1,
        from: cin[2],
        to: cout[3],
        dep: cin[0],
        arr: cout[1],
        start: trips[cin[4]].d,
      });
      s = cin[2];
    }
  }
  legs.reverse();
  // junta caminhadas seguidas e descarta as de 0 min
  const clean = [];
  for (const l of legs) {
    const prev = clean[clean.length - 1];
    if (l.type === 'walk' && prev?.type === 'walk') {
      prev.to = l.to;
      prev.arr = l.arr;
      prev.min += l.min;
    } else clean.push(l);
  }
  // mesmo ônibus/linha em sequência (variantes do itinerário) vira uma etapa só
  const merged = [];
  for (const l of clean) {
    let k = merged.length - 1;
    if (l.type === 'bus' && merged[k]?.type === 'walk' && merged[k].min <= 1 && merged[k - 1]?.type === 'bus') k--;
    const prev = merged[k];
    if (l.type === 'bus' && prev?.type === 'bus' && prev.line[0] === l.line[0]) {
      merged.length = k + 1;
      prev.to = l.to;
      prev.arr = l.arr;
      prev.toIdx = prev.pat === l.pat ? l.toIdx : prev.toIdx;
      prev.extra = (prev.extra || 0) + (l.toIdx - l.fromIdx);
      continue;
    }
    merged.push(l);
  }
  // a caminhada inicial termina na hora em que o ônibus passa
  if (merged[0]?.type === 'walk' && merged[1]?.type === 'bus') {
    merged[0].arr = merged[1].dep;
    merged[0].dep = merged[1].dep - merged[0].min;
  }
  return { dep: merged[0]?.dep ?? t0, arr: best, legs: merged };
}

/** Tarifa estimada: uma passagem por sequência de ônibus do mesmo sistema (integração). */
export function estimateFare(j, fares) {
  let total = 0;
  let lastSys = null;
  const parts = [];
  for (const l of j.legs) {
    if (l.type !== 'bus') continue;
    const [, sys, , , fare] = l.line;
    if (sys === lastSys && sys !== 'sjp') continue;
    if (sys === 'sjp' && lastSys === 'sjp') continue;
    const v = fare ?? fares?.[sys]?.valor ?? 0;
    total += v;
    parts.push([sys, v]);
    lastSys = sys;
  }
  return { total, parts };
}

/** Até `max` opções: a melhor e alternativas sem a linha principal de cada opção anterior. */
export function plan(net, origin, dest, t0, { max = 3, fares } = {}) {
  const cs = buildConnections(net, t0);
  const results = [];
  const seen = new Set();
  const queue = [new Set()];
  let tries = 0;
  while (queue.length && results.length < max && tries++ < 8) {
    const banned = queue.shift();
    const j = scan(net, cs, origin, dest, t0, banned);
    if (!j) continue;
    const key = j.legs.filter((l) => l.type === 'bus').map((l) => l.line[0]).join('>');
    if (!seen.has(key)) {
      seen.add(key);
      j.transfers = Math.max(0, j.legs.filter((l) => l.type === 'bus').length - 1);
      j.fare = estimateFare(j, fares);
      results.push(j);
    }
    for (const l of j.legs.filter((x) => x.type === 'bus')) {
      const b = new Set(banned);
      b.add(net.lines.indexOf(l.line));
      queue.push(b);
    }
  }
  return results.sort((a, b) => a.arr - b.arr || a.transfers - b.transfers);
}
