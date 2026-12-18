// Tideflip Duel — canvas UI. Every card has a DAY face and a NIGHT face; the tide
// flips each round and the whole hand turns over with it.
import { CARD_POOL, CARD_BY_ID, FACTIONS, RARITIES, EFFECTS, faceOf, otherFaceOf, faceText } from './cards.js';
import { RIVALS, newBattle, playCard, endPlayerTurn, endEnemyTurn, aiStep, canPlay } from './engine.js';
import { dailySeed, hashSeed } from './rng.js';
import { sfx, setMuted, isMuted } from './sound.js';
import { runSelfTests } from './selftest.js';

const W = 1280, H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const TEST = params.get('test');

const store = {
  get(k, d) { try { const v = localStorage.getItem('tideflip-' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('tideflip-' + k, JSON.stringify(v)); } catch {} },
};

const G = {
  screen: 'title', // title|campaign|codex|battle|help|test
  battle: null, mode: 'campaign', rivalIndex: 0, towerFloor: 1, towerHp: 30,
  unlocked: store.get('unlocked', 1), wins: store.get('wins', 0), bestTower: store.get('bestTower', 0),
  codexFaction: 'all', codexPage: 0, codexSel: CARD_POOL[37],
  selected: -1, hover: -1, buttons: [], floaters: [], shake: 0, flipAnim: 0, lastTide: 'day',
  enemyTimer: 0, paused: false, helpFrom: 'title', banner: '', bannerT: 0, titleTide: 'day', titleTimer: 0,
  message: '', dailyKey: '', resultRecorded: false, testResults: null, time: 0,
};
setMuted(store.get('muted', false));

// ---------- drawing helpers ----------
function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function text(str, x, y, size = 16, color = '#fff', align = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
function wrap(str, x, y, maxW, size, color, lh = size * 1.25, align = 'left') {
  ctx.font = `600 ${size}px "Segoe UI", system-ui, sans-serif`;
  const words = str.split(' '); let line = '', yy = y;
  for (const wd of words) {
    if (ctx.measureText(line + ' ' + wd).width > maxW && line) { text(line, x, yy, size, color, align); line = wd; yy += lh; }
    else line = line ? line + ' ' + wd : wd;
  }
  if (line) text(line, x, yy, size, color, align);
  return yy;
}
function button(id, x, y, w, h, label, opts = {}) {
  const hover = mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
  G.buttons.push({ id, x, y, w, h, data: opts.data });
  const grad = ctx.createLinearGradient(x, y, x, y + h);
  if (opts.primary) { grad.addColorStop(0, hover ? '#ffc65c' : '#ffb02e'); grad.addColorStop(1, hover ? '#f08c1a' : '#e07b12'); }
  else if (opts.disabled) { grad.addColorStop(0, '#3a4356'); grad.addColorStop(1, '#2a3142'); }
  else { grad.addColorStop(0, hover ? 'rgba(80,110,160,.95)' : 'rgba(38,54,84,.92)'); grad.addColorStop(1, hover ? 'rgba(52,78,122,.95)' : 'rgba(24,36,60,.92)'); }
  rr(x, y, w, h, 10); ctx.fillStyle = grad; ctx.fill();
  ctx.strokeStyle = opts.primary ? '#ffe1a6' : 'rgba(160,200,255,.55)'; ctx.lineWidth = 1.5; ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, opts.size || 17, opts.disabled ? '#8b96a8' : (opts.primary ? '#3a2200' : '#eaf3ff'), 'center', 800);
  return hover;
}
const mouse = { x: -99, y: -99 };

function factionOf(card) { return FACTIONS.find(f => f.id === card.faction); }

// One card, current face up, with the OTHER face previewed on the flip strip at the
// bottom — the whole game in one glance: "this sword becomes a cure at night".
function drawCard(x, y, w, h, card, tide, opts = {}) {
  const f = factionOf(card), face = faceOf(card, tide), other = otherFaceOf(card, tide);
  const flipScale = opts.flipScale !== undefined ? Math.max(0.08, Math.abs(opts.flipScale)) : 1;
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2); ctx.scale(flipScale, 1); ctx.translate(-w / 2, -h / 2);
  if (opts.dim) ctx.globalAlpha = 0.55;
  ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = opts.glow ? 22 : 8; ctx.shadowOffsetY = 4;
  const [c1, c2] = tide === 'day' ? f.day : f.night;
  const grad = ctx.createLinearGradient(0, 0, 0, h); grad.addColorStop(0, c2); grad.addColorStop(1, c1);
  rr(0, 0, w, h, 12); ctx.fillStyle = grad; ctx.fill();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.strokeStyle = opts.selected ? '#ffd94d' : RARITIES[card.rarity].gem;
  ctx.lineWidth = opts.selected ? 3.5 : (card.rarity >= 2 ? 2.5 : 1.5); ctx.stroke();
  // art window: procedural sun/moon over waves in faction colours
  const aw = w - 16, ah = h * (h > 170 ? 0.32 : 0.26);
  rr(8, 30, aw, ah, 8); ctx.save(); ctx.clip();
  const sky = ctx.createLinearGradient(0, 30, 0, 30 + ah);
  if (tide === 'day') { sky.addColorStop(0, '#bfeaff'); sky.addColorStop(1, '#fff3c4'); }
  else { sky.addColorStop(0, '#0d1440'); sky.addColorStop(1, '#2b3a7a'); }
  ctx.fillStyle = sky; ctx.fillRect(8, 30, aw, ah);
  ctx.beginPath(); ctx.arc(w / 2, 30 + ah * 0.52, ah * 0.3, 0, 7);
  ctx.fillStyle = tide === 'day' ? '#ffb02e' : '#e8ecff'; ctx.fill();
  if (tide === 'night') { ctx.beginPath(); ctx.arc(w / 2 + ah * 0.16, 30 + ah * 0.44, ah * 0.26, 0, 7); ctx.fillStyle = '#16205c'; ctx.fill(); }
  ctx.fillStyle = 'rgba(10,60,110,.55)';
  for (let i = 0; i < 3; i++) { ctx.beginPath(); for (let px = 8; px <= 8 + aw; px += 6) ctx.lineTo(px, 30 + ah - 6 - i * 7 + Math.sin(px / 14 + i * 2 + card.cost) * 3); ctx.lineTo(8 + aw, 30 + ah); ctx.lineTo(8, 30 + ah); ctx.fill(); }
  text(f.glyph, w / 2, 30 + ah * 0.52, ah * 0.52, tide === 'day' ? 'rgba(90,40,0,.75)' : 'rgba(220,230,255,.9)', 'center', 900);
  ctx.restore();
  rr(8, 30, aw, ah, 8); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1; ctx.stroke();
  // name + cost + rarity
  let nameSize = w > 120 ? 13.5 : 11;
  const shortName = card.name.replace(/,.*$/, '');
  ctx.font = `800 ${nameSize}px "Segoe UI", system-ui, sans-serif`;
  while (ctx.measureText(shortName).width > w - 44 && nameSize > 8) { nameSize -= 0.5; ctx.font = `800 ${nameSize}px "Segoe UI", system-ui, sans-serif`; }
  text(shortName, 10, 15, nameSize, '#ffffff', 'left', 800);
  ctx.beginPath(); ctx.arc(w - 17, 17, 13, 0, 7); ctx.fillStyle = '#123a8f'; ctx.fill();
  ctx.strokeStyle = '#7fe7ff'; ctx.lineWidth = 2; ctx.stroke();
  text(String(card.cost), w - 17, 18, 16, '#fff', 'center', 900);
  if (h > 170) {
    ctx.beginPath(); ctx.arc(14, h - 40, 5, 0, 7); ctx.fillStyle = RARITIES[card.rarity].gem; ctx.fill();
    text(`${f.glyph} ${f.zh} · ${RARITIES[card.rarity].name}`, 24, h - 40, 10.5, 'rgba(255,255,255,.85)');
  }
  // current face effect
  const ey = 38 + ah;
  wrap(`${tide === 'day' ? '☼' : '☾'} ${EFFECTS[face.kind].icon} ${faceText(face)}`, w / 2, ey + 11, w - 14, w > 120 ? 14.5 : 11.5, '#ffffff', 16, 'center');
  if (card.rider && h > 170) text(`+ ${faceText(card.rider)}`, w / 2, ey + 42, 11.5, '#ffe9a6', 'center', 700);
  // flip strip: the other face, waiting for the tide
  rr(6, h - 30, w - 12, 24, 7); ctx.fillStyle = tide === 'day' ? 'rgba(10,16,60,.78)' : 'rgba(255,170,40,.85)'; ctx.fill();
  const flipLabel = `⇋ ${tide === 'day' ? '☾ NIGHT' : '☼ DAY'}: ${EFFECTS[other.kind].icon} ${faceText(other)}`;
  let flipSize = w > 120 ? 11.5 : 9.5;
  ctx.font = `800 ${flipSize}px "Segoe UI", system-ui, sans-serif`;
  while (ctx.measureText(flipLabel).width > w - 14 && flipSize > 7) { flipSize -= 0.5; ctx.font = `800 ${flipSize}px "Segoe UI", system-ui, sans-serif`; }
  text(flipLabel, w / 2, h - 17, flipSize, tide === 'day' ? '#cdd9ff' : '#3a2200', 'center', 800);
  ctx.restore();
}

