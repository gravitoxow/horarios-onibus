import { prepare, plan } from './planner.js';

// ---------- utilidades ----------
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SYS = { urbs: 'Curitiba', metro: 'Metropolitana', sjp: 'São José' };
const DAYS = { du: 'Dia útil', sab: 'Sábado', dom: 'Domingo/feriado' };
const money = (v) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const hhmm = (m) => {
  const mm = ((Math.round(m) % 1440) + 1440) % 1440;
  return `${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}`;
};
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};

function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return new Date(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1);
}
function isHoliday(d) {
  const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (['01-01', '04-21', '05-01', '09-07', '09-08', '10-12', '11-02', '11-15', '11-20', '12-25'].includes(md)) return true;
  const e = easter(d.getFullYear());
  return [-2, 60].some((n) => { const x = new Date(e); x.setDate(e.getDate() + n); return x.toDateString() === d.toDateString(); });
}
/** Tipo de dia e minuto atual. De madrugada (antes das 3h) ainda vale a tabela do dia anterior. */
function serviceNow(date = new Date()) {
  let d = new Date(date), min = d.getHours() * 60 + d.getMinutes();
  if (min < 180) { d.setDate(d.getDate() - 1); min += 1440; }
  const wd = d.getDay();
  const day = isHoliday(d) || wd === 0 ? 'dom' : wd === 6 ? 'sab' : 'du';
  return { day, min, holiday: isHoliday(d) };
}
/** Minutos em ordem de serviço (madrugada depois da noite vira 24h+). */
function serviceMinutes(times) {
  let late = false;
  return times.map((t) => { const m = toMin(t); if (m >= 240) late = true; return late && m < 240 ? m + 1440 : m; });
}
const until = (m, now) => {
  const d = Math.round(m - now);
  if (d <= 0) return 'agora';
  if (d < 60) return `${d} min`;
  return `${Math.floor(d / 60)}h${String(d % 60).padStart(2, '0')}`;
};
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

// ---------- dados ----------
let INDEX = null;
const lineCache = new Map();
const netCache = new Map();

