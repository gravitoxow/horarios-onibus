// Utilidades compartilhadas pelos robôs de dados.
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const UA = 'horarios-onibus/0.1 (app pessoal de consulta de horarios)';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** fetch com tentativas e tempo limite. */
export async function fetchRetry(url, opts = {}, { tries = 4, timeout = 30000 } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, {
        ...opts,
        headers: { 'User-Agent': UA, ...(opts.headers || {}) },
        signal: ctrl.signal,
      });
      clearTimeout(t);
      if (res.status >= 500 || res.status === 429) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (e) {
      clearTimeout(t);
      lastErr = e;
      await sleep(800 * 2 ** i);
    }
  }
  throw new Error(`Falha ao buscar ${url}: ${lastErr?.message}`);
}

export async function fetchJson(url, opts) {
  const res = await fetchRetry(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
  return res.json();
}

export async function fetchText(url, opts) {
  const res = await fetchRetry(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
  return res.text();
}

/** Executa tarefas com concorrência limitada; erros viram {error}. */
export async function pool(items, n, fn, gap = 0) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        try {
          if (gap) await sleep(gap);
          out[k] = await fn(items[k], k);
        } catch (e) {
          out[k] = { error: String(e?.message || e) };
        }
      }
    }),
  );
  return out;
}

export async function writeJson(path, data, pretty = false) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(data, null, pretty ? 2 : 0));
}

export async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

/** Decodifica polyline codificada (Google, precisão 5) para [[lat, lon], ...]. */
export function decodePolyline(str, precision = 5) {
  let index = 0, lat = 0, lon = 0;
  const coords = [];
  const factor = 10 ** precision;
  while (index < str.length) {
    for (const which of [0, 1]) {
      let result = 0, shift = 0, b;
      do {
        b = str.charCodeAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += delta; else lon += delta;
    }
    coords.push([lat / factor, lon / factor]);
  }
  return coords;
}

/** Distância em metros entre dois pontos [lat, lon]. */
export function haversine(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Arredonda coordenadas para reduzir o tamanho dos arquivos. */
export const r5 = (x) => Math.round(x * 1e5) / 1e5;

/** Simplificação Douglas-Peucker simples (tolerância em graus ~ 1e-4 ≈ 11 m). */
export function simplify(points, tol = 1e-4) {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let maxD = 0, idx = -1;
    const [ax, ay] = points[s], [bx, by] = points[e];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy || 1e-18;
    for (let i = s + 1; i < e; i++) {
      const [px, py] = points[i];
      let t = ((px - ax) * dx + (py - ay) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const qx = ax + t * dx - px, qy = ay + t * dy - py;
      const d = qx * qx + qy * qy;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx >= 0 && maxD > tol * tol) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** "05:23" -> minutos desde 00:00 (horários após meia-noite seguem como 24:xx no app). */
export const toMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Ordena horários de uma tabela tratando a madrugada (00:xx–03:xx) como fim do dia de serviço. */
export function sortServiceTimes(times) {
  const uniq = [...new Set(times.map((t) => t.slice(0, 5)))];
  const key = (t) => {
    const m = toMin(t);
    return m < 4 * 60 ? m + 24 * 60 : m;
  };
  return uniq.sort((a, b) => key(a) - key(b));
}

/** Normaliza texto para comparar nomes (sem acentos, minúsculo, só letras e números). */
export const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\bt\.\s*/g, 'terminal ')
    .replace(/\bterm\b/g, 'terminal')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Similaridade simples por palavras em comum (0–1). */
export function similarity(a, b) {
  const A = new Set(norm(a).split(' ').filter((w) => w.length > 2 && w !== 'terminal'));
  const B = new Set(norm(b).split(' ').filter((w) => w.length > 2 && w !== 'terminal'));
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return common / Math.min(A.size, B.size);
}

/** Datas de referência (próximo dia útil, sábado e domingo) no fuso de Curitiba. */
export function referenceDates(now = new Date()) {
  const local = new Date(now.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  const out = {};
  for (let i = 1; i <= 14 && Object.keys(out).length < 3; i++) {
    const d = new Date(local);
    d.setDate(local.getDate() + i);
    const wd = d.getDay();
    const key = wd === 0 ? 'dom' : wd === 6 ? 'sab' : 'du';
    const iso = d.toISOString().slice(0, 10);
    if (!out[key] && !isHoliday(iso)) out[key] = iso;
  }
  return out;
}

// Feriados (o transporte opera com tabela de domingo). Datas fixas + móveis calculadas.
export function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

export function holidays(year) {
  const fixed = ['01-01', '04-21', '05-01', '09-07', '09-08', '10-12', '11-02', '11-15', '11-20', '12-25'];
  const e = easter(year);
  const add = (n) => new Date(e.getTime() + n * 86400000).toISOString().slice(0, 10);
  return new Set([...fixed.map((d) => `${year}-${d}`), add(-2), add(60)]);
}

export const isHoliday = (iso) => holidays(Number(iso.slice(0, 4))).has(iso);
