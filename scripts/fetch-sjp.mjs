// Robô das linhas municipais de São José dos Pinhais.
// A prefeitura só publica PDFs (um por linha) e mapas do Google My Maps com o itinerário.
// Este robô lê o texto dos PDFs pela posição na página e monta as tabelas de horário.
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { fetchText, fetchRetry, pool, writeJson, readJson, r5, simplify, haversine, sortServiceTimes } from './lib.mjs';

const SNAPSHOT = 'data/seed/sjp-snapshot.json';

const PAGE = 'https://www.sjp.pr.gov.br/horarios-de-onibus-sao-jose-dos-pinhais-2024/';
const LINE_RE = /^([A-Z]?\d{2,3})\s*[–-]\s*(.+)$/;

const decode = (s) =>
  s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#8211;|&ndash;/g, '–')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();

/** Lê a página da prefeitura: nomes oficiais, PDF de horários e mapa de itinerário por linha. */
export function parseSjpPage(html) {
  const body = html.split(/<footer/i)[0];
  // Nomes oficiais (lista no topo da página, agrupada por operadora)
  const names = new Map();
  const operatorOf = new Map();
  let operator = 'Viação São José';
  const text = body
    .replace(/<(br|\/p|\/li|\/h\d|\/div)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((t) => decode(t))
    .filter(Boolean);
  for (const t of text) {
    if (/^VIA[ÇC][ÃA]O S[ÃA]O JOS[ÉE]$/i.test(t)) operator = 'Viação São José';
    if (/BRT/i.test(t) && /hor[áa]rios/i.test(t)) operator = 'BRT';
    const m = t.match(LINE_RE);
    if (m && !names.has(m[1]) && t.length < 90) {
      names.set(m[1], m[2].trim());
      operatorOf.set(m[1], operator);
    }
  }
  // Links na ordem da página: "Itinerário" vem antes do PDF da linha
  const lines = new Map();
  let lastItin = null;
  for (const m of body.matchAll(/<a\b[^>]*href=(["'])([^"']+)\1[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[2];
    const label = decode(m[3]);
    if (/itiner[áa]rio/i.test(label)) {
      lastItin = href;
      continue;
    }
    const lm = label.match(LINE_RE);
    if (lm && /\.pdf/i.test(href) && !lines.has(lm[1])) {
      lines.set(lm[1], {
        code: lm[1],
        name: names.get(lm[1]) || lm[2],
        pdfTitle: lm[2],
        pdf: href,
        itinerary: lastItin,
        operator: operatorOf.get(lm[1]) || null,
      });
      lastItin = null;
    }
  }
  return [...lines.values()];
}

const DAY_RULES = [
  [/S[ÁA]BADO.*DOMINGO|DOMINGO.*S[ÁA]BADO/i, ['sab', 'dom']],
  [/DOMINGO/i, ['dom']],
  [/S[ÁA]BADO/i, ['sab']],
  [/DIAS? [ÚU]TE|SEGUNDA\s*(A|À)\s*SEXTA/i, ['du']],
];

/** Extrai as tabelas de um PDF. Retorna { schedules: {du:[{from,times}]}, validFrom, warnings }. */
export async function parseSjpPdf(data) {
  const doc = await getDocument({ data, useSystemFonts: true, isEvalSupported: false }).promise;
  const res = {};
  const warnings = [];
  let validFrom = null;
  let titleLine = null;
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    const seen = new Set();
    const items = tc.items
      .filter((t) => t.str && t.str.trim())
      .map((t) => ({ x: Math.round(t.transform[4]), y: Math.round(t.transform[5]), s: t.str.trim() }))
      .filter((a) => {
        const k = `${a.x}|${a.y}|${a.s}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    const rows = new Map();
    for (const o of items) {
      if (!rows.has(o.y)) rows.set(o.y, []);
      rows.get(o.y).push(o);
    }
    const ys = [...rows.keys()].sort((a, b) => b - a);
    const heads = [];
    const times = [];
    let stop = -Infinity; // abaixo de "Observações" não há tabela
    for (const y of ys) {
      const r = rows.get(y).sort((a, b) => a.x - b.x);
      const line = r.map((o) => o.s).join(' ');
      if (/^Observa[çc][õo]es/i.test(line)) {
        stop = y;
        continue;
      }
      if (!titleLine && LINE_RE.test(line.replace(/\s+/g, ' '))) titleLine = line;
      const d = DAY_RULES.find(([re]) => re.test(line));
      if (d && !/sa[íi]da/i.test(line)) {
        heads.push({ kind: 'day', y, v: d[1] });
        const m = line.match(/(\d{2}\/\d{2}\/\d{4})/);
        if (m && !validFrom) validFrom = m[1].split('/').reverse().join('-');
      }
      const idx = r.map((o, k) => (/^Sa[íi]da/i.test(o.s) ? k : -1)).filter((k) => k >= 0);
      idx.forEach((k, j) => {
        const end = j + 1 < idx.length ? idx[j + 1] : r.length;
        const name = r
          .slice(k, end)
          .map((o) => o.s)
          .join(' ')
          .replace(/^Sa[íi]da\s*:?\s*/i, '')
          .replace(/^:\s*/, '')
          .replace(/\s*:\s*$/, '')
          .trim();
        heads.push({ kind: 'saida', y, x: r[k].x, v: name });
      });
      if (y <= stop) continue;
      for (const o of r) {
        for (const m of o.s.matchAll(/\b(\d{1,2}):(\d{2})\b/g)) {
          const h = Number(m[1]);
          if (h > 27 || Number(m[2]) > 59) continue;
          times.push({ x: o.x, y, t: `${m[1].padStart(2, '0')}:${m[2]}` });
        }
      }
    }
    const sai = heads.filter((h) => h.kind === 'saida');
    const days = heads.filter((h) => h.kind === 'day');
    for (const t of times) {
      const cand = sai.filter((h) => h.y > t.y);
      if (!cand.length) continue;
      const yNear = Math.min(...cand.map((h) => h.y));
      const same = cand.filter((h) => h.y === yNear).sort((a, b) => a.x - b.x);
      let h = same[0];
      for (const s of same) if (s.x <= t.x + 5) h = s;
      const above = days.filter((d) => d.y > h.y);
      const dayKeys = above.length ? above.reduce((a, b) => (a.y < b.y ? a : b)).v : ['du'];
      for (const day of dayKeys) {
        res[day] = res[day] || new Map();
        if (!res[day].has(h.v)) res[day].set(h.v, []);
        res[day].get(h.v).push(t.t);
      }
    }
  }
  const schedules = {};
  for (const [day, groups] of Object.entries(res)) {
    schedules[day] = [...groups]
      .filter(([from]) => from && !/^do\s/i.test(from))
      .map(([from, ts]) => ({ from, times: sortServiceTimes(ts) }));
  }
  if (!Object.keys(schedules).length) warnings.push('Nenhum horário reconhecido no PDF');
  return { schedules, validFrom, warnings };
}

/** Lê o KML exportado do Google My Maps e devolve as linhas (LineString) na ordem do arquivo. */
export function parseKml(kml) {
  const out = [];
  for (const pm of kml.matchAll(/<Placemark>([\s\S]*?)<\/Placemark>/g)) {
    const name = decode((pm[1].match(/<name>([\s\S]*?)<\/name>/) || [])[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '');
    const ls = pm[1].match(/<LineString>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/);
    if (!ls) continue;
    const coords = ls[1]
      .trim()
      .split(/\s+/)
      .map((c) => c.split(',').map(Number))
      .filter((c) => c.length >= 2 && !Number.isNaN(c[0]))
      .map(([lon, lat]) => [lat, lon]);
    if (coords.length >= 2) out.push({ name, coords });
  }
  return out;
}

/** Cria pontos de embarque aproximados ao longo do traçado (a prefeitura não publica os pontos). */
export function virtualStops(coords, prefix, every = 400, speedKmh = 18) {
  const speed = speedKmh / 3.6;
  const stops = [];
  let acc = 0;
  let next = 0;
  for (let i = 0; i < coords.length; i++) {
    if (i > 0) acc += haversine(coords[i - 1], coords[i]);
    if (acc >= next || i === coords.length - 1) {
      stops.push({
        id: `${prefix}:${stops.length}`,
        name: i === 0 ? 'Início da linha' : i === coords.length - 1 ? 'Fim da linha' : 'Ponto aproximado',
        lat: r5(coords[i][0]),
        lon: r5(coords[i][1]),
        t: Math.round((acc * 1.15) / speed),
        approx: true,
      });
      next = acc + every;
    }
  }
  return stops;
}

const UP = 'https://www.sjp.pr.gov.br/wp-content/uploads/';

/** Converte a cópia salva no repositório (formato compacto) para a lista de linhas com horários. */
export function fromSnapshot(snap) {
  return snap.map(([code, name, op, pdf, mid, itin, validFrom, sched]) => ({
    code,
    name,
    operator: op === 'B' ? 'BRT' : 'Viação São José',
    pdf: UP + pdf,
    itinerary: mid ? `https://www.google.com/maps/d/viewer?mid=${mid}` : itin ? UP + itin : null,
    parsed: {
      validFrom,
      warnings: [],
      schedules: Object.fromEntries(
        Object.entries(sched).map(([day, groups]) => [
          day,
          groups.map(([from, t]) => ({ from, times: t.split(' ').filter(Boolean).map((x) => `${x.slice(0, 2)}:${x.slice(2)}`) })),
        ]),
      ),
    },
  }));
}

export async function fetchSjp({ limit } = {}) {
  // 1) tenta ler a página e os PDFs da prefeitura; 2) se o site recusar, usa a cópia do repositório
  let list;
  let origin = 'site';
  try {
    const html = await fetchText(PAGE);
    list = parseSjpPage(html);
    if (limit) list = list.slice(0, limit);
    console.log(`SJP: ${list.length} linhas na página da prefeitura`);
    const parsed = await pool(list, 3, async (l) => {
      const res = await fetchRetry(l.pdf);
      if (!res.ok) throw new Error(`PDF HTTP ${res.status}`);
      return parseSjpPdf(new Uint8Array(await res.arrayBuffer()));
    });
    list = list.map((l, i) => ({ ...l, parsed: parsed[i].error ? null : parsed[i], error: parsed[i].error }));
    if (list.filter((l) => l.parsed).length < list.length * 0.5) throw new Error('PDFs indisponíveis');
  } catch (e) {
    console.warn(`SJP: site indisponível (${e.message}). Usando a cópia salva em ${SNAPSHOT}.`);
    list = fromSnapshot(await readJson(SNAPSHOT));
    if (limit) list = list.slice(0, limit);
    origin = 'copia';
  }

  const lines = await pool(list, 4, async (l) => {
    if (!l.parsed) throw new Error(l.error || 'sem horários');
    const parsed = l.parsed;
    const warnings = [...parsed.warnings];
    if (origin === 'copia') warnings.push('Horários da última cópia salva (o site da prefeitura não respondeu)');

    let patterns = [];
    const mid = l.itinerary && (l.itinerary.match(/[?&](?:amp;)?mid=([^&]+)/) || [])[1];
    if (mid) {
      try {
        const kml = await fetchText(`https://www.google.com/maps/d/kml?mid=${mid}&forcekml=1`);
        const shapes = parseKml(kml).filter((s) => s.coords.length >= 10);
        // Ida e volta: os dois primeiros traçados do mapa (variantes "via ..." ficam de fora)
        const main = shapes.filter((s) => !/\bvia\b/i.test(s.name));
        const chosen = (main.length ? main : shapes).slice(0, 2);
        patterns = chosen.map((s, i) => ({
          dir: i,
          headsign: s.name,
          stops: virtualStops(s.coords, `sjp:${l.code}:${i}`),
          shape: simplify(s.coords).map(([a, b]) => [r5(a), r5(b)]),
          approx: true,
        }));
      } catch (e) {
        warnings.push(`Sem traçado: ${e.message}`);
      }
    } else {
      warnings.push('Sem mapa de itinerário (só horários)');
    }

    // Liga cada ponto de saída a um traçado: a ordem das saídas no PDF segue ida/volta.
    const schedules = {};
    for (const [day, groups] of Object.entries(parsed.schedules)) {
      const order = [];
      schedules[day] = groups.map((g) => {
        let k = order.indexOf(g.from);
        if (k < 0) {
          order.push(g.from);
          k = order.length - 1;
        }
        const dir = patterns.length === 0 ? null : patterns.length === 1 ? (k === 0 ? 0 : null) : k < 2 ? k : null;
        return { ...g, dir };
      });
    }

    return {
      id: `sjp-${l.code}`,
      sys: 'sjp',
      code: l.code,
      name: l.name,
      operator: l.operator,
      validFrom: parsed.validFrom,
      source: l.pdf,
      itinerary: l.itinerary ? l.itinerary.replace(/&amp;/g, '&') : null,
      schedules,
      patterns,
      warnings,
    };
  });

  const ok = lines.filter((l) => !l.error);
  const failed = lines.map((l, i) => (l.error ? `${list[i].code}: ${l.error}` : null)).filter(Boolean);
  console.log(`SJP (${origin}): ${ok.length} ok, ${failed.length} com erro`);
  if (failed.length) console.log(failed.join('\n'));
  return { system: 'sjp', origin, fetchedAt: new Date().toISOString(), lines: ok, failed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const limit = Number(process.env.LIMIT) || undefined;
  await writeJson('data/raw/sjp.json', await fetchSjp({ limit }));
}