async function loadIndex() {
  if (INDEX) return INDEX;
  const r = await fetch('data/index.json', { cache: 'no-cache' });
  INDEX = await r.json();
  INDEX.byId = new Map(INDEX.lines.map((l) => [l.id, l]));
  const upd = new Date(INDEX.updatedAt);
  $('#status').textContent = `${upd.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${upd.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  return INDEX;
}
async function loadLine(id) {
  if (!lineCache.has(id)) lineCache.set(id, fetch(`data/lines/${encodeURIComponent(id)}.json`).then((r) => { if (!r.ok) throw new Error('Linha não encontrada'); return r.json(); }));
  return lineCache.get(id);
}
async function loadNet(day) {
  if (!netCache.has(day)) netCache.set(day, fetch(`data/net-${day}.json`).then((r) => r.json()).then(prepare));
  return netCache.get(day);
}

const favs = () => store.get('favs', {});
function toggleFav(line) {
  const f = favs();
  if (f[line.id]) delete f[line.id]; else f[line.id] = line.hash;
  store.set('favs', f);
  return !!f[line.id];
}

// ---------- ícones ----------
const ICON = {
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  route: '<circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5"/>',
  bus: '<rect x="4" y="3" width="16" height="15" rx="3"/><path d="M4 11h16M8 18v3M16 18v3"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  gps: '<circle cx="12" cy="12" r="3.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7.5"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  swap: '<path d="M7 4v16M7 4L3.5 7.5M7 4l3.5 3.5M17 20V4M17 20l-3.5-3.5M17 20l3.5-3.5"/>',
  walk: '<circle cx="13" cy="4" r="1.8"/><path d="M9 21l2.5-7.5L14 16v5M8 11l3-3.5 3 1.5 2 3M11.5 13.5L10 9"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  coin: '<circle cx="12" cy="12" r="8.5"/><path d="M14.5 9.2c-.5-.8-1.4-1.2-2.5-1.2-1.5 0-2.5.8-2.5 1.9 0 2.6 5.2 1.3 5.2 4.1 0 1.1-1.1 2-2.7 2-1.2 0-2.2-.5-2.7-1.4M12 6.5V8M12 16v1.5"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.6v.1"/>',
  live: '<path d="M5 12a7 7 0 0 1 14 0M8.5 12a3.5 3.5 0 0 1 7 0"/><circle cx="12" cy="12" r="1"/>',
};
const ic = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;

// ---------- cores das linhas ----------
const SYS_COLOR = { urbs: '#f37021', metro: '#7b3fe4', sjp: '#0e9f8e' };
const URBS_COLOR = { AZUL: '#1f5eff', VERMELHO: '#d7263d', AMARELO: '#f5c400', LARANJA: '#f37021', VERDE: '#1e9e4a', PRATA: '#8b95a3', CINZA: '#6b7583', BRANCO: '#e9edf2', ROXO: '#7b3fe4', PRETO: '#263248', MARROM: '#8a5a3c', ROSA: '#e0457b' };
const LIGHT = new Set(['#f5c400', '#e9edf2']);
function lineColor(l) {
  const c = (l.sys === 'urbs' && URBS_COLOR[String(l.color || '').toUpperCase()]) || SYS_COLOR[l.sys] || '#7a8599';
  return { c, t: LIGHT.has(c) ? '#1d1600' : '#fff', light: LIGHT.has(c) };
}
const badge = (l, size = '') => { const { c, t } = lineColor(l); return `<span class="badge ${size}" style="--c:${c};--t:${t}">${esc(l.code)}</span>`; };
const sysDot = (s) => `<span class="sys" style="--c:${SYS_COLOR[s]}">${SYS[s]}</span>`;
const title = (s) => String(s || '').toLowerCase().replace(/(^|[\s/(.-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (w) => w.toLowerCase());

// ---------- layout ----------
const view = () => $('#view');
function setTitle(t, back = false) {
  $('#title').textContent = t;
  $('#back').hidden = !back;
  document.title = `${t} · Ônibus`;
}
function setTab(tab) {
  document.body.classList.toggle('home', tab === 'home');
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
}
$('#back').addEventListener('click', () => (history.length > 1 ? history.back() : (location.hash = '#/')));

function lineRow(l) {
  return `<li><a href="#/linha/${encodeURIComponent(l.id)}">${badge(l)}<div class="grow"><div class="title ellipsis">${esc(title(l.name))}</div><div class="small muted ellipsis">${sysDot(l.sys)}${l.cat ? ' · ' + esc(title(l.cat)) : ''}</div></div><span class="chev">${ic('chev', 'sm')}</span></a></li>`;
}

// ---------- mapas ----------
let maps = [];
function clearMaps() { maps.forEach((m) => m.remove()); maps = []; }
function makeMap(el, center = [-25.49, -49.24], zoom = 12) {
  if (!window.L) { el.innerHTML = '<p class="empty">Mapa indisponível sem internet.</p>'; return null; }
  const m = L.map(el, { zoomControl: false, attributionControl: true }).setView(center, zoom);
  L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', { maxZoom: 19, subdomains: 'abcd', attribution: '© OpenStreetMap © CARTO' }).addTo(m);
  maps.push(m);
  return m;
}
const DIR_COLORS = ['#1f5eff', '#d7263d', '#10a35a', '#7b3fe4'];

const countdown = (m, now) => {
  const d = Math.round(m - now);
  if (d <= 0) return '<span class="big soon">agora</span>';
  if (d < 60) return `<span class="big num ${d <= 5 ? 'soon' : ''}">${d}<small>min</small></span>`;
  return `<span class="big num">${Math.floor(d / 60)}h${String(d % 60).padStart(2, '0')}</span>`;
};
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Boa madrugada' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

// ---------- telas ----------
async function homeView() {
  setTitle('Ônibus');
  setTab('home');
  const idx = await loadIndex();
  const f = favs();
  const ids = Object.keys(f).filter((id) => idx.byId.has(id));
  const { day, min, holiday } = serviceNow();
  let html = `
    <section class="hero">
      <div class="row"><div class="hello grow">${greeting()}!</div><span class="daychip">${ic('cal', 'sm')} ${DAYS[day]}${holiday ? ' · feriado' : ''}</span></div>
      <h2>Para onde vamos hoje?</h2>
      <a class="search" href="#/linhas">${ic('search', 'sm')} Buscar linha pelo número ou nome</a>
      <div class="quick"><a href="#/trajeto">${ic('route', 'sm')} Planejar trajeto</a><a href="#/linhas">${ic('bus', 'sm')} Ver linhas</a></div>
    </section>`;
  html += `<div class="section-title"><h2>Favoritas</h2>${ids.length ? '<a href="#/linhas">+ Adicionar</a>' : ''}</div>`;
  if (!ids.length) {
    html += `<div class="card empty">
      <svg viewBox="0 0 120 70" fill="none"><rect x="14" y="10" width="92" height="44" rx="12" fill="var(--primary-soft)"/><rect x="24" y="18" width="30" height="16" rx="4" fill="var(--surface)"/><rect x="62" y="18" width="34" height="16" rx="4" fill="var(--surface)"/><circle cx="36" cy="56" r="7" fill="var(--primary)"/><circle cx="86" cy="56" r="7" fill="var(--primary)"/><path d="M60 40l3 6 6 1-4.5 4 1 6L60 54l-5.5 3 1-6L51 47l6-1z" fill="#ffd54a"/></svg>
      <div><b style="color:var(--ink)">Nenhuma linha favorita ainda</b></div>
      <div class="small">Abra uma linha e toque na estrela. Ela aparece aqui com a contagem para o próximo ônibus.</div><br>
      <a class="btn" href="#/linhas">${ic('search', 'sm')} Buscar linhas</a></div>`;
  } else {
    html += '<div id="favs"><div class="skeleton"></div></div>';
  }
  html += `<div class="section-title"><h2>Sistemas</h2></div>
    <div class="group">${['urbs', 'metro', 'sjp'].map((s) => `<a class="it" style="color:inherit" href="#/linhas?sys=${s}"><span class="ic" style="--c:${SYS_COLOR[s]}">${ic('bus', 'sm')}</span><div class="grow"><b>${SYS[s]}</b><div class="small muted">${idx.systems?.[s]?.count || 0} linhas · ${money(idx.fares?.[s]?.valor)}</div></div><span class="muted">${ic('chev', 'sm')}</span></a>`).join('')}</div>`;
  view().innerHTML = html;
  if (!ids.length) return;
  const lines = await Promise.all(ids.map((id) => loadLine(id).catch(() => null)));
  $('#favs').innerHTML = lines.filter(Boolean).map((l) => {
    const changed = f[l.id] && f[l.id] !== l.hash;
    const groups = (l.schedules?.[day] || []).filter((g) => g.times.length);
    const rows = groups.length
      ? groups.map((g) => {
          const next = serviceMinutes(g.times).filter((m) => m >= min).slice(0, 4);
          return `<div class="dep"><div class="grow"><div class="to ellipsis">Saída <b>${esc(title(g.from))}</b></div>
            ${next.length ? `<div class="nexts">${next.slice(1).map((m) => `<span class="num">${hhmm(m)}</span>`).join('')}</div>` : ''}</div>
            <div class="count">${next.length ? `${countdown(next[0], min)}<div class="at num">${hhmm(next[0])}</div>` : '<div class="at">sem mais<br>hoje</div>'}</div></div>`;
        }).join('')
      : `<div class="dep muted small">Não circula ${DAYS[day].toLowerCase()}.</div>`;
    return `<a class="card fav" href="#/linha/${encodeURIComponent(l.id)}"><div class="head">${badge(l)}<div class="grow"><div class="name ellipsis">${esc(title(l.name))}</div><div class="small">${sysDot(l.sys)}</div></div>${changed ? '<span class="tag warn">horário mudou</span>' : ''}</div>${rows}</a>`;
  }).join('');
}

async function linesView(params) {
  setTitle('Linhas');
  setTab('linhas');
  const idx = await loadIndex();
  const sys = params.get('sys') || store.get('sysFilter', 'all');
  view().innerHTML = `
    <div class="searchbox">
      <label class="input">${ic('search', 'sm')}<input type="search" id="q" placeholder="Número ou nome (ex.: 101, E32, Boqueirão)" autocomplete="off" value="${esc(params.get('q') || '')}"></label>
      <div class="seg" id="sys">${['all', 'urbs', 'metro', 'sjp'].map((s) => `<button class="${s === sys ? 'on' : ''}" data-s="${s}">${s === 'all' ? 'Todas' : SYS[s]}</button>`).join('')}</div>
    </div>
    <p class="small muted" id="cnt" style="margin:8px 4px"></p>
    <div class="card list-card"><ul class="list" id="res"></ul></div>`;
  let cur = sys;
  const render = () => {
    const q = $('#q').value.trim().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const res = idx.lines.filter((l) => (cur === 'all' || l.sys === cur) && (!q || `${l.code} ${l.name} ${(l.cities || []).join(' ')}`.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(q)));
    res.sort((a, b) => (q && a.code.toLowerCase() === q ? -1 : q && b.code.toLowerCase() === q ? 1 : 0));
    $('#cnt').textContent = `${res.length} ${res.length === 1 ? 'linha' : 'linhas'}${res.length > 200 ? ' · mostrando 200' : ''}`;
    $('#res').innerHTML = res.length ? res.slice(0, 200).map(lineRow).join('') : '<li class="empty">Nenhuma linha encontrada.</li>';
  };
  $('#q').addEventListener('input', render);
  $('#sys').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    cur = b.dataset.s;
    store.set('sysFilter', cur);
    document.querySelectorAll('#sys button').forEach((c) => c.classList.toggle('on', c === b));
    render();
  });
  render();
}

async function lineView(id, params) {
  setTab('linhas');
  const idx = await loadIndex();
  const meta = idx.byId.get(id);
  setTitle(meta ? `Linha ${meta.code}` : 'Linha', true);
  view().innerHTML = '<div class="skeleton" style="height:170px"></div><div class="skeleton"></div>';
  const l = await loadLine(id);
  // marca como "vista" a versão atual dos horários (some o aviso de mudança)
  const f = favs();
  if (f[id] && f[id] !== l.hash) { f[id] = l.hash; store.set('favs', f); }
  const now = serviceNow();
  let day = params.get('dia') || now.day;
  const fares = idx.fares?.[l.sys] || {};
  const { c, light } = lineColor(l);
  const fare = l.fare ?? fares.valor;
  const chips = [
    `${money(fare)}`,
    l.sys === 'metro' && fares.cartao && fares.cartao !== fare ? `${money(fares.cartao)} no cartão` : '',
    l.sys === 'sjp' && fares.pix ? `${money(fares.pix)} no PIX` : '',
    l.category ? title(l.category) : '',
    l.operator && l.operator !== l.category ? title(l.operator) : '',
    l.validFrom ? `tabela de ${l.validFrom.split('-').reverse().join('/')}` : '',
  ].filter(Boolean);

  view().innerHTML = `
    <section class="line-hero ${light ? 'light' : ''}" style="--c:${c}">
      <button class="fab-star ${f[id] ? 'on' : ''}" id="fav" aria-label="Favoritar">${ic('star')}</button>
      <div class="code">${esc(l.code)}</div>
      <div class="nm">${esc(title(l.name))}</div>
      <div class="meta">${SYS[l.sys]}${l.cities ? ' · ' + esc(l.cities.map(title).join(', ')) : ''}</div>
      <div class="chips">${chips.map((x) => `<span>${esc(x)}</span>`).join('')}</div>
    </section>
    <div class="actions">
      ${l.live ? `<a class="live" href="${esc(l.live)}" target="_blank" rel="noopener"><span class="dot"></span> Ao vivo</a>` : ''}
      <a href="${esc(l.source)}" target="_blank" rel="noopener" ${l.live ? '' : 'style="grid-column:1/-1"'}>${ic('ext', 'sm')} Fonte oficial</a>
      ${l.itinerary && !l.patterns?.length ? `<a href="${esc(l.itinerary)}" target="_blank" rel="noopener" style="grid-column:1/-1">${ic('pin', 'sm')} Itinerário</a>` : ''}
    </div>
    ${l.info ? `<p class="note">${esc(l.info)}</p>` : ''}
    <div class="seg" id="days">${['du', 'sab', 'dom'].map((d) => `<button class="${d === day ? 'on' : ''}" data-d="${d}">${{ du: 'Dia útil', sab: 'Sábado', dom: 'Domingo' }[d]}${d === now.day ? ' •' : ''}</button>`).join('')}</div>
    <div id="tables" style="margin-top:12px"></div>
    ${l.patterns?.some((p) => p.shape?.length || p.stops?.length) ? '<div class="section-title"><h2>Trajeto</h2></div><div class="map" id="map"></div><div id="stops"></div>' : ''}
    ${l.sys === 'sjp' ? '<p class="note">Horários lidos automaticamente do PDF da prefeitura. Se algo parecer estranho, confira na fonte oficial. Os pontos no mapa são aproximados.</p>' : ''}
    ${l.sys === 'urbs' ? '<p class="note">Horários de saída dos terminais e pontos finais, conforme a URBS. A passagem pelos outros pontos é estimada.</p>' : ''}`;

  $('#fav').addEventListener('click', (e) => {
    const on = toggleFav(l);
    e.currentTarget.classList.toggle('on', on);
    toast(on ? 'Adicionada às favoritas' : 'Removida das favoritas');
  });

  let showPast = false;
  const renderTables = () => {
    const groups = (l.schedules?.[day] || []).filter((g) => g.times.length);
    const isToday = day === now.day;
    $('#tables').innerHTML = groups.length
      ? groups.map((g, gi) => {
          const mins = serviceMinutes(g.times);
          const nextI = isToday ? mins.findIndex((m) => m >= now.min) : -1;
          const na = new Set(g.notAdapted || []);
          const byHour = new Map();
          mins.forEach((m, i) => { const h = Math.floor(m / 60); if (!byHour.has(h)) byHour.set(h, []); byHour.get(h).push(i); });
          const nextH = nextI >= 0 ? Math.floor(mins[nextI] / 60) : Infinity;
          const allPast = isToday && nextI < 0;
          let hidden = 0;
          const hours = [...byHour].map(([h, is]) => {
            const past = isToday && (allPast || h < nextH);
            if (past && !showPast) { hidden += is.length; return ''; }
            return `<div class="hr ${past ? 'past' : ''}"><div class="h num">${String(h % 24).padStart(2, '0')}</div><div class="m">${is.map((i) => `<span class="num ${i === nextI ? 'next' : ''} ${na.has(g.times[i]) ? 'na' : ''}" ${na.has(g.times[i]) ? 'title="sem acessibilidade"' : ''}>:${g.times[i].slice(3)}</span>`).join('')}</div></div>`;
          }).join('');
          const head = isToday && nextI >= 0
            ? `<div class="grow"><div class="from">Próximo ônibus</div><div class="dest ellipsis">Saída ${esc(title(g.from))}</div><div class="in ${mins[nextI] - now.min <= 5 ? 'soon' : ''}">${until(mins[nextI], now.min) === 'agora' ? 'saindo agora' : 'em ' + until(mins[nextI], now.min)}${mins[nextI + 1] ? ` · depois ${hhmm(mins[nextI + 1])}` : ''}</div></div><div class="big num">${hhmm(mins[nextI])}</div>`
            : `<div class="grow"><div class="from">${isToday ? 'Encerrado por hoje' : DAYS[day]}</div><div class="dest ellipsis">Saída ${esc(title(g.from))}</div><div class="small muted">${g.times.length} horários · ${g.times[0]} às ${g.times[g.times.length - 1]}</div></div>`;
          return `<div class="card" style="--c:${DIR_COLORS[gi % 4]}"><div class="next-card">${head}</div>
            <div class="tt">${hidden ? `<button class="more-btn" data-past>Mostrar ${hidden} horários que já passaram</button>` : ''}${hours}</div>
            ${na.size ? '<p class="small muted" style="margin:8px 0 0">Horários com traço laranja: ônibus sem acessibilidade.</p>' : ''}</div>`;
        }).join('')
      : `<div class="card empty">${ic('cal')}<br>Esta linha não circula ${DAYS[day].toLowerCase()}.</div>`;
  };
  $('#tables').addEventListener('click', (e) => { if (e.target.closest('[data-past]')) { showPast = true; renderTables(); } });
  $('#days').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    day = b.dataset.d;
    document.querySelectorAll('#days button').forEach((x) => x.classList.toggle('on', x === b));
    history.replaceState(null, '', `#/linha/${encodeURIComponent(id)}?dia=${day}`);
    renderTables();
  });
  renderTables();

  const mapEl = $('#map');
  if (mapEl) {
    const m = makeMap(mapEl);
    if (m) {
      const bounds = [];
      l.patterns.forEach((p, i) => {
        const col = DIR_COLORS[i % DIR_COLORS.length];
        const pts = p.shape?.length ? p.shape : p.stops.map((s) => [s.lat, s.lon]);
        if (pts.length) { L.polyline(pts, { color: col, weight: 5, opacity: 0.85 }).addTo(m); bounds.push(...pts); }
        if (!p.approx) p.stops.forEach((s) => L.circleMarker([s.lat, s.lon], { radius: 4, color: '#fff', weight: 2, fillColor: col, fillOpacity: 1 }).bindPopup(esc(s.name)).addTo(m));
      });
      if (bounds.length) m.fitBounds(bounds, { padding: [20, 20] });
    }
    const real = l.patterns.filter((p) => !p.approx && p.stops.length);
    $('#stops').innerHTML = real.map((p, i) => `<details class="card" style="--c:${DIR_COLORS[i % 4]}"><summary><span class="ic" style="width:30px;height:30px;border-radius:9px">${ic('pin', 'sm')}</span><div class="grow"><div>Sentido ${esc(title(p.headsign))}</div><div class="small muted" style="font-weight:500">${p.stops.length} pontos</div></div></summary><ul class="stops">${p.stops.map((s) => `<li><span>${esc(title(s.name))}</span><span class="t">+${Math.round(s.t / 60)} min</span></li>`).join('')}</ul></details>`).join('');
  }
}