function drawBackground(tide, t) {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  if (tide === 'day') { grad.addColorStop(0, '#0b4a73'); grad.addColorStop(0.55, '#0e7c9c'); grad.addColorStop(1, '#083a5c'); }
  else { grad.addColorStop(0, '#070d2e'); grad.addColorStop(0.55, '#14245e'); grad.addColorStop(1, '#0a1238'); }
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  // sun / moon
  const sx = 1120, sy = 92;
  const glow = ctx.createRadialGradient(sx, sy, 8, sx, sy, 150);
  glow.addColorStop(0, tide === 'day' ? 'rgba(255,190,70,.55)' : 'rgba(190,205,255,.35)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow; ctx.fillRect(sx - 160, sy - 160, 320, 320);
  ctx.beginPath(); ctx.arc(sx, sy, 40, 0, 7); ctx.fillStyle = tide === 'day' ? '#ffb02e' : '#e8ecff'; ctx.fill();
  if (tide === 'night') { ctx.beginPath(); ctx.arc(sx + 20, sy - 12, 34, 0, 7); ctx.fillStyle = '#0d1848'; ctx.fill();
    ctx.fillStyle = '#fff'; for (let i = 0; i < 70; i++) { const px = (i * 173) % W, py = (i * 97) % 380; ctx.globalAlpha = 0.35 + 0.6 * Math.abs(Math.sin(t / 900 + i)); ctx.fillRect(px, py, 2, 2); } ctx.globalAlpha = 1; }
  // waves
  for (let layer = 0; layer < 4; layer++) {
    ctx.beginPath();
    const base = 560 + layer * 44;
    for (let px = 0; px <= W; px += 8) ctx.lineTo(px, base + Math.sin(px / 90 + t / 1400 + layer * 1.7) * 9);
    ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath();
    ctx.fillStyle = tide === 'day' ? `rgba(6,60,100,${0.16 + layer * 0.13})` : `rgba(4,10,40,${0.2 + layer * 0.14})`;
    ctx.fill();
  }
}

function hpBar(x, y, w, hp, maxHp, color) {
  rr(x, y, w, 20, 9); ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fill();
  const frac = Math.max(0, hp / maxHp);
  if (frac > 0) { rr(x + 2, y + 2, (w - 4) * frac, 16, 7); ctx.fillStyle = hp <= 8 ? '#ff5252' : color; ctx.fill(); }
  text(`♥ ${Math.max(0, hp)} / ${maxHp}`, x + w / 2, y + 11, 14, '#fff', 'center', 900);
}
function statusChips(side, x, y) {
  const chips = [];
  if (side.shield > 0) chips.push([`⛨ ${side.shield}`, '#7fe7ff']);
  if (side.poison > 0) chips.push([`☠ ${side.poison}`, '#9dff57']);
  if (side.regen > 0) chips.push([`❀ ${side.regen}`, '#a6ff9e']);
  if (side.strength > 0) chips.push([`▲ ${side.strength}`, '#ffd94d']);
  if (side.weaken > 0) chips.push([`▼ ${side.weaken}`, '#ff9db0']);
  let cx = x;
  for (const [label, color] of chips) {
    ctx.font = '800 13px "Segoe UI", system-ui, sans-serif';
    const w = ctx.measureText(label).width + 16;
    rr(cx, y, w, 22, 11); ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
    text(label, cx + w / 2, y + 12, 13, color, 'center', 800);
    cx += w + 6;
  }
}
function energyOrbs(side, x, y) {
  for (let i = 0; i < side.maxEnergy; i++) {
    ctx.beginPath(); ctx.arc(x + i * 26, y, 11, 0, 7);
    ctx.fillStyle = i < side.energy ? '#ffd94d' : 'rgba(255,255,255,.18)'; ctx.fill();
    ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 1.2; ctx.stroke();
    if (i < side.energy) text('⚡', x + i * 26, y + 1, 12, '#7a4d00', 'center', 900);
  }
  text(`${side.energy}/${side.maxEnergy}`, x + side.maxEnergy * 26 + 6, y + 1, 14, '#ffe9a6', 'left', 800);
}

// ---------- screens ----------
function drawTitle(t) {
  drawBackground(G.titleTide, t);
  text('潮汐翻面决斗', W / 2, 74, 30, G.titleTide === 'day' ? '#bfeaff' : '#cdd9ff', 'center', 800);
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 14;
  text('TIDEFLIP DUEL', W / 2, 128, 76, '#ffffff', 'center', 900); ctx.restore();
  text('Every card flips each turn — your sword by day is your shield by night.', W / 2, 176, 21, '#ffe9a6', 'center', 700);
  text('240 double-faced cards · 6 factions · 8 AI rivals · campaign / daily / endless tower', W / 2, 204, 16, 'rgba(255,255,255,.85)', 'center', 600);
  // three demo cards flipping with the title tide
  const demo = [CARD_POOL[47], CARD_POOL[128], CARD_POOL[205]];
  const flipScale = G.flipAnim > 0 ? Math.cos((1 - G.flipAnim) * Math.PI) : 1;
  demo.forEach((c, i) => drawCard(300 + i * 185, 232, 160, 224, c, G.titleTide, { flipScale, glow: true }));
  text(G.titleTide === 'day' ? '☼ DAY faces — in 3 seconds the tide flips…' : '☾ NIGHT faces — same cards, other side!', W / 2, 482, 17, '#fff', 'center', 800);
  const bx = W / 2 - 170;
  button('campaign', bx, 508, 340, 48, `✕  Campaign — ${Math.min(G.unlocked, 8)}/8 rivals unlocked`, { primary: true, size: 18 });
  button('daily', bx, 564, 164, 42, '☼ Daily Duel', { size: 16 });
  button('tower', bx + 176, 564, 164, 42, `♟ Endless Tower${G.bestTower ? ' · best ' + G.bestTower : ''}`, { size: 15 });
  button('codex', bx, 614, 164, 42, '▦ Card Codex (240)', { size: 15 });
  button('help', bx + 176, 614, 164, 42, '? How to Play', { size: 16 });
  text(`Wins: ${G.wins}   ·   Keys: 1-9 select · Enter play · Space end turn · P pause · M ${isMuted() ? 'unmute' : 'mute'}`, W / 2, 688, 14, 'rgba(255,255,255,.75)', 'center', 600);
}

function drawCampaign(t) {
  drawBackground('night', t);
  text('✕ CAMPAIGN — Eight Rivals of the Two Skies', W / 2, 52, 34, '#fff', 'center', 900);
  text('Beat a rival to unlock the next. Each deck bends the tide a different way.', W / 2, 86, 16, '#cdd9ff', 'center', 600);
  RIVALS.forEach((r, i) => {
    const x = 70 + (i % 4) * 292, y = 118 + Math.floor(i / 4) * 238, w = 268, h = 216;
    const locked = i >= G.unlocked;
    const hover = !locked && mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
    if (!locked) G.buttons.push({ id: 'rival', x, y, w, h, data: i });
    rr(x, y, w, h, 16);
    const grad = ctx.createLinearGradient(x, y, x, y + h);
    grad.addColorStop(0, locked ? 'rgba(30,38,58,.92)' : 'rgba(28,48,86,.95)');
    grad.addColorStop(1, locked ? 'rgba(18,24,40,.92)' : 'rgba(14,28,56,.95)');
    ctx.fillStyle = grad; ctx.fill();
    ctx.strokeStyle = hover ? '#ffd94d' : r.color; ctx.lineWidth = hover ? 3 : 2; ctx.stroke();
    ctx.beginPath(); ctx.arc(x + w / 2, y + 52, 34, 0, 7); ctx.fillStyle = locked ? '#39435a' : r.color; ctx.fill();
    text(locked ? '🔒' : r.glyph, x + w / 2, y + 54, 36, '#10203c', 'center', 900);
    text(locked ? '???' : r.name, x + w / 2, y + 104, 17, '#fff', 'center', 900);
    text(locked ? 'Win the previous duel' : `${r.zh} · ♥ ${r.hp} HP`, x + w / 2, y + 126, 13.5, '#cdd9ff', 'center', 600);
    if (!locked) {
      const fNames = r.factions.map(id => FACTIONS.find(f => f.id === id).name).join(' + ');
      text(`${fNames} · ${r.style}`, x + w / 2, y + 148, 13, '#ffe9a6', 'center', 700);
      wrap(`“${r.taunt}”`, x + w / 2, y + 176, w - 28, 13.5, 'rgba(255,255,255,.85)', 17, 'center');
      text(i < G.unlocked - 1 || (G.wins > 0 && i < G.unlocked - 1) ? '✓ beaten — rematch' : '▶ FIGHT', x + w / 2, y + h - 18, 14, '#7fe7ff', 'center', 900);
    }
  });
  button('back', 70, 618, 160, 44, '← Back', {});
  text('Your deck: Tidecallers + Sunforged + Stardust (24 cards from the 240-card pool)', W / 2 + 80, 641, 15, 'rgba(255,255,255,.8)', 'center', 600);
}

function codexList() { return G.codexFaction === 'all' ? CARD_POOL : CARD_POOL.filter(c => c.faction === G.codexFaction); }
function drawCodex(t) {
  drawBackground('night', t);
  text('▦ CARD CODEX — 240 Double-Faced Cards', 56, 44, 32, '#fff', 'left', 900);
  text('Every card: ☼ DAY face ⇄ ☾ NIGHT face. The tide decides which one you hold.', 56, 74, 15.5, '#cdd9ff');
  const filters = [['all', 'All 240'], ...FACTIONS.map(f => [f.id, `${f.glyph} ${f.zh} ${f.name} 40`])];
  let fx = 56;
  for (const [id, label] of filters) {
    ctx.font = '800 14px "Segoe UI", system-ui, sans-serif';
    const w = ctx.measureText(label).width + 26;
    button('codexFilter', fx, 92, w, 34, label, { size: 14, primary: G.codexFaction === id, data: id });
    fx += w + 8;
  }
  const list = codexList(), perPage = 30, pages = Math.ceil(list.length / perPage);
  G.codexPage = Math.max(0, Math.min(pages - 1, G.codexPage));
  const pageCards = list.slice(G.codexPage * perPage, G.codexPage * perPage + perPage);
  pageCards.forEach((card, i) => {
    const x = 56 + (i % 6) * 138, y = 140 + Math.floor(i / 6) * 102;
    G.buttons.push({ id: 'codexCard', x, y, w: 128, h: 94, data: card.id });
    const f = factionOf(card);
    rr(x, y, 128, 94, 10);
    const grad = ctx.createLinearGradient(x, y, x, y + 94);
    grad.addColorStop(0, f.day[1]); grad.addColorStop(1, f.night[0]);
    ctx.fillStyle = grad; ctx.fill();
    ctx.strokeStyle = G.codexSel.id === card.id ? '#ffd94d' : RARITIES[card.rarity].gem;
    ctx.lineWidth = G.codexSel.id === card.id ? 3 : 1.5; ctx.stroke();
    text(card.name.replace(/,.*$/, ''), x + 8, y + 15, 11.5, '#fff', 'left', 800);
    ctx.beginPath(); ctx.arc(x + 112, y + 15, 10, 0, 7); ctx.fillStyle = '#123a8f'; ctx.fill(); ctx.strokeStyle = '#7fe7ff'; ctx.stroke();
    text(String(card.cost), x + 112, y + 16, 12, '#fff', 'center', 900);
    text(`☼ ${EFFECTS[card.day.kind].icon} ${faceText(card.day)}`, x + 8, y + 40, 11.5, '#fff3c4', 'left', 700);
    text(`☾ ${EFFECTS[card.night.kind].icon} ${faceText(card.night)}`, x + 8, y + 59, 11.5, '#cdd9ff', 'left', 700);
    text(`${f.zh} · ${RARITIES[card.rarity].name}`, x + 8, y + 79, 10.5, 'rgba(255,255,255,.8)');
  });
  // detail: both faces side by side
  const sel = G.codexSel;
  text('BOTH FACES', 1006, 140, 15, '#ffe9a6', 'center', 900);
  drawCard(912, 158, 128, 180, sel, 'day', { glow: true });
  drawCard(1052, 158, 128, 180, sel, 'night', { glow: true });
  text('⇋', 1046, 248, 26, '#ffd94d', 'center', 900);
  wrap(`“${sel.flavor}”`, 1046, 366, 260, 14, 'rgba(255,255,255,.85)', 19, 'center');
  const counts = RARITIES.map((r, i) => `${r.name} ${CARD_POOL.filter(c => c.rarity === i).length}`).join(' · ');
  wrap(`Pool: ${counts}. Epic & legendary cards carry a rider bonus on both faces.`, 1046, 430, 262, 13, '#cdd9ff', 18, 'center');
  button('codexPrev', 56, 664, 120, 38, '← Prev', { disabled: G.codexPage === 0 });
  text(`Page ${G.codexPage + 1} / ${pages} — ${list.length} cards`, 330, 684, 15, '#fff', 'center', 700);
  button('codexNext', 486, 664, 120, 38, 'Next →', { disabled: G.codexPage >= pages - 1 });
  button('back', 1060, 664, 160, 38, '← Back', {});
}

function drawHelp(t) {
  drawBackground(G.battle ? G.battle.tide : 'day', t);
  rr(240, 60, 800, 600, 20); ctx.fillStyle = 'rgba(8,18,40,.94)'; ctx.fill();
  ctx.strokeStyle = '#7fe7ff'; ctx.lineWidth = 2; ctx.stroke();
  text('⇋ HOW TIDEFLIP DUEL WORKS', W / 2, 104, 32, '#fff', 'center', 900);
  const lines = [
    ['☼☾ The tide flips every round.', 'Round 1 is DAY, round 2 is NIGHT, and so on. When it flips, EVERY card in both hands turns over: the strip at the bottom of each card shows what it becomes. Plan one round ahead — hold the sword tonight, swing it tomorrow.'],
    ['⚡ Energy & cards.', 'You start with 3 energy (growing to 6), draw 2 cards a turn, hand limit 9. Click a card (or 1-9 then Enter) to play its current face. Space ends your turn.'],
    ['✧ Combos.', '3rd card in a turn: draw 1. 5th card: a 4-damage finishing surge. Cheap cards chain beautifully.'],
    ['⛨☠❀▲▼ Statuses.', 'Shield absorbs damage. Poison ticks each turn. Regen heals each round. Strength boosts strikes; Weaken cuts them.'],
    ['⇋⚓ Bend the tide.', 'Turntide cards flip the tide mid-round — both hands turn over instantly. Stillwater locks the tide for a round when the current faces favour you.'],
    ['🏆 Win.', 'Drop the rival to 0 HP. Campaign unlocks 8 rivals; Daily Duel is seeded by the UTC date; the Endless Tower heals less after every floor.'],
  ];
  let y = 150;
  for (const [head, body] of lines) { text(head, 290, y, 18, '#ffe9a6', 'left', 900); y = wrap(body, 290, y + 26, 700, 15, '#eaf3ff', 20) + 34; }
  button('helpBack', W / 2 - 110, 596, 220, 46, '← Back to the duel', { primary: true });
}

// ---------- battle ----------
function drawBattle(t) {
  const b = G.battle; if (!b) return;
  const tide = b.tide;
  ctx.save();
  if (G.shake > 0) ctx.translate((Math.random() - 0.5) * G.shake, (Math.random() - 0.5) * G.shake);
  drawBackground(tide, t);
  const flipScale = G.flipAnim > 0 ? Math.cos((1 - G.flipAnim) * Math.PI) : 1;

  // top tide banner — the mechanic, always on screen
  rr(340, 12, 600, 54, 14);
  ctx.fillStyle = tide === 'day' ? 'rgba(255,176,46,.92)' : 'rgba(16,24,72,.94)'; ctx.fill();
  ctx.strokeStyle = tide === 'day' ? '#fff3c4' : '#7a9cff'; ctx.lineWidth = 2; ctx.stroke();
  const next = b.tideLocked > 0 ? `${tide.toUpperCase()} holds (locked ⚓)` : `next round ⇋ ${tide === 'day' ? '☾ NIGHT' : '☼ DAY'}`;
  text(`${tide === 'day' ? '☼ DAY TIDE' : '☾ NIGHT TIDE'} · Round ${b.round} · all cards show their ${tide.toUpperCase()} face · ${next}`,
    W / 2, 40, 17.5, tide === 'day' ? '#3a2200' : '#eaf3ff', 'center', 900);
  text(G.mode === 'campaign' ? `✕ Campaign ${G.rivalIndex + 1}/8` : G.mode === 'daily' ? `☼ Daily Duel ${G.dailyKey}` : `♟ Endless Tower · Floor ${G.towerFloor}`,
    24, 40, 16, '#fff', 'left', 800);
  button('pauseBtn', 1052, 14, 62, 40, G.paused ? '▶' : '❚❚', { size: 15 });
  button('helpBtn', 1122, 14, 46, 40, '?', { size: 18 });
  button('muteBtn', 1176, 14, 62, 40, isMuted() ? '🔇' : '🔊', { size: 16 });

  // enemy panel + hand (half-public: you see their current faces)
  const e = b.enemy, p = b.player;
  ctx.beginPath(); ctx.arc(84, 118, 40, 0, 7); ctx.fillStyle = b.rival.color; ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.stroke();
  text(b.rival.glyph, 84, 120, 42, '#10203c', 'center', 900);
  text(`${b.rival.name}  ${b.rival.zh}`, 140, 92, 19, '#fff', 'left', 900);
  hpBar(140, 106, 300, e.hp, e.maxHp, '#ff7a59');
  statusChips(e, 140, 132);
  energyOrbs(e, 470, 116);
  text(`Deck ${e.deck.length} · Discard ${e.discard.length}`, 470, 146, 13.5, 'rgba(255,255,255,.85)', 'left', 700);
  const eHandW = Math.min(104, 560 / Math.max(1, e.hand.length));
  e.hand.forEach((id, i) => {
    drawCard(700 + i * (eHandW + 6), 78, eHandW, eHandW * 1.4, CARD_BY_ID.get(id), tide, { flipScale });
  });
  text('rival hand (faces public — plan around them!)', 700, 240, 12.5, 'rgba(255,255,255,.75)');

  // centre table: last plays + combo + log
  rr(300, 262, 680, 196, 18); ctx.fillStyle = 'rgba(4,16,36,.55)'; ctx.fill();
  ctx.strokeStyle = 'rgba(160,200,255,.35)'; ctx.lineWidth = 1.5; ctx.stroke();
  if (b.lastPlay) {
    const lc = CARD_BY_ID.get(b.lastPlay.cardId);
    drawCard(604, 292, 88, 124, lc, b.lastPlay.tide, { glow: true });
    text(`${b.lastPlay.who === 'player' ? 'You played' : b.rival.name.split(' ')[0] + ' played'}: ${lc.name.replace(/,.*$/, '')}`,
      648, 436, 14, '#ffe9a6', 'center', 800);
  } else {
    text('⇋', 648, 340, 64, 'rgba(255,255,255,.5)', 'center', 900);
    text('Play a card — remember, it flips next round', 648, 396, 16, 'rgba(255,255,255,.85)', 'center', 700);
  }
  if (b.combo >= 2) text(`✧ COMBO x${b.combo}${b.combo === 2 ? ' — one more draws!' : b.combo === 4 ? ' — one more surges!' : ''}`,
    648, 278, 19, '#ffd94d', 'center', 900);
  // log panel right
  rr(1000, 262, 256, 196, 14); ctx.fillStyle = 'rgba(4,16,36,.68)'; ctx.fill();
  ctx.strokeStyle = 'rgba(160,200,255,.3)'; ctx.stroke();
  text('DUEL LOG', 1016, 282, 13, '#7fe7ff', 'left', 900);
  let logY = 306; const logLines = b.log.slice(-6);
  logLines.forEach((line, i) => { logY = wrap(line, 1016, logY, 228, 12, i === logLines.length - 1 ? '#ffffff' : 'rgba(255,255,255,.72)', 15) + 19; });
  // taunt / message left
  wrap(`“${b.rival.taunt}”`, 24, 282, 250, 15, 'rgba(255,255,255,.9)', 20);
  if (G.message) wrap(G.message, 24, 340, 250, 15, '#ffe9a6', 20);
  text(b.phase === 'player' ? '▶ YOUR TURN' : b.phase === 'enemy' ? `⏳ ${b.rival.name.split(' ')[0]} is thinking…` : '',
    24, 430, 19, b.phase === 'player' ? '#9dff57' : '#ffd94d', 'left', 900);

  // player panel
  ctx.beginPath(); ctx.arc(84, 540, 40, 0, 7); ctx.fillStyle = '#35c4e8'; ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.stroke();
  text('≋', 84, 542, 42, '#083a5c', 'center', 900);
  text('You — Tidecaller', 140, 514, 19, '#fff', 'left', 900);
  hpBar(140, 528, 300, p.hp, p.maxHp, '#57c84b');
  statusChips(p, 140, 554);
  energyOrbs(p, 152, 596);
  text(`Deck ${p.deck.length} · Discard ${p.discard.length} · Hand ${p.hand.length}/9`, 24, 640, 14, 'rgba(255,255,255,.85)', 'left', 700);
  text(`⇋ flips so far: ${b.flips} · best combo x${b.bestCombo}`, 24, 668, 14, 'rgba(255,255,255,.75)');

  // player hand
  const n = p.hand.length, cw = 128, ch = 186;
  const spacing = n <= 5 ? cw + 10 : Math.min(122, 730 / n);
  const startX = 700 - ((n - 1) * spacing + cw) / 2;
  G.handRects = [];
  p.hand.forEach((id, i) => {
    const card = CARD_BY_ID.get(id);
    const lift = (i === G.hover || i === G.selected) && b.phase === 'player' ? 26 : 0;
    const x = startX + i * spacing, y = 518 - lift;
    G.handRects.push({ x, y, w: cw, h: ch, i });
    drawCard(x, y, cw, ch, card, tide, { flipScale, selected: i === G.selected, dim: b.phase !== 'player' || card.cost > p.energy, glow: i === G.hover });
    text(String(i + 1), x + cw / 2, y + ch + 4, 12, 'rgba(255,255,255,.7)', 'center', 800);
  });

  if (b.phase === 'player' && !G.paused) button('endTurn', 1086, 540, 170, 64, `END TURN ▸ ⇋ flip`, { primary: true, size: 17 });
  else if (b.phase === 'enemy') { rr(1086, 540, 170, 64, 10); ctx.fillStyle = 'rgba(20,30,54,.9)'; ctx.fill(); text('Rival turn…', 1171, 572, 17, '#cdd9ff', 'center', 800); }

  // floaters
  for (const fl of G.floaters) text(fl.text, fl.x, fl.y, fl.size, fl.color, 'center', 900);
  if (G.bannerT > 0) {
    ctx.save(); ctx.globalAlpha = Math.min(1, G.bannerT / 400);
    text(G.banner, W / 2, 250, 44, '#ffffff', 'center', 900); ctx.restore();
  }
  ctx.restore();

  if (G.paused && b.phase !== 'over') drawPause();
  if (b.phase === 'over') drawResult();
}

function drawPause() {
  ctx.fillStyle = 'rgba(4,10,26,.72)'; ctx.fillRect(0, 0, W, H);
  rr(440, 200, 400, 320, 20); ctx.fillStyle = 'rgba(10,22,48,.97)'; ctx.fill();
  ctx.strokeStyle = '#7fe7ff'; ctx.lineWidth = 2; ctx.stroke();
  text('❚❚ PAUSED', W / 2, 252, 36, '#fff', 'center', 900);
  button('resume', 520, 292, 240, 48, '▶ Resume', { primary: true });
  button('restart', 520, 352, 240, 48, '↻ Restart duel', {});
  button('quitToMenu', 520, 412, 240, 48, '⌂ Quit to menu', {});
}

function drawResult() {
  const b = G.battle, won = b.winner === 'player';
  ctx.fillStyle = won ? 'rgba(30,24,4,.62)' : 'rgba(20,4,10,.68)'; ctx.fillRect(0, 0, W, H);
  rr(340, 120, 600, 470, 24);
  const grad = ctx.createLinearGradient(0, 120, 0, 590);
  grad.addColorStop(0, won ? 'rgba(70,50,8,.97)' : 'rgba(46,14,26,.97)');
  grad.addColorStop(1, 'rgba(10,18,40,.97)');
  ctx.fillStyle = grad; ctx.fill();
  ctx.strokeStyle = won ? '#ffd94d' : '#ff7a9d'; ctx.lineWidth = 3; ctx.stroke();
  text(won ? '🏆 VICTORY!' : '💀 DEFEAT', W / 2, 186, 58, won ? '#ffd94d' : '#ff9db0', 'center', 900);
  text(won ? `${b.rival.name} yields to the turning tide.` : `${b.rival.name} wins this time — the tide will turn.`,
    W / 2, 232, 18, '#fff', 'center', 700);
  wrap(`“${won ? b.rival.win : b.rival.taunt}”`, W / 2, 264, 520, 16, 'rgba(255,255,255,.85)', 21, 'center');
  const stats = [
    ['Rounds', b.round], ['Tide flips ⇋', b.flips], ['Cards played', b.cardsPlayed],
    ['Best combo', 'x' + b.bestCombo], ['Damage dealt', b.damageDealt], ['HP remaining', `${Math.max(0, b.player.hp)}/${b.player.maxHp}`],
  ];
  stats.forEach(([k, v], i) => {
    const x = 430 + (i % 3) * 180, y = 330 + Math.floor(i / 3) * 74;
    text(String(v), x, y, 30, '#fff', 'center', 900);
    text(k, x, y + 28, 13, '#cdd9ff', 'center', 700);
  });
  if (G.mode === 'tower' && won) button('towerNext', 430, 486, 200, 52, `♟ Floor ${G.towerFloor + 1} ▸`, { primary: true, size: 17 });
  else if (G.mode === 'campaign' && won && G.rivalIndex < 7) button('nextRival', 430, 486, 200, 52, 'Next rival ▸', { primary: true, size: 17 });
  else button('rematch', 430, 486, 200, 52, '↻ Rematch', { primary: true, size: 17 });
  button('rematch2', 650, 486, 130, 52, '↻ Again', { size: 16 });
  button('quitToMenu', 800, 486, 130, 52, '⌂ Menu', { size: 16 });
  if (G.mode === 'tower') text(`Tower best floor: ${G.bestTower}`, W / 2, 562, 15, '#ffe9a6', 'center', 700);
}

// ---------- flow ----------
function startBattle(mode, rivalIndex, seed) {
  G.mode = mode; G.rivalIndex = rivalIndex; G.paused = false; G.selected = -1; G.hover = -1;
  G.floaters = []; G.resultRecorded = false; G.message = '';
  const rival = RIVALS[rivalIndex];
  const opts = { seed: seed ?? (Date.now() % 2147483647), rival };
  if (mode === 'tower') { opts.playerHp = G.towerHp; opts.enemyHpBonus = (G.towerFloor - 1) * 3; }
  G.battle = newBattle(opts);
  G.lastTide = G.battle.tide;
  G.screen = 'battle';
  banner(mode === 'tower' ? `♟ Floor ${G.towerFloor} — ${rival.name}` : `✕ ${rival.name}`);
  sfx.turn();
}
function banner(str) { G.banner = str; G.bannerT = 1600; }
function floater(textStr, side, color, size = 30) {
  G.floaters.push({ text: textStr, x: side === 'enemy' ? 290 : 290, y: side === 'enemy' ? 150 : 500, color, size, life: 1100 });
}
function handleEvents(events, who) {
  for (const ev of events || []) {
    if (ev.type === 'damage' && ev.amount > 0) { floater(`-${ev.amount}`, ev.side, ev.side === 'enemy' ? '#ffd94d' : '#ff7a7a', ev.amount >= 8 ? 40 : 30); sfx.hit(); if (ev.side === 'player') G.shake = 7; }
    else if (ev.type === 'heal' && ev.amount > 0) { floater(`+${ev.amount} ♥`, ev.side, '#9dff57'); sfx.heal(); }
    else if (ev.type === 'flip') { G.flipAnim = 1; banner(G.battle.tide === 'day' ? '☼ THE TIDE FLIPS TO DAY!' : '☾ THE TIDE FLIPS TO NIGHT!'); sfx.flip(); }
    else if (ev.type === 'status') { floater(ev.text, who === 'player' ? 'player' : 'enemy', '#cdd9ff', 19); }
  }
}
function afterAction() {
  const b = G.battle;
  if (b.tide !== G.lastTide && G.flipAnim === 0) { G.flipAnim = 1; }
  G.lastTide = b.tide;
  if (b.phase === 'over' && !G.resultRecorded) {
    G.resultRecorded = true;
    if (b.winner === 'player') {
      sfx.win(); G.wins++; store.set('wins', G.wins);
      if (G.mode === 'campaign' && G.rivalIndex + 1 >= G.unlocked && G.unlocked < 8) { G.unlocked = G.rivalIndex + 2; store.set('unlocked', G.unlocked); }
      if (G.mode === 'tower') { G.bestTower = Math.max(G.bestTower, G.towerFloor); store.set('bestTower', G.bestTower); }
    } else sfx.lose();
  }
}
function playerPlay(i) {
  const b = G.battle;
  if (!b || b.phase !== 'player' || G.paused) return;
  if (!canPlay(b, b.player, i)) { sfx.deny(); G.message = 'Not enough energy for that card — or hold it for the flip!'; return; }
  const res = playCard(b, 'player', i);
  G.selected = -1; sfx.play();
  if (res) handleEvents(res.events, 'player');
  afterAction();
}
function playerEndTurn() {
  const b = G.battle;
  if (!b || b.phase !== 'player' || G.paused) return;
  G.selected = -1; sfx.turn();
  endPlayerTurn(b); afterAction();
  G.enemyTimer = 650;
}
function enemyTick(dt) {
  const b = G.battle;
  if (!b || b.phase !== 'enemy' || G.paused) return;
  G.enemyTimer -= dt;
  if (G.enemyTimer > 0) return;
  const res = aiStep(b);
  if (res) { sfx.play(); handleEvents(res.events, 'enemy'); G.enemyTimer = 720; afterAction(); }
  else {
    const tideBefore = b.tide;
    endEnemyTurn(b);
    if (b.tide !== tideBefore) { G.flipAnim = 1; banner(b.tide === 'day' ? '☼ DAY TIDE — hands flip!' : '☾ NIGHT TIDE — hands flip!'); sfx.flip(); }
    else banner(`⚓ ${b.tide.toUpperCase()} holds — round ${b.round}`);
    afterAction();
  }
}

function onButton(id, data) {
  sfx.click();
  switch (id) {
    case 'campaign': G.screen = 'campaign'; break;
    case 'daily': { const d = dailySeed(); G.dailyKey = d.key; startBattle('daily', d.seed % 8, d.seed); break; }
    case 'tower': G.towerFloor = 1; G.towerHp = 30; startBattle('tower', 0, hashSeed('tower-' + Date.now())); break;
    case 'codex': G.screen = 'codex'; break;
    case 'help': G.helpFrom = G.screen; G.screen = 'help'; break;
    case 'helpBack': G.screen = G.helpFrom === 'help' ? 'title' : G.helpFrom; break;
    case 'back': G.screen = 'title'; break;
    case 'rival': startBattle('campaign', data); break;
    case 'codexFilter': G.codexFaction = data; G.codexPage = 0; break;
    case 'codexCard': G.codexSel = CARD_BY_ID.get(data); break;
    case 'codexPrev': G.codexPage--; break;
    case 'codexNext': G.codexPage++; break;
    case 'endTurn': playerEndTurn(); break;
    case 'pauseBtn': G.paused = !G.paused; break;
    case 'helpBtn': G.helpFrom = 'battle'; G.screen = 'help'; break;
    case 'muteBtn': setMuted(!isMuted()); store.set('muted', isMuted()); break;
    case 'resume': G.paused = false; break;
    case 'restart': startBattle(G.mode, G.rivalIndex); break;
    case 'quitToMenu': G.paused = false; G.screen = 'title'; G.battle = null; break;
    case 'rematch': case 'rematch2':
      if (G.mode === 'tower') { G.towerFloor = 1; G.towerHp = 30; startBattle('tower', 0); }
      else if (G.mode === 'daily') { const d = dailySeed(); startBattle('daily', d.seed % 8, d.seed); }
      else startBattle('campaign', G.rivalIndex);
      break;
    case 'nextRival': startBattle('campaign', Math.min(7, G.rivalIndex + 1)); break;
    case 'towerNext': {
      const heal = Math.max(2, 10 - G.towerFloor); // healing shrinks as you climb
      G.towerHp = Math.min(30, Math.max(1, G.battle.player.hp) + heal);
      G.towerFloor++;
      startBattle('tower', (G.towerFloor - 1) % 8, hashSeed('tower-floor-' + G.towerFloor + '-' + Date.now()));
      G.message = `You rest and recover ${heal} HP. The tower grows hungrier…`;
      break;
    }
  }
}

// ---------- input ----------
function canvasPos(ev) {
  const r = canvas.getBoundingClientRect();
  return { x: (ev.clientX - r.left) * W / r.width, y: (ev.clientY - r.top) * H / r.height };
}
canvas.addEventListener('mousemove', ev => {
  const p = canvasPos(ev); mouse.x = p.x; mouse.y = p.y;
  G.hover = -1;
  if (G.screen === 'battle' && G.handRects) for (const hr of G.handRects) if (p.x >= hr.x && p.x <= hr.x + hr.w && p.y >= hr.y && p.y <= hr.y + hr.h) G.hover = hr.i;
});
canvas.addEventListener('click', ev => {
  const p = canvasPos(ev);
  for (let i = G.buttons.length - 1; i >= 0; i--) {
    const btn = G.buttons[i];
    if (p.x >= btn.x && p.x <= btn.x + btn.w && p.y >= btn.y && p.y <= btn.y + btn.h) { onButton(btn.id, btn.data); return; }
  }
  if (G.screen === 'battle' && G.battle && G.battle.phase === 'player' && !G.paused && G.handRects) {
    for (let i = G.handRects.length - 1; i >= 0; i--) {
      const hr = G.handRects[i];
      if (p.x >= hr.x && p.x <= hr.x + hr.w && p.y >= hr.y && p.y <= hr.y + hr.h) { playerPlay(hr.i); return; }
    }
  }
});
canvas.addEventListener('wheel', ev => {
  if (G.screen === 'codex') { G.codexPage += ev.deltaY > 0 ? 1 : -1; ev.preventDefault(); }
}, { passive: false });
window.addEventListener('keydown', ev => {
  const k = ev.key.toLowerCase();
  if (k === 'm') { setMuted(!isMuted()); store.set('muted', isMuted()); return; }
  if (G.screen === 'battle') {
    if (k === 'p' || k === 'escape') { if (G.battle.phase !== 'over') G.paused = !G.paused; return; }
    if (G.paused) return;
    if (/^[1-9]$/.test(k)) { const i = Number(k) - 1; if (i < G.battle.player.hand.length) { G.selected = i; sfx.click(); } }
    else if (k === 'enter' && G.selected >= 0) playerPlay(G.selected);
    else if (k === ' ') { ev.preventDefault(); playerEndTurn(); }
    else if (k === 'h') { G.helpFrom = 'battle'; G.screen = 'help'; }
  } else if (k === 'escape') { G.screen = G.screen === 'help' ? (G.helpFrom || 'title') : 'title'; }
  else if (G.screen === 'codex' && k === 'arrowright') G.codexPage++;
  else if (G.screen === 'codex' && k === 'arrowleft') G.codexPage--;
});

// ---------- screenshot presets (frozen, deterministic) ----------
function setupShot(n) {
  if (n === 2) { G.screen = 'codex'; G.codexFaction = 'all'; G.codexPage = 0; G.codexSel = CARD_POOL[123]; return; }
  if (n === 1 || n === 3 || n === 4) {
    const rivalIndex = n === 1 ? 5 : n === 3 ? 6 : 7;
    G.mode = n === 3 ? 'tower' : 'campaign'; G.towerFloor = 6; G.rivalIndex = rivalIndex;
    const b = newBattle({ seed: n === 1 ? 20261218 : 777, rival: RIVALS[rivalIndex] });
    G.battle = b; G.screen = 'battle';
    // hand-pick a readable, mechanism-rich mid-duel state
    const find = (faction, kind, tide) => CARD_POOL.find(c => c.faction === faction && c[tide].kind === kind && c.cost <= 3).id;
    if (n === 1) {
      b.round = 3; b.tide = 'day'; b.flips = 2; b.combo = 3; b.bestCombo = 4; b.cardsPlayed = 11; b.damageDealt = 24;
      b.player.hp = 22; b.player.shield = 6; b.player.strength = 2; b.player.energy = 3; b.player.maxEnergy = 4;
      b.enemy.hp = 18; b.enemy.poison = 3; b.enemy.shield = 4; b.enemy.energy = 2; b.enemy.maxEnergy = 4;
      b.player.hand = [find('sun', 'strike', 'day'), find('tide', 'flip', 'day'), find('star', 'combo', 'day'), find('iron', 'shield', 'day'), find('abyss', 'poison', 'day')];
      b.enemy.hand = [find('star', 'combo', 'day'), find('sun', 'strike', 'day'), find('tide', 'draw', 'day'), find('thorn', 'poison', 'day')];
      b.lastPlay = { who: 'player', cardId: find('sun', 'pierce', 'day'), tide: 'day', at: 0 };
      b.log = ['☼ Round 3 — DAY tide. Next round: ☾ NIGHT.', 'You play Solar Lance (☼ Strike: Deal 9 damage).', '✧ Combo x3! You draws a card.', 'Astra plays Comet Needle (☼ Flurry).', '☠ Astra takes 3 poison damage.', 'Hold a sword tonight — it becomes a cure at night.'];
      G.floaters = [{ text: '-9', x: 290, y: 150, color: '#ffd94d', size: 40, life: 99999 }];
      G.banner = ''; G.bannerT = 0;
    } else if (n === 3) {
      b.round = 6; b.tide = 'night'; b.flips = 5; b.combo = 2; b.bestCombo = 5; b.cardsPlayed = 19; b.damageDealt = 41;
      b.player.hp = 14; b.player.regen = 3; b.player.shield = 9; b.player.energy = 4; b.player.maxEnergy = 5;
      b.enemy.hp = 21; b.enemy.poison = 5; b.enemy.weaken = 2; b.enemy.energy = 3; b.enemy.maxEnergy = 5;
      b.player.hand = [find('sun', 'heal', 'night'), find('iron', 'shield', 'night'), find('tide', 'lock', 'night'), find('abyss', 'drain', 'night'), find('star', 'draw', 'night'), find('thorn', 'regen', 'night')];
      b.enemy.hand = [find('abyss', 'poison', 'night'), find('tide', 'flip', 'night'), find('sun', 'heal', 'night')];
      b.lastPlay = { who: 'enemy', cardId: find('abyss', 'poison', 'night'), tide: 'night', at: 0 };
      b.log = ['☾ Round 6 — NIGHT tide. Next round: ☼ DAY.', 'The Twins play Void Kiss (☾ Venom).', 'You play Golden Heart (☾ Mend: Heal 8 HP).', '⚓ Stillwater could lock the night…', 'Every sword in hand is now a shield.'];
      G.floaters = [{ text: '+8 ♥', x: 290, y: 500, color: '#9dff57', size: 34, life: 99999 }];
      G.banner = ''; G.bannerT = 0;
    } else {
      b.round = 9; b.tide = 'night'; b.flips = 8; b.combo = 5; b.bestCombo = 6; b.cardsPlayed = 27; b.damageDealt = 58;
      b.player.hp = 11; b.enemy.hp = 0; b.phase = 'over'; b.winner = 'player';
      b.player.hand = [find('sun', 'heal', 'night'), find('tide', 'draw', 'night'), find('star', 'combo', 'day')];
      b.enemy.hand = [find('abyss', 'poison', 'night')];
      G.resultRecorded = true;
    }
    G.lastTide = b.tide;
  }
}

// ---------- main loop ----------
let lastTs = 0;
function frame(ts) {
  const dt = Math.min(50, ts - lastTs || 16); lastTs = ts; G.time = ts;
  G.buttons = [];
  if (!SHOT) {
    if (G.flipAnim > 0) G.flipAnim = Math.max(0, G.flipAnim - dt / 550);
    if (G.bannerT > 0) G.bannerT -= dt;
    if (G.shake > 0) G.shake = Math.max(0, G.shake - dt / 40);
    for (const fl of G.floaters) { fl.y -= dt / 28; fl.life -= dt; }
    G.floaters = G.floaters.filter(fl => fl.life > 0);
    if (G.screen === 'title') {
      G.titleTimer += dt;
      if (G.titleTimer > 3000) { G.titleTimer = 0; G.titleTide = G.titleTide === 'day' ? 'night' : 'day'; G.flipAnim = 1; }
    }
    if (G.screen === 'battle') enemyTick(dt);
  }
  if (TEST) drawTest();
  else if (G.screen === 'title') drawTitle(ts);
  else if (G.screen === 'campaign') drawCampaign(ts);
  else if (G.screen === 'codex') drawCodex(ts);
  else if (G.screen === 'help') drawHelp(ts);
  else if (G.screen === 'battle') drawBattle(ts);
  requestAnimationFrame(frame);
}
function drawTest() {
  if (!G.testResults) G.testResults = runSelfTests();
  drawBackground('night', 0);
  const passed = G.testResults.filter(r => r.ok).length;
  text(`TIDEFLIP DUEL SELF-TEST — ${passed}/${G.testResults.length} passed`, 70, 60, 32, passed === G.testResults.length ? '#9dff57' : '#ff7a7a', 'left', 900);
  G.testResults.forEach((r, i) => text(`${r.ok ? '✓' : '✗'} ${r.name}`, 70, 110 + i * 30, 17, r.ok ? '#eaf3ff' : '#ff7a7a'));
}

if (SHOT || TEST) { document.getElementById('hint').style.display = 'none'; document.getElementById('wrap').style.padding = '0'; canvas.style.cssText = 'position:fixed;left:0;top:0;width:1280px;height:720px;border-radius:0;'; document.body.style.margin='0'; }
if (SHOT) setupShot(Number(SHOT));
const SCREEN_PARAM = params.get('screen');
if (SCREEN_PARAM && ['title','campaign','codex','help'].includes(SCREEN_PARAM)) G.screen = SCREEN_PARAM;
requestAnimationFrame(frame);
