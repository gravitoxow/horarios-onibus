// Roda os três robôs. Se uma fonte falhar ou vier "vazia demais", mantém os dados anteriores
// dela, para o app nunca ficar sem horários por causa de um site fora do ar.
import { existsSync } from 'node:fs';
import { readJson, writeJson } from './lib.mjs';
import { fetchUrbs } from './fetch-urbs.mjs';
import { fetchMetro } from './fetch-metro.mjs';
import { fetchSjp } from './fetch-sjp.mjs';

const only = process.env.ONLY ? process.env.ONLY.split(',') : ['urbs', 'metro', 'sjp'];
const fns = { urbs: fetchUrbs, metro: fetchMetro, sjp: fetchSjp };
let problems = 0;

for (const sys of only) {
  const path = `data/raw/${sys}.json`;
  const prev = existsSync(path) ? await readJson(path).catch(() => null) : null;
  try {
    const out = await fns[sys]();
    const prevN = prev?.lines?.length || 0;
    if (out.lines.length === 0 || out.lines.length < prevN * 0.6) {
      console.warn(`⚠ ${sys}: ${out.lines.length} linhas (antes ${prevN}). Mantendo dados anteriores.`);
      problems++;
      continue;
    }
    await writeJson(path, out);
    console.log(`✓ ${sys}: ${out.lines.length} linhas salvas`);
  } catch (e) {
    console.warn(`⚠ ${sys} falhou: ${e.message}. Mantendo dados anteriores.`);
    problems++;
  }
}
if (problems === only.length) {
  console.error('Todas as fontes falharam.');
  process.exit(1);
}
