// Junta as três fontes num formato único e gera os arquivos que o app lê:
//   public/data/index.json        lista de linhas, tarifas, data de atualização
//   public/data/lines/<id>.json   horários, pontos e traçado de cada linha
//   public/data/net-<dia>.json    rede compacta para o planejador de trajetos
import { existsSync } from 'node:fs';
import { rm, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { readJson, writeJson, haversine, toMin } from './lib.mjs';

const OUT = process.env.OUT || 'public/data';
const SYSTEMS = ['urbs', 'metro', 'sjp'];
const DAYS = ['du', 'sab', 'dom'];
const WALK_MAX = 300; // metros entre pontos para baldeação a pé
const WALK_SPEED = 1.2; // m/s
const WALK_DETOUR = 1.25;

const fares = await readJson('data/fares.json');
const raw = {};
for (const s of SYSTEMS) {
  const p = `data/raw/${s}.json`;
  raw[s] = existsSync(p) ? await readJson(p) : { lines: [], fetchedAt: null };
}

await rm(`${OUT}/lines`, { recursive: true, force: true });
await mkdir(`${OUT}/lines`, { recursive: true });

const index = [];
const all = [];
for (const s of SYSTEMS) {
  for (const l of raw[s].lines) {
    const fare = l.fare ?? fares[s]?.valor ?? null;
    const scheduleHash = createHash('sha1').update(JSON.stringify(l.schedules)).digest('hex').slice(0, 10);
    const full = { ...l, fare, hash: scheduleHash };
    all.push(full);
    await writeJson(`${OUT}/lines/${l.id}.json`, full);
    index.push({
      id: l.id,
      sys: s,
      code: l.code,
      name: l.name,
      cat: l.category || l.operator || null,
      color: l.color || null,
      cities: l.cities || undefined,
      fare,
      days: DAYS.filter((d) => l.schedules?.[d]?.some((g) => g.times.length)),
      validFrom: l.validFrom || null,
      hash: scheduleHash,
      map: l.patterns?.some((p) => p.shape?.length) || false,
      live: l.live || undefined,
    });
  }
}
index.sort((a, b) => a.sys.localeCompare(b.sys) || a.code.localeCompare(b.code, 'pt-BR', { numeric: true }));

await writeJson(`${OUT}/index.json`, {
  updatedAt: new Date().toISOString(),
  systems: Object.fromEntries(
    SYSTEMS.map((s) => [s, { fetchedAt: raw[s].fetchedAt, count: raw[s].lines.length, failed: raw[s].failed?.length || 0 }]),
  ),
  fares,
  lines: index,
});

// Horários já vêm em ordem de serviço; madrugada depois da noite vira 24:xx (minuto >= 1440).
function serviceMinutes(times) {
  let late = false;
  return times.map((t) => {
    const m = toMin(t);
    if (m >= 240) late = true;
    return late && m < 240 ? m + 1440 : m;
  });
}

// ---------- Rede para o planejador ----------
// Pontos compartilhados entre linhas (mesmo id) viram um só. Para cada dia, cada sentido
// de cada linha vira um "padrão": lista de pontos + tempo desde o início + horários de saída.
for (const day of DAYS) {
  const stopIdx = new Map();
  const stops = [];
  const lineIdx = new Map();
  const lines = [];
  const pats = [];
  for (const l of all) {
    const groups = l.schedules?.[day] || [];
    for (const p of l.patterns || []) {
      if (p.stops.length < 2) continue;
      const deps = groups.filter((g) => g.dir === p.dir).flatMap((g) => serviceMinutes(g.times));
      if (!deps.length) continue;
      if (!lineIdx.has(l.id)) {
        lineIdx.set(l.id, lines.length);
        lines.push([l.id, l.sys, l.code, l.name, l.fare]);
      }
      const s = [];
      const o = [];
      for (const st of p.stops) {
        if (!stopIdx.has(st.id)) {
          stopIdx.set(st.id, stops.length);
          stops.push([st.lat, st.lon, st.name, st.approx ? 1 : 0]);
        }
        const k = stopIdx.get(st.id);
        if (s.at(-1) === k) continue;
        s.push(k);
        o.push(Math.round(st.t / 60)); // minutos desde a saída
      }
      // tempos sempre crescentes
      for (let i = 1; i < o.length; i++) if (o[i] < o[i - 1]) o[i] = o[i - 1];
      pats.push({ l: lineIdx.get(l.id), h: p.headsign, s, o, d: [...new Set(deps)].sort((a, b) => a - b) });
    }
  }
  // Baldeações a pé entre pontos próximos (grade de ~300 m)
  const cell = 0.003;
  const grid = new Map();
  stops.forEach(([lat, lon], i) => {
    const k = `${Math.floor(lat / cell)},${Math.floor(lon / cell)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  });
  const foot = [];
  stops.forEach(([lat, lon], i) => {
    const gx = Math.floor(lat / cell), gy = Math.floor(lon / cell);
    const near = [];
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (const j of grid.get(`${gx + a},${gy + b}`) || []) {
          if (j <= i) continue;
          const d = haversine([lat, lon], [stops[j][0], stops[j][1]]);
          if (d <= WALK_MAX) near.push([j, d]);
        }
    near.sort((x, y) => x[1] - y[1]);
    for (const [j, d] of near.slice(0, 12)) foot.push([i, j, Math.max(1, Math.round((d * WALK_DETOUR) / WALK_SPEED / 60))]);
  });
  await writeJson(`${OUT}/net-${day}.json`, { day, lines, stops, pats, foot });
  console.log(`rede ${day}: ${stops.length} pontos, ${pats.length} padrões, ${foot.length} ligações a pé`);
}
console.log(`index: ${index.length} linhas (${SYSTEMS.map((s) => `${s} ${raw[s].lines.length}`).join(', ')})`);