// ---------- planejador ----------
async function geocode(q) {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lat=-25.50&lon=-49.22&limit=6&lang=pt&bbox=-49.75,-25.95,-48.85,-25.15`;
  const r = await fetch(url);
  const j = await r.json();
  return j.features.map((f) => {
    const p = f.properties;
    const name = [p.name, p.street && `${p.street}${p.housenumber ? ', ' + p.housenumber : ''}`, p.district || p.locality, p.city].filter(Boolean);
    return { label: [...new Set(name)].join(' · '), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
  });
}

async function plannerView() {
  setTitle('Planejar trajeto');
  setTab('trajeto');
  const idx = await loadIndex();
  const now = serviceNow();
  view().innerHTML = `
    <div class="card od">
      <label class="f"><span class="dot"></span><input type="text" id="from" placeholder="De onde você sai?" autocomplete="off"><div class="suggest" id="sfrom" hidden></div></label>
      <label class="f to"><span class="dot"></span><input type="text" id="to" placeholder="Para onde vai?" autocomplete="off"><div class="suggest" id="sto" hidden></div></label>
      <button class="swap" id="swap" aria-label="Inverter origem e destino">${ic('swap', 'sm')}</button>
    </div>
    <div class="pills">
      <button id="gps">${ic('gps', 'sm')} Minha localização</button>
      <button id="pick">${ic('pin', 'sm')} Marcar no mapa</button>
      <label>${ic('cal', 'sm')}<select id="day">${['du', 'sab', 'dom'].map((d) => `<option value="${d}" ${d === now.day ? 'selected' : ''}>${{ du: 'Dia útil', sab: 'Sábado', dom: 'Domingo' }[d]}${d === now.day ? ' (hoje)' : ''}</option>`).join('')}</select></label>
      <label>${ic('clock', 'sm')}<input type="time" id="time" value="${hhmm(now.min)}"></label>
    </div>
    <button class="cta" id="go">${ic('search', 'sm')} Buscar melhor ônibus</button>
    <div class="map" id="pmap" style="margin-top:14px"></div>
    <div id="results"></div>`;

  const saved = store.get('planner', { from: null, to: null });
  const st = { from: saved.from, to: saved.to, picking: null };
  const map = makeMap($('#pmap'));
  const markers = {};
  let routeLayer = null;
  const pinIcon = (which) => window.L && L.divIcon({ className: '', iconSize: [28, 28], iconAnchor: [14, 14], html: `<div style="width:28px;height:28px;border-radius:50%;display:grid;place-items:center;font:800 13px system-ui;color:#fff;background:${which === 'from' ? '#1f5eff' : '#d7263d'};border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.3)">${which === 'from' ? 'A' : 'B'}</div>` });
  const setPoint = (which, p) => {
    st[which] = p;
    $(`#${which}`).value = p ? p.label : '';
    store.set('planner', { from: st.from, to: st.to });
    if (!map) return;
    markers[which]?.remove();
    if (p) markers[which] = L.marker([p.lat, p.lon], { icon: pinIcon(which), title: which === 'from' ? 'Origem' : 'Destino' }).addTo(map);
  };
  setPoint('from', st.from);
  setPoint('to', st.to);

  for (const which of ['from', 'to']) {
    const input = $(`#${which}`), box = $(`#s${which}`);
    let timer;
    input.addEventListener('focus', () => { st.focus = which; });
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 3) { box.hidden = true; return; }
      timer = setTimeout(async () => {
        try {
          const res = await geocode(q);
          box.innerHTML = res.length ? res.map((r, i) => `<button type="button" data-i="${i}">${ic('pin', 'sm')}<span>${esc(r.label)}</span></button>`).join('') : '<button type="button" disabled>Nada encontrado</button>';
          box.hidden = false;
          box.onclick = (e) => {
            e.preventDefault();
            const b = e.target.closest('button[data-i]');
            if (!b) return;
            setPoint(which, res[Number(b.dataset.i)]);
            box.hidden = true;
            map?.setView([res[b.dataset.i].lat, res[b.dataset.i].lon], 15);
          };
        } catch { box.hidden = true; toast('Busca de endereço indisponível agora'); }
      }, 350);
    });
    input.addEventListener('blur', () => setTimeout(() => (box.hidden = true), 250));
  }
  $('#gps').addEventListener('click', () => {
    if (!navigator.geolocation) return toast('Seu navegador não informa a localização');
    navigator.geolocation.getCurrentPosition(
      (pos) => { setPoint(st.focus === 'to' ? 'to' : 'from', { label: 'Minha localização', lat: pos.coords.latitude, lon: pos.coords.longitude }); map?.setView([pos.coords.latitude, pos.coords.longitude], 15); },
      () => toast('Não consegui pegar sua localização'),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  });
  $('#pick').addEventListener('click', () => {
    st.picking = st.from ? 'to' : 'from';
    $('#pmap').scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast(`Toque no mapa para marcar ${st.picking === 'from' ? 'a origem' : 'o destino'}`);
  });
  map?.on('click', (e) => {
    if (!st.picking) return;
    setPoint(st.picking, { label: `Ponto no mapa (${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)})`, lat: e.latlng.lat, lon: e.latlng.lng });
    st.picking = st.picking === 'from' && !st.to ? 'to' : null;
    if (st.picking) toast('Agora toque no destino');
  });
  $('#swap').addEventListener('click', (e) => { e.preventDefault(); const a = st.from; setPoint('from', st.to); setPoint('to', a); });

  $('#go').addEventListener('click', async () => {
    if (!st.from || !st.to) return toast('Escolha a origem e o destino');
    const out = $('#results');
    out.innerHTML = '<div class="section-title"><h2>Opções</h2></div><div class="skeleton"></div><div class="skeleton"></div>';
    const day = $('#day').value;
    let t0 = toMin($('#time').value || hhmm(now.min));
    if (day === now.day && t0 < 180) t0 += 1440;
    try {
      const net = await loadNet(day);
      const res = plan(net, [st.from.lat, st.from.lon], [st.to.lat, st.to.lon], t0, { fares: idx.fares });
      if (!res.length) {
        out.innerHTML = `<div class="card empty" style="margin-top:14px">${ic('bus')}<br>Não achei ônibus para esse trajeto nas próximas horas.<br><br><a class="btn" target="_blank" rel="noopener" href="${gmaps(st)}">${ic('ext', 'sm')} Abrir no Google Maps</a></div>`;
        return;
      }
      out.innerHTML = `<div class="section-title"><h2>Opções</h2><span class="small muted">toque para ver no mapa</span></div>` +
        res.map((j, k) => journeyCard(net, j, k)).join('') +
        `<p class="note">Horários em pontos intermediários são estimados. A tarifa é uma estimativa (integração conforme o sistema). <a target="_blank" rel="noopener" href="${gmaps(st)}">Comparar no Google Maps</a></p>`;
      const draw = (k) => {
        document.querySelectorAll('.opt').forEach((o) => o.classList.toggle('sel', Number(o.dataset.k) === k));
        if (!map) return;
        routeLayer?.remove();
        routeLayer = L.featureGroup().addTo(map);
        res[k].legs.forEach((leg) => {
          if (leg.type !== 'bus') return;
          const p = net.pats[leg.pat];
          const pts = p.s.slice(leg.fromIdx, leg.toIdx + 1).map((s) => [net.stops[s][0], net.stops[s][1]]);
          const meta = idx.byId.get(leg.line[0]) || { sys: leg.line[1] };
          L.polyline(pts, { color: lineColor(meta).c, weight: 6, opacity: 0.9 }).addTo(routeLayer);
        });
        Object.values(markers).forEach((mk) => mk && routeLayer.addLayer(L.marker(mk.getLatLng(), { opacity: 0 })));
        if (routeLayer.getLayers().length) map.fitBounds(routeLayer.getBounds(), { padding: [24, 24] });
      };
      out.onclick = (e) => { const o = e.target.closest('.opt'); if (o && !e.target.closest('a, summary')) draw(Number(o.dataset.k)); };
      draw(0);
      out.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      out.innerHTML = `<div class="card empty">Erro ao calcular: ${esc(e.message)}</div>`;
    }
  });
  if (st.from && st.to && map) map.fitBounds([[st.from.lat, st.from.lon], [st.to.lat, st.to.lon]], { padding: [30, 30] });
}

