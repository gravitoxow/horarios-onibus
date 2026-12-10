// Robô da URBS (Curitiba): lê os arquivos públicos que o próprio site da URBS usa
// na página "Horário de Ônibus" e gera data/raw/urbs.json no formato comum.
import { fetchJson, pool, writeJson, r5, simplify, haversine, similarity, sortServiceTimes } from './lib.mjs';

const BASE = 'https://www.urbs.curitiba.pr.gov.br/portal/wp-content/urbs_data/urbs_horarios/';
const PAGE = 'https://www.urbs.curitiba.pr.gov.br/portal/horario-de-onibus/';
const DAY = { 1: 'du', 2: 'sab', 3: 'dom' };

const FAST = /LIGEIR|EXPRESS|DIRETO|INTERBAIRRO/i;

function pickSchedules(simulacoes, today) {
  // Para cada tipo de dia, escolhe a tabela vigente mais recente.
  const best = {};
  for (const s of simulacoes || []) {
    if (s.validade_inicio && s.validade_inicio > today) continue;
    if (s.validade_fim && s.validade_fim < today) continue;
    for (const [k, pontos] of Object.entries(s.dias || {})) {
      const day = DAY[k];
      if (!day) continue;
      if (!best[day] || (s.validade_inicio || '') > (best[day].ini || '')) {
        best[day] = { ini: s.validade_inicio, pontos };
      }
    }
  }
  return best;
}

function buildPatterns(pontos, shapes, category) {
  const bySentido = new Map();
  for (const p of pontos || []) {
    const k = p.SENTIDO || 'Circular';
    if (!bySentido.has(k)) bySentido.set(k, []);
    bySentido.get(k).push(p);
  }
  const speed = (FAST.test(category) ? 24 : 18) / 3.6; // m/s
  const feats = (shapes?.features || []).map((f) => f.geometry?.coordinates?.map(([lon, lat]) => [lat, lon]) || []);
  const patterns = [];
  let dir = 0;
  for (const [sentido, list] of bySentido) {
    list.sort((a, b) => Number(a.SEQ) - Number(b.SEQ));
    let t = 0;
    const stops = list.map((p, i) => {
      if (i > 0) {
        const prev = list[i - 1];
        t += (haversine([prev.LAT, prev.LON], [p.LAT, p.LON]) * 1.3) / speed + 20;
      }
      return { id: `urbs:${p.NUM}`, name: p.NOME, lat: r5(p.LAT), lon: r5(p.LON), t: Math.round(t) };
    });
    // Escolhe o traçado cujo início fica mais perto da primeira parada deste sentido.
    let shape = [];
    if (feats.length && stops.length) {
      const first = [stops[0].lat, stops[0].lon];
      const last = [stops.at(-1).lat, stops.at(-1).lon];
      shape = feats
        .map((c) => ({ c, d: c.length ? haversine(first, c[0]) + haversine(last, c.at(-1)) : Infinity }))
        .sort((a, b) => a.d - b.d)[0].c;
    }
    patterns.push({
      dir: dir++,
      headsign: sentido,
      stops,
      shape: simplify(shape).map(([a, b]) => [r5(a), r5(b)]),
    });
  }
  return patterns;
}

/** Decide qual sentido (pattern) corresponde a um ponto de saída da tabela. */
export function matchDeparture(point, patterns) {
  if (patterns.length <= 1) return patterns[0]?.dir ?? 0;
  // 1) a primeira parada do sentido tem nome parecido com o ponto de saída
  const byFirst = patterns
    .map((p) => ({ p, s: similarity(point, p.stops[0]?.name) }))
    .sort((a, b) => b.s - a.s);
  if (byFirst[0].s >= 0.6 && byFirst[0].s > (byFirst[1]?.s ?? 0)) return byFirst[0].p.dir;
  // 2) o "SENTIDO" é o destino: o ônibus que sai de X vai para o sentido que NÃO é X
  const bySentido = patterns
    .map((p) => ({ p, s: similarity(point, p.headsign) }))
    .sort((a, b) => b.s - a.s);
  if (bySentido[0].s > 0 && patterns.length === 2 && bySentido[0].s > bySentido[1].s) {
    return patterns.find((p) => p !== bySentido[0].p).dir;
  }
  return null;
}

export async function fetchUrbs({ limit } = {}) {
  const today = new Date().toISOString().slice(0, 10);
  let ativas = await fetchJson(BASE + 'linhas_ativas.json');
  if (limit) ativas = ativas.slice(0, limit);
  console.log(`URBS: ${ativas.length} linhas ativas`);

  const lines = await pool(ativas, 1, async (l) => {
    const cod = l.COD;
    const [h, pontos, shapes] = await Promise.all([
      fetchJson(`${BASE}linha_${cod}_v2.json`),
      fetchJson(`${BASE}pontos/linha_${cod}.json`).catch(() => []),
      fetchJson(`${BASE}shapes/linha_${cod}.json`).catch(() => null),
    ]);
    const data = h.data || {};
    const patterns = buildPatterns(pontos, shapes, l.CATEGORIA_SERVICO || '');
    const sched = pickSchedules(data.simulacoes, today);
    const schedules = {};
    const unmatched = [];
    let validFrom = null;
    for (const [day, { ini, pontos: pts }] of Object.entries(sched)) {
      if (ini && (!validFrom || ini > validFrom)) validFrom = ini;
      schedules[day] = Object.entries(pts).map(([from, arr]) => {
        const dir = matchDeparture(from, patterns);
        if (dir === null) unmatched.push(from);
        return {
          from,
          dir,
          times: sortServiceTimes(arr.map((x) => x.hora)),
          // horários sem ônibus adaptado (acessível)
          notAdapted: arr.filter((x) => x.adapt === false).map((x) => x.hora),
        };
      });
    }
    return {
      id: `urbs-${cod}`,
      sys: 'urbs',
      code: cod,
      name: data.nome || l.NOME,
      category: l.CATEGORIA_SERVICO || null,
      color: l.NOME_COR || null,
      payment: data.pagamento || (l.SOMENTE_CARTAO === 'S' ? 'Somente Cartão' : null),
      info: data.info_extra || null,
      validFrom,
      source: `${PAGE}?linha=${encodeURIComponent(cod)}`,
      schedules,
      patterns,
      warnings: unmatched.length ? [`Saídas sem sentido identificado: ${[...new Set(unmatched)].join(', ')}`] : [],
    };
  }, 400);

  const ok = lines.filter((l) => !l.error);
  const failed = lines.map((l, i) => (l.error ? `${ativas[i].COD}: ${l.error}` : null)).filter(Boolean);
  console.log(`URBS: ${ok.length} ok, ${failed.length} com erro`);
  if (failed.length) console.log(failed.slice(0, 20).join('\n'));
  return { system: 'urbs', fetchedAt: new Date().toISOString(), lines: ok, failed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const limit = Number(process.env.LIMIT) || undefined;
  const out = await fetchUrbs({ limit });
  await writeJson('data/raw/urbs.json', out);
}
