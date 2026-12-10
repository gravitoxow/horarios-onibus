// Robô das linhas metropolitanas (Metrocard / AMEP).
// Lista de linhas e tarifas: site do Metrocard. Pontos, traçado e horários por viagem:
// o mapa da linha (Mobilibus) que o próprio site do Metrocard indica em cada linha.
import {
  fetchText, fetchJson, fetchRetry, pool, writeJson, r5, simplify, decodePolyline,
  similarity, sortServiceTimes, referenceDates,
} from './lib.mjs';

const MC = 'https://cartaometrocard.com.br';
const PAGE = `${MC}/sistema-metropolitano/linhas-tarifas-e-horarios-dos-onibus/`;
const MOB = 'https://editor.mobilibus.com/web';
const DIA = { 'Dia Útil': 'du', 'Sábado': 'sab', 'Domingo': 'dom' };

const decodeEntities = (s) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');

export function parseCidades(html) {
  const m = html.match(/data-cidades=(["'])([\s\S]*?)\1/);
  if (!m) throw new Error('Atributo data-cidades não encontrado na página do Metrocard');
  return JSON.parse(decodeEntities(m[2]));
}

async function mobPost(path, body) {
  const res = await fetchRetry(`${MOB}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json;charset=UTF-8', Referer: `${MOB}/bus2you/` },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Mobilibus ${path} HTTP ${res.status}`);
  return res.json();
}

function mobRef(mapaUrl) {
  const m = String(mapaUrl || '').match(/bus2you\/([^/#?]+)#([^;]+)/);
  return m ? { project: m[1], route: m[2] } : null;
}

export async function fetchMetro({ limit } = {}) {
  const html = await fetchText(PAGE);
  const cidades = parseCidades(html);
  // Uma linha pode aparecer em várias cidades: junta por código.
  const byCode = new Map();
  for (const c of Object.values(cidades)) {
    for (const l of c.linhas || []) {
      if (!byCode.has(l.codigo)) byCode.set(l.codigo, { ...l, cidades: [] });
      byCode.get(l.codigo).cidades.push(c.nome);
    }
  }
  let list = [...byCode.values()];
  if (limit) list = list.slice(0, limit);
  console.log(`Metrocard: ${list.length} linhas únicas em ${Object.keys(cidades).length} cidades`);
  const dates = referenceDates();

  const lines = await pool(list, 4, async (l) => {
    const warnings = [];
    const ref = mobRef(l.mapa_url);
    let patterns = [];
    const tripDir = new Map();
    if (ref) {
      try {
        const trips = await mobPost('get-route-info', ref.route);
        patterns = trips.map((t, i) => {
          tripDir.set(t.tripId, i);
          return {
            dir: i,
            headsign: t.tripName || '',
            stops: (t.stops || []).map((s) => ({
              id: `mob:${s.stopId}`,
              name: s.stopName,
              lat: r5(s.lat),
              lon: r5(s.lon),
              t: s.time,
            })),
            shape: t.shape ? simplify(decodePolyline(t.shape)).map(([a, b]) => [r5(a), r5(b)]) : [],
          };
        });
      } catch (e) {
        warnings.push(`Sem pontos/traçado: ${e.message}`);
      }
    } else {
      warnings.push('Linha sem mapa no Metrocard');
    }

    // Horários: primeiro pelo Mobilibus (já vêm ligados ao sentido); se falhar, pelo Metrocard.
    const schedules = {};
    if (ref && patterns.length) {
      for (const [day, date] of Object.entries(dates)) {
        try {
          const tt = await mobPost('get-timetable-by-day', { route: ref.route, day: date, project: ref.project });
          const groups = [];
          for (const [label, deps] of Object.entries(tt || {})) {
            const byDir = new Map();
            for (const d of deps) {
              const dir = tripDir.get(d.id) ?? null;
              if (!byDir.has(dir)) byDir.set(dir, []);
              byDir.get(dir).push(d.d);
            }
            for (const [dir, times] of byDir) {
              groups.push({ from: label.replace(/^Sa[íi]da\s*/i, ''), dir, times: sortServiceTimes(times) });
            }
          }
          if (groups.length) schedules[day] = groups;
        } catch (e) {
          warnings.push(`Mobilibus sem horários (${day}): ${e.message}`);
        }
      }
    }
    const days = (l.dias_disponiveis || []).map((d) => [DIA[d], d]).filter(([k]) => k);
    for (const [day, label] of days) {
      if (schedules[day]) continue;
      try {
        const h = await fetchJson(`${MC}/wp-json/metrocard/horarios/${encodeURIComponent(l.codigo)}?dia=${encodeURIComponent(label)}`);
        schedules[day] = (h.saidas || []).map((s) => {
          const scored = patterns
            .map((p) => ({ dir: p.dir, s: similarity(s.local, p.stops[0]?.name || p.headsign) }))
            .sort((a, b) => b.s - a.s);
          return { from: s.local, dir: scored[0]?.s > 0 ? scored[0].dir : null, times: sortServiceTimes(s.horarios || []) };
        });
      } catch (e) {
        warnings.push(`Metrocard sem horários (${label}): ${e.message}`);
      }
    }
    // Mobilibus pode trazer dias que o Metrocard diz não ter: respeita a lista oficial.
    const official = new Set(days.map(([k]) => k));
    if (official.size) for (const d of Object.keys(schedules)) if (!official.has(d)) delete schedules[d];

    const fare = l.tarifa ? Number(String(l.tarifa).replace(',', '.')) : null;
    return {
      id: `metro-${l.codigo}`,
      sys: 'metro',
      code: l.codigo,
      name: l.nome,
      cities: l.cidades,
      fare,
      live: l.mapa_url || null, // o mapa do Mobilibus mostra os ônibus em tempo real
      source: PAGE,
      schedules,
      patterns,
      warnings,
    };
  });

  const ok = lines.filter((l) => !l.error);
  const failed = lines.map((l, i) => (l.error ? `${list[i].codigo}: ${l.error}` : null)).filter(Boolean);
  console.log(`Metrocard: ${ok.length} ok, ${failed.length} com erro`);
  if (failed.length) console.log(failed.slice(0, 20).join('\n'));
  return { system: 'metro', fetchedAt: new Date().toISOString(), lines: ok, failed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const limit = Number(process.env.LIMIT) || undefined;
  await writeJson('data/raw/metro.json', await fetchMetro({ limit }));
}