const gmaps = (st) => `https://www.google.com/maps/dir/?api=1&origin=${st.from.lat},${st.from.lon}&destination=${st.to.lat},${st.to.lon}&travelmode=transit`;

function journeyCard(net, j, k) {
  const stopName = (i) => (i == null ? '' : net.stops[i][3] ? 'ponto aproximado' : title(net.stops[i][2]));
  const meta = (line) => INDEX?.byId.get(line[0]) || { sys: line[1], code: line[2] };
  const buses = j.legs.filter((l) => l.type === 'bus');
  const steps = j.legs.map((l) => {
    if (l.type === 'walk') {
      if (l.min < 1) return '';
      return `<div class="step walk"><div class="tm num">${hhmm(l.dep)}</div><div class="bd"><div class="ttl">${ic('walk', 'sm')} Caminhe ${l.min} min</div><div class="sub">${l.to != null ? `até ${esc(stopName(l.to))}` : 'até o destino'}</div></div></div>`;
    }
    const [id, , code, name] = l.line;
    const n = l.toIdx - l.fromIdx + (l.extra || 0);
    return `<div class="step" style="--c:${lineColor(meta(l.line)).c}"><div class="tm num">${hhmm(l.dep)}</div><div class="bd">
      <div class="ttl">${badge({ ...meta(l.line), code }, 'sm')}<a class="ellipsis" href="#/linha/${encodeURIComponent(id)}">${esc(title(name))}</a></div>
      <div class="sub">Embarque em <b>${esc(stopName(l.from))}</b>, sentido ${esc(title(l.headsign))}</div>
      <div class="sub">${n} ${n === 1 ? 'parada' : 'paradas'} · desça às ${hhmm(l.arr)} em ${esc(stopName(l.to))}</div>
      <div class="sub">Sai do ponto inicial às ${hhmm(l.start)}</div></div></div>`;
  }).join('');
  const dur = Math.round(j.arr - j.dep);
  const chain = j.legs.filter((l) => l.type === 'bus' || l.min >= 1).map((l) => l.type === 'bus' ? badge({ ...meta(l.line), code: l.line[2] }, 'sm') : `<span class="walk">${ic('walk', 'sm')}<span class="small">${l.min}</span></span>`).join('<span class="arrow">›</span>');
  const tr = j.transfers ? (j.transfers > 1 ? `${j.transfers} baldeações` : '1 baldeação') : buses.length ? 'direto' : 'a pé';
  return `<div class="card opt" data-k="${k}">
    <div class="times"><span class="big num">${hhmm(j.dep)}</span><span class="muted">→</span><span class="big num">${hhmm(j.arr)}</span><span class="dur num">${dur} min</span></div>
    <div class="chain">${chain}</div>
    <div class="meta">${k === 0 ? '<span class="tag good">mais rápido</span>' : ''}<span class="tag">${tr}</span><span class="tag">${ic('coin', 'sm')} ≈ ${money(j.fare.total)}</span></div>
    <details ${k === 0 ? 'open' : ''}><summary class="small" style="margin-top:10px;color:var(--primary);font-weight:700;cursor:pointer">Passo a passo</summary><div class="steps">${steps}</div></details></div>`;
}

// ---------- mais ----------
async function moreView() {
  setTitle('Mais');
  setTab('mais');
  const idx = await loadIndex();
  const f = idx.fares || {};
  const fmt = (d) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
  view().innerHTML = `
    <div class="section-title"><h2>Tarifas</h2></div>
    <div class="group">${['urbs', 'metro', 'sjp'].map((s) => `<div class="it"><span class="ic" style="--c:${SYS_COLOR[s]}">${ic('coin', 'sm')}</span><div class="grow"><b>${esc(f[s]?.nome || SYS[s])}</b><div class="small muted">${[f[s]?.cartao && f[s]?.cartao !== f[s]?.valor ? `cartão ${money(f[s].cartao)}` : '', f[s]?.pix ? `PIX ${money(f[s].pix)}` : ''].filter(Boolean).join(' · ') || esc(f[s]?.obs || '')}${f[s]?.fonte ? ` · <a href="${esc(f[s].fonte)}" target="_blank" rel="noopener">fonte</a>` : ''}</div></div><span class="price num">${money(f[s]?.valor)}</span></div>`).join('')}</div>
    <div class="section-title"><h2>Dados</h2></div>
    <div class="group">${['urbs', 'metro', 'sjp'].map((s) => { const x = idx.systems?.[s] || {}; return `<div class="it"><span class="ic" style="--c:${SYS_COLOR[s]}">${ic('bus', 'sm')}</span><div class="grow"><b>${SYS[s]}</b><div class="small muted">${x.count || 0} ${x.count === 1 ? "linha" : "linhas"} · coletado ${fmt(x.fetchedAt)}</div></div>${x.count ? '<span class="tag good">ok</span>' : '<span class="tag warn">sem dados</span>'}</div>`; }).join('')}
      <button class="it" id="refresh" style="width:100%;text-align:left"><span class="ic" style="--c:var(--primary)">${ic('refresh', 'sm')}</span><div class="grow"><b>Recarregar dados agora</b><div class="small muted">Os horários são atualizados sozinhos duas vezes por dia.</div></div></button></div>
    <div class="section-title"><h2>Instalar no celular</h2></div>
    <div class="group"><div class="it"><span class="ic" style="--c:#10a35a">${ic('phone', 'sm')}</span><div class="grow small"><b>Android (Chrome):</b> menu ⋮ → Instalar app</div></div><div class="it"><span class="ic" style="--c:#0d1726">${ic('phone', 'sm')}</span><div class="grow small"><b>iPhone (Safari):</b> Compartilhar → Adicionar à Tela de Início</div></div></div>
    <p class="note">${ic('info', 'sm')} Fontes: URBS (Curitiba), Metrocard/AMEP e Mobilibus (metropolitanas), Prefeitura de São José dos Pinhais. App pessoal, sem vínculo com esses órgãos.</p>`;
  $('#refresh').addEventListener('click', async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.includes('data')).map((k) => caches.delete(k)));
    location.reload();
  });
}

// ---------- roteador ----------
async function route() {
  clearMaps();
  const [path, qs] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(qs || '');
  const parts = path.split('/').filter(Boolean);
  try {
    if (!parts.length) await homeView();
    else if (parts[0] === 'linhas') await linesView(params);
    else if (parts[0] === 'linha') await lineView(decodeURIComponent(parts[1]), params);
    else if (parts[0] === 'trajeto') await plannerView();
    else if (parts[0] === 'mais') await moreView();
    else location.hash = '#/';
  } catch (e) {
    console.error(e);
    view().innerHTML = `<div class="card empty">Não foi possível carregar (${esc(e.message)}). Verifique a internet e tente de novo.</div>`;
  }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
route();

if ('serviceWorker' in navigator) {
  // Quando uma versão nova do app assume, recarrega uma vez para mostrar os arquivos novos
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloaded) { reloaded = true; location.reload(); }
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
}
