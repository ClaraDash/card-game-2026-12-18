// Tideflip Duel — canvas UI. Every card has a DAY face and a NIGHT face; the tide
// flips each round and the whole hand turns over with it.
import { CARD_POOL, CARD_BY_ID, FACTIONS, RARITIES, EFFECTS, faceOf, otherFaceOf, faceText } from './cards.js';
import { RIVALS, newBattle, playCard, endPlayerTurn, endEnemyTurn, aiStep, canPlay,
  isEclipse, effectiveCost, forecast, chargedFace } from './engine.js';
import { dailySeed, hashSeed, makeRng } from './rng.js';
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
  battle: null, mode: 'campaign', rivalIndex: 0, towerFloor: 1, towerHp: 40,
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
const RIVAL_SHORT = { mira: 'Mira', sol: 'Solace', vera: 'Vera', bastion: 'Bastion', nyx: 'Nyx', astra: 'Astra', twins: 'Twins', sovereign: 'Sovereign' };
function rivalShort(b) { return RIVAL_SHORT[b.rival.id] || b.rival.name; }

// Concise face text for card panels (full text lives in the codex/log).
function panelText(face) {
  const v = face.value;
  switch (face.kind) {
    case 'strike': return `Deal ${v} damage`;
    case 'pierce': return `${v} piercing dmg`;
    case 'combo': return `Hit ${v}× for 2`;
    case 'poison': return `Poison ${v}`;
    case 'weaken': return `Weaken foe ${v}`;
    case 'heal': return `Heal ${v} HP`;
    case 'shield': return `Gain ${v} Shield`;
    case 'regen': return `Regen ${v}/round`;
    case 'strength': return `+${v} Strength`;
    case 'draw': return `Draw ${v} card${v > 1 ? 's' : ''}`;
    case 'energy': return `Gain ${v} Energy`;
    case 'flip': return 'Flip tide NOW';
    case 'lock': return 'Lock tide 1 round';
    case 'drain': return `Drain ${v} HP`;
    default: return faceText(face);
  }
}

// Procedural faction art: each of the 6 factions paints its own scene, day and
// night variants, seeded per card so no two cards in a hand look alike.
const ART_SKY = {
  tide:  { day: ['#8fe3f7', '#e6fbff'], night: ['#0a1e4a', '#16406e'] },
  sun:   { day: ['#ff9a3c', '#ffe9a6'], night: ['#2a1440', '#6e2a5b'] },
  abyss: { day: ['#4a3a9e', '#8a6cff'], night: ['#04061c', '#141b45'] },
  thorn: { day: ['#8fd95e', '#eaffd0'], night: ['#06231c', '#14503c'] },
  star:  { day: ['#f2c94c', '#fff7d6'], night: ['#0d1440', '#2b3a8a'] },
  iron:  { day: ['#aebfd2', '#eef4fa'], night: ['#121826', '#2e3a50'] },
};
function drawFactionArt(x, y, w, h, card, tide) {
  const f = factionOf(card), night = tide === 'night';
  const rng = makeRng(hashSeed(card.id + tide));
  const cx = x + w / 2, cy = y + h / 2, u = Math.min(w, h);
  ctx.save();
  rr(x, y, w, h, 7); ctx.clip();
  const sky = ctx.createLinearGradient(0, y, 0, y + h);
  sky.addColorStop(0, ART_SKY[f.id][tide][0]); sky.addColorStop(1, ART_SKY[f.id][tide][1]);
  ctx.fillStyle = sky; ctx.fillRect(x, y, w, h);
  if (night) { ctx.fillStyle = 'rgba(255,255,255,.85)'; for (let i = 0; i < 16; i++) ctx.fillRect(x + rng() * w, y + rng() * h * 0.7, 1.6, 1.6); }
  ctx.lineCap = 'round';
  if (f.id === 'tide') {
    // curling wave spiral over banded sea
    for (let layer = 0; layer < 3; layer++) {
      ctx.beginPath();
      for (let px = 0; px <= w; px += 4) ctx.lineTo(x + px, y + h - 4 - layer * h * 0.13 + Math.sin(px / 11 + layer * 2 + rng() * 0.4) * 2.5);
      ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath();
      ctx.fillStyle = night ? `rgba(13,60,110,${0.45 + layer * 0.2})` : `rgba(14,124,156,${0.4 + layer * 0.2})`; ctx.fill();
    }
    ctx.strokeStyle = night ? '#7fe7ff' : '#ffffff'; ctx.lineWidth = Math.max(2, u * 0.07);
    for (let r = u * 0.42; r > u * 0.08; r -= u * 0.11) {
      ctx.beginPath(); ctx.arc(cx - u * 0.05, cy - h * 0.08, r, Math.PI * 0.9, Math.PI * 2.15); ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 7; i++) { ctx.beginPath(); ctx.arc(cx - u * 0.42 + i * u * 0.13, cy - h * 0.08 - u * 0.4 + Math.sin(i * 1.4) * 3, 2.2 + rng() * 2, 0, 7); ctx.fill(); }
    if (night) { ctx.beginPath(); ctx.arc(x + w * 0.82, y + h * 0.24, u * 0.13, 0, 7); ctx.fillStyle = '#e8ecff'; ctx.fill();
      ctx.beginPath(); ctx.arc(x + w * 0.86, y + h * 0.2, u * 0.11, 0, 7); ctx.fillStyle = ART_SKY.tide.night[0]; ctx.fill(); }
  } else if (f.id === 'sun') {
    // radiating sun disc (ember-eclipsed at night) over dune silhouettes
    const R = u * 0.3;
    ctx.fillStyle = night ? 'rgba(255,122,89,.85)' : 'rgba(255,176,46,.95)';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + rng() * 0.05;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a - 0.13) * R * 1.08, cy + Math.sin(a - 0.13) * R * 1.08);
      ctx.lineTo(cx + Math.cos(a) * R * (i % 2 ? 1.55 : 1.85), cy + Math.sin(a) * R * (i % 2 ? 1.55 : 1.85));
      ctx.lineTo(cx + Math.cos(a + 0.13) * R * 1.08, cy + Math.sin(a + 0.13) * R * 1.08);
      ctx.closePath(); ctx.fill();
    }
    const disc = ctx.createRadialGradient(cx, cy, 2, cx, cy, R);
    disc.addColorStop(0, '#fff7d6'); disc.addColorStop(1, night ? '#ff7a59' : '#ffb02e');
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fillStyle = disc; ctx.fill();
    if (night) { ctx.beginPath(); ctx.arc(cx + R * 0.45, cy - R * 0.3, R * 0.82, 0, 7); ctx.fillStyle = 'rgba(26,12,44,.92)'; ctx.fill(); }
    ctx.fillStyle = night ? 'rgba(20,8,32,.8)' : 'rgba(146,64,8,.55)';
    ctx.beginPath(); ctx.moveTo(x, y + h);
    for (let px = 0; px <= w; px += 6) ctx.lineTo(x + px, y + h * 0.86 + Math.sin(px / 16 + 2) * h * 0.05);
    ctx.lineTo(x + w, y + h); ctx.closePath(); ctx.fill();
  } else if (f.id === 'abyss') {
    // the deep eye, tentacles curling up from below
    ctx.strokeStyle = night ? '#3d2b8f' : '#2a1e6e'; ctx.lineWidth = Math.max(3, u * 0.09);
    for (let i = 0; i < 3; i++) {
      const tx = x + w * (0.18 + i * 0.32), sway = (rng() - 0.5) * w * 0.2;
      ctx.beginPath(); ctx.moveTo(tx, y + h);
      ctx.bezierCurveTo(tx + sway, y + h * 0.72, tx - sway, y + h * 0.55, tx + sway * 0.6, y + h * (0.42 + rng() * 0.12));
      ctx.stroke();
      ctx.beginPath(); ctx.arc(tx + sway * 0.6, y + h * 0.44, u * 0.045, 0, 7); ctx.fillStyle = '#b7a6ff'; ctx.fill();
    }
    const ew = w * 0.62, eh = h * 0.52;
    ctx.beginPath();
    ctx.moveTo(cx - ew / 2, cy - h * 0.1);
    ctx.quadraticCurveTo(cx, cy - h * 0.1 - eh, cx + ew / 2, cy - h * 0.1);
    ctx.quadraticCurveTo(cx, cy - h * 0.1 + eh, cx - ew / 2, cy - h * 0.1);
    ctx.closePath(); ctx.fillStyle = night ? '#0b1030' : '#e8e2ff'; ctx.fill();
    ctx.strokeStyle = '#b7a6ff'; ctx.lineWidth = 2; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy - h * 0.1, eh * 0.34, 0, 7); ctx.fillStyle = night ? '#7a5cff' : '#5b3df0'; ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy - h * 0.1, eh * 0.17, 0, 7); ctx.fillStyle = '#05081f'; ctx.fill();
    ctx.beginPath(); ctx.arc(cx - eh * 0.12, cy - h * 0.1 - eh * 0.14, eh * 0.07, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.fillStyle = 'rgba(183,166,255,.7)';
    for (let i = 0; i < 8; i++) { ctx.beginPath(); ctx.arc(x + rng() * w, y + rng() * h, 1.5 + rng() * 2.5, 0, 7); ctx.fill(); }
  } else if (f.id === 'thorn') {
    // climbing vines, thorn spikes, leaves and a bloom
    for (let i = 0; i < 3; i++) {
      const vx = x + w * (0.24 + i * 0.26), sway = (rng() - 0.5) * w * 0.24;
      ctx.strokeStyle = night ? '#2e8f6b' : '#1e7a3c'; ctx.lineWidth = Math.max(2.5, u * 0.06);
      ctx.beginPath(); ctx.moveTo(vx, y + h);
      ctx.bezierCurveTo(vx + sway, y + h * 0.7, vx - sway, y + h * 0.38, vx + sway * 0.5, y + h * 0.08);
      ctx.stroke();
      ctx.fillStyle = night ? '#a6ff9e' : '#14532a';
      for (let k = 0; k < 4; k++) {
        const ty = y + h * (0.22 + k * 0.2), dir = (k + i) % 2 ? 1 : -1;
        ctx.beginPath();
        ctx.moveTo(vx + Math.sin(k * 2 + i) * 4, ty);
        ctx.lineTo(vx + dir * u * 0.16, ty - u * 0.05);
        ctx.lineTo(vx + Math.sin(k * 2 + i) * 4, ty + u * 0.09);
        ctx.closePath(); ctx.fill();
      }
      ctx.save(); ctx.translate(vx + sway * 0.3, y + h * (0.3 + rng() * 0.3)); ctx.rotate(rng() * 2 - 1);
      ctx.beginPath(); ctx.ellipse(u * 0.1, 0, u * 0.13, u * 0.055, 0, 0, 7);
      ctx.fillStyle = night ? 'rgba(87,200,75,.85)' : 'rgba(46,143,60,.9)'; ctx.fill(); ctx.restore();
    }
    const bx = cx + (rng() - 0.5) * w * 0.3, by = y + h * 0.3, pr = u * 0.13;
    ctx.fillStyle = night ? '#ff7ab0' : '#e84393';
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      ctx.beginPath(); ctx.ellipse(bx + Math.cos(a) * pr, by + Math.sin(a) * pr, pr * 0.85, pr * 0.5, a, 0, 7); ctx.fill();
    }
    ctx.beginPath(); ctx.arc(bx, by, pr * 0.55, 0, 7); ctx.fillStyle = '#ffd94d'; ctx.fill();
  } else if (f.id === 'star') {
    // constellation chart, ringed planet, comet
    const pts = [];
    for (let i = 0; i < 6; i++) pts.push([x + w * (0.12 + rng() * 0.55), y + h * (0.14 + rng() * 0.62)]);
    ctx.strokeStyle = night ? 'rgba(160,190,255,.75)' : 'rgba(122,77,0,.55)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); pts.forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)); ctx.stroke();
    for (const [px, py] of pts) {
      ctx.fillStyle = night ? '#ffffff' : '#7a4d00';
      ctx.beginPath();
      ctx.moveTo(px, py - u * 0.07); ctx.lineTo(px + u * 0.02, py - u * 0.02); ctx.lineTo(px + u * 0.07, py);
      ctx.lineTo(px + u * 0.02, py + u * 0.02); ctx.lineTo(px, py + u * 0.07); ctx.lineTo(px - u * 0.02, py + u * 0.02);
      ctx.lineTo(px - u * 0.07, py); ctx.lineTo(px - u * 0.02, py - u * 0.02);
      ctx.closePath(); ctx.fill();
    }
    const px2 = x + w * 0.78, py2 = y + h * 0.36, pr = u * 0.17;
    ctx.beginPath(); ctx.arc(px2, py2, pr, 0, 7);
    ctx.fillStyle = night ? '#5c7cff' : '#f2a93c'; ctx.fill();
    ctx.save(); ctx.translate(px2, py2); ctx.rotate(-0.35);
    ctx.beginPath(); ctx.ellipse(0, 0, pr * 1.7, pr * 0.45, 0, 0, 7);
    ctx.strokeStyle = night ? '#ffe9a6' : '#8a5a12'; ctx.lineWidth = Math.max(2, u * 0.035); ctx.stroke(); ctx.restore();
    ctx.strokeStyle = night ? 'rgba(255,233,166,.9)' : 'rgba(255,255,255,.9)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x + w * 0.08, y + h * 0.16); ctx.lineTo(x + w * 0.3, y + h * 0.3); ctx.stroke();
    ctx.beginPath(); ctx.arc(x + w * 0.32, y + h * 0.31, 3, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
  } else { // iron
    // toothed gear over an anvil, forge sparks
    const gx = cx, gy = y + h * 0.4, gr = u * 0.3;
    ctx.save(); ctx.translate(gx, gy); ctx.rotate(rng() * 0.6);
    ctx.fillStyle = night ? '#8fa3ba' : '#54677f';
    for (let i = 0; i < 8; i++) {
      ctx.save(); ctx.rotate((i / 8) * Math.PI * 2);
      ctx.fillRect(-gr * 0.16, -gr * 1.28, gr * 0.32, gr * 0.42); ctx.restore();
    }
    ctx.beginPath(); ctx.arc(0, 0, gr, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, gr * 0.45, 0, 7);
    ctx.fillStyle = night ? '#1a2233' : '#d7e3f2'; ctx.fill();
    ctx.strokeStyle = night ? '#54677f' : '#39465a'; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
    ctx.fillStyle = night ? '#0d1220' : '#39465a';
    const aw = w * 0.56, ay = y + h * 0.8;
    ctx.beginPath();
    ctx.moveTo(cx - aw / 2, ay); ctx.lineTo(cx + aw / 2, ay); ctx.lineTo(cx + aw * 0.28, ay + h * 0.09);
    ctx.lineTo(cx + aw * 0.14, ay + h * 0.09); ctx.lineTo(cx + aw * 0.2, y + h);
    ctx.lineTo(cx - aw * 0.2, y + h); ctx.lineTo(cx - aw * 0.14, ay + h * 0.09);
    ctx.lineTo(cx - aw * 0.28, ay + h * 0.09); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffb02e';
    for (let i = 0; i < 9; i++) ctx.fillRect(cx + (rng() - 0.5) * w * 0.7, y + h * (0.55 + rng() * 0.35), 2.2, 2.2);
    if (night) { const gl = ctx.createRadialGradient(cx, y + h, 4, cx, y + h, w * 0.7);
      gl.addColorStop(0, 'rgba(255,122,26,.5)'); gl.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gl; ctx.fillRect(x, y, w, h); }
  }
  ctx.restore();
  rr(x, y, w, h, 7); ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 1; ctx.stroke();
}

// One card, BOTH faces readable: current face panel on top, the other face in a
// contrasting panel below a flip divider — "this sword becomes a cure at night"
// at a glance. In an eclipse both panels light gold: both faces are live.
function drawCard(x, y, w, h, card, tide, opts = {}) {
  const f = factionOf(card), face = faceOf(card, tide), other = otherFaceOf(card, tide);
  const charge = opts.charge || 0, eclipse = !!opts.eclipse;
  const shownFace = chargedFace(face, charge);
  const flipScale = opts.flipScale !== undefined ? Math.max(0.08, Math.abs(opts.flipScale)) : 1;
  const pad = Math.max(4, w * 0.045);
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2); ctx.scale(flipScale, 1); ctx.translate(-w / 2, -h / 2);
  if (opts.dim) ctx.globalAlpha = 0.62;
  ctx.shadowColor = eclipse ? 'rgba(255,190,60,.85)' : card.rarity >= 2 ? RARITIES[card.rarity].gem : 'rgba(0,0,0,.5)';
  ctx.shadowBlur = opts.glow || eclipse ? 20 : card.rarity >= 2 ? 12 : 7; ctx.shadowOffsetY = 3;
  const [c1, c2] = tide === 'day' ? f.day : f.night;
  const grad = ctx.createLinearGradient(0, 0, 0, h); grad.addColorStop(0, c2); grad.addColorStop(1, c1);
  rr(0, 0, w, h, 11); ctx.fillStyle = grad; ctx.fill();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.strokeStyle = opts.selected ? '#ffd94d' : eclipse ? '#ffcf5c' : RARITIES[card.rarity].gem;
  ctx.lineWidth = opts.selected ? 3.5 : [1.5, 2.5, 3, 3.5][card.rarity]; ctx.stroke();
  if (card.rarity === 3) { // legendary corner gems
    ctx.fillStyle = '#ffd94d';
    for (const [gx, gy] of [[7, 7], [w - 7, 7], [7, h - 7], [w - 7, h - 7]]) {
      ctx.save(); ctx.translate(gx, gy); ctx.rotate(Math.PI / 4); ctx.fillRect(-3, -3, 6, 6); ctx.restore();
    }
  }
  // name + cost orb (eclipse: orb shows the +1 cost in ember)
  const nameH = Math.max(15, h * 0.12);
  let nameSize = Math.min(16, Math.max(8.5, w * 0.108));
  const shortName = card.name.replace(/,.*$/, '');
  ctx.font = `800 ${nameSize}px "Segoe UI", system-ui, sans-serif`;
  while (ctx.measureText(shortName).width > w - pad * 2 - w * 0.24 && nameSize > 7.5) { nameSize -= 0.5; ctx.font = `800 ${nameSize}px "Segoe UI", system-ui, sans-serif`; }
  text(shortName, pad + 1, nameH / 2 + 1, nameSize, card.rarity === 3 ? '#ffe9a6' : '#ffffff', 'left', 800);
  const orbR = Math.min(15, Math.max(9, w * 0.115));
  ctx.beginPath(); ctx.arc(w - pad - orbR + 2, nameH / 2 + 1, orbR, 0, 7);
  ctx.fillStyle = eclipse ? '#c2570b' : '#123a8f'; ctx.fill();
  ctx.strokeStyle = eclipse ? '#ffd94d' : '#7fe7ff'; ctx.lineWidth = 2; ctx.stroke();
  text(String(card.cost + (eclipse ? 1 : 0)), w - pad - orbR + 2, nameH / 2 + 2, orbR * 1.15, '#fff', 'center', 900);
  // faction art window
  const artY = nameH + 2, artH = h * 0.255;
  drawFactionArt(pad, artY, w - pad * 2, artH, card, tide);
  // faction + rarity pill over art bottom-left (yields to the rider pill on narrow cards)
  if (w >= 84 && (!card.rider || w >= 150)) {
    const label = `${f.glyph} ${f.zh} · ${RARITIES[card.rarity].name}`;
    ctx.font = '800 9.5px "Segoe UI", system-ui, sans-serif';
    const lw = ctx.measureText(label).width + 12;
    rr(pad + 3, artY + artH - 17, lw, 14, 7); ctx.fillStyle = 'rgba(4,12,28,.72)'; ctx.fill();
    ctx.beginPath(); ctx.arc(pad + 10, artY + artH - 10, 3.4, 0, 7); ctx.fillStyle = RARITIES[card.rarity].gem; ctx.fill();
    text(label, pad + 17, artY + artH - 9.5, 9.5, '#ffffff', 'left', 800);
  }
  // flip-charge badge over art top-left
  if (charge > 0) {
    rr(pad + 3, artY + 3, 36, 17, 8); ctx.fillStyle = '#ffb02e'; ctx.fill();
    ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 1.2; ctx.stroke();
    text(`↯+${charge}`, pad + 21, artY + 12, 12, '#3a2200', 'center', 900);
  }
  if (eclipse && w >= 84) {
    rr(w - pad - 40, artY + 3, 37, 17, 8); ctx.fillStyle = 'rgba(58,34,0,.85)'; ctx.fill();
    ctx.strokeStyle = '#ffd94d'; ctx.lineWidth = 1.2; ctx.stroke();
    text('◐ +1', w - pad - 21.5, artY + 12, 11, '#ffd94d', 'center', 900);
  }
  // face panels
  const curY = artY + artH + 4, curH = h * 0.235;
  const othY = curY + curH + Math.max(9, h * 0.055), othH = h - pad - othY;
  const panel = (py, ph, faceObj, faceTide, live) => {
    rr(pad, py, w - pad * 2, ph, 8);
    ctx.fillStyle = faceTide === 'day' ? 'rgba(255,176,46,.92)' : 'rgba(13,20,64,.88)';
    ctx.fill();
    ctx.strokeStyle = eclipse ? '#ffd94d' : live ? 'rgba(255,255,255,.75)' : 'rgba(255,255,255,.3)';
    ctx.lineWidth = eclipse ? 2.4 : live ? 1.6 : 1; ctx.stroke();
    const ink = faceTide === 'day' ? '#3a2200' : '#eaf3ff';
    const iconR = Math.min(15, Math.max(8, w * 0.115));
    ctx.beginPath(); ctx.arc(pad + 5 + iconR, py + ph / 2, iconR, 0, 7);
    ctx.fillStyle = faceTide === 'day' ? 'rgba(58,34,0,.16)' : 'rgba(127,231,255,.2)'; ctx.fill();
    text(EFFECTS[faceObj.kind].icon, pad + 5 + iconR, py + ph / 2 + 1, iconR * 1.25, ink, 'center', 900);
    const tx = pad + 10 + iconR * 2, tw = w - pad - tx - 3;
    const tag = `${faceTide === 'day' ? '☼ DAY' : '☾ NIGHT'}${eclipse ? ' · LIVE ◐' : live ? ' · NOW' : ' · NEXT'}`;
    if (ph >= 30) text(tag, tx, py + 9, Math.min(9.5, Math.max(7, w * 0.072)), faceTide === 'day' ? 'rgba(58,34,0,.75)' : 'rgba(160,190,255,.9)', 'left', 900);
    let effSize = Math.min(14.5, Math.max(8, w * 0.1));
    const eff = panelText(faceObj);
    ctx.font = `800 ${effSize}px "Segoe UI", system-ui, sans-serif`;
    if (ctx.measureText(eff).width <= tw) {
      text(eff, tx, py + ph / 2 + (ph >= 30 ? 8 : 1), effSize, ink, 'left', 800);
    } else {
      effSize = Math.max(7.5, effSize - 1.5);
      wrap(eff, tx, py + (ph >= 30 ? 20 : ph / 2 - 6), tw, effSize, ink, effSize * 1.15);
    }
  };
  panel(curY, curH, shownFace, tide, true);
  // flip divider: ⇋ (or ◐ in eclipse) + rider note
  const divY = curY + curH + (othY - curY - curH) / 2;
  ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(pad + 4, divY); ctx.lineTo(w / 2 - 13, divY);
  ctx.moveTo(w / 2 + 13, divY); ctx.lineTo(w - pad - 4, divY); ctx.stroke();
  ctx.beginPath(); ctx.arc(w / 2, divY, 10, 0, 7);
  ctx.fillStyle = eclipse ? '#ffb02e' : 'rgba(4,16,36,.9)'; ctx.fill();
  ctx.strokeStyle = '#ffd94d'; ctx.lineWidth = 1.4; ctx.stroke();
  text(eclipse ? '◐' : '⇋', w / 2, divY + 1, 12, eclipse ? '#3a2200' : '#ffd94d', 'center', 900);
  if (card.rider && w >= 96) {
    const riderLabel = `+ ${panelText(card.rider)}`;
    ctx.font = '800 9.5px "Segoe UI", system-ui, sans-serif';
    const rw = ctx.measureText(riderLabel).width + 12;
    rr(w - pad - 3 - rw, artY + artH - 17, rw, 14, 7); ctx.fillStyle = 'rgba(58,34,0,.85)'; ctx.fill();
    ctx.strokeStyle = '#ffd94d'; ctx.lineWidth = 1; ctx.stroke();
    text(riderLabel, w - pad - 3 - rw / 2, artY + artH - 9.5, 9.5, '#ffe9a6', 'center', 800);
  }
  panel(othY, othH, other, tide === 'day' ? 'night' : 'day', false);
  ctx.restore();
}

function drawBackground(tide, t) {
  // tide: 'day' | 'night' | 'eclipse' (split sky, black sun with a gold corona)
  const eclipse = tide === 'eclipse';
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  if (tide === 'day') { grad.addColorStop(0, '#0b4a73'); grad.addColorStop(0.55, '#0e7c9c'); grad.addColorStop(1, '#083a5c'); }
  else { grad.addColorStop(0, '#070d2e'); grad.addColorStop(0.55, '#14245e'); grad.addColorStop(1, '#0a1238'); }
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  if (eclipse) {
    const split = ctx.createLinearGradient(0, 0, W, 0);
    split.addColorStop(0, 'rgba(255,176,46,.34)'); split.addColorStop(0.5, 'rgba(255,176,46,0)');
    split.addColorStop(1, 'rgba(40,60,180,.30)');
    ctx.fillStyle = split; ctx.fillRect(0, 0, W, H);
  }
  const sx = 1120, sy = 92;
  const glow = ctx.createRadialGradient(sx, sy, 8, sx, sy, 170);
  glow.addColorStop(0, tide === 'day' ? 'rgba(255,190,70,.55)' : eclipse ? 'rgba(255,190,70,.5)' : 'rgba(190,205,255,.35)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow; ctx.fillRect(sx - 180, sy - 180, 360, 360);
  if (eclipse) {
    ctx.strokeStyle = 'rgba(255,207,92,.9)'; ctx.lineWidth = 3;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + t / 4000;
      ctx.beginPath();
      ctx.moveTo(sx + Math.cos(a) * 46, sy + Math.sin(a) * 46);
      ctx.lineTo(sx + Math.cos(a) * (i % 2 ? 62 : 78), sy + Math.sin(a) * (i % 2 ? 62 : 78));
      ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(sx, sy, 42, 0, 7); ctx.fillStyle = '#0a0d24'; ctx.fill();
    ctx.strokeStyle = '#ffd94d'; ctx.lineWidth = 4; ctx.stroke();
    ctx.fillStyle = '#fff';
    for (let i = 0; i < 60; i++) { const px = (i * 173) % W, py = (i * 97) % 380; ctx.globalAlpha = 0.3 + 0.6 * Math.abs(Math.sin(t / 900 + i)); ctx.fillRect(px, py, 2, 2); }
    ctx.globalAlpha = 1;
  } else {
    ctx.beginPath(); ctx.arc(sx, sy, 40, 0, 7); ctx.fillStyle = tide === 'day' ? '#ffb02e' : '#e8ecff'; ctx.fill();
    if (tide === 'night') { ctx.beginPath(); ctx.arc(sx + 20, sy - 12, 34, 0, 7); ctx.fillStyle = '#0d1848'; ctx.fill();
      ctx.fillStyle = '#fff'; for (let i = 0; i < 70; i++) { const px = (i * 173) % W, py = (i * 97) % 380; ctx.globalAlpha = 0.35 + 0.6 * Math.abs(Math.sin(t / 900 + i)); ctx.fillRect(px, py, 2, 2); } ctx.globalAlpha = 1; }
  }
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
  text('480 FACES, ONE TIDE — every card flips day/night each round.', W / 2, 176, 22, '#ffe9a6', 'center', 900);
  text('240 cards × 2 faces · ◐ eclipse rounds fire BOTH faces · ↯ held cards charge up · 8 AI rivals', W / 2, 204, 16, 'rgba(255,255,255,.9)', 'center', 700);
  // three demo cards flipping with the title tide
  const demo = [CARD_POOL.find(c => c.faction === 'sun' && c.rarity === 3),
    CARD_POOL.find(c => c.faction === 'abyss' && c.rarity === 2),
    CARD_POOL.find(c => c.faction === 'star' && c.rarity === 3)];
  const flipScale = G.flipAnim > 0 ? Math.cos((1 - G.flipAnim) * Math.PI) : 1;
  demo.forEach((c, i) => drawCard(300 + i * 185, 224, 160, 232, c, G.titleTide,
    { flipScale, glow: true, charge: [2, 0, 1][i], eclipse: i === 1 }));
  text(G.titleTide === 'day' ? '☼ DAY faces up — watch them flip… (middle card: ◐ eclipse, both faces live!)' : '☾ NIGHT faces — same cards, other side! Held cards keep their ↯ charge.', W / 2, 478, 16.5, '#fff', 'center', 800);
  const bx = W / 2 - 170;
  button('campaign', bx, 508, 340, 48, `✕  Campaign — ${Math.min(G.unlocked, 8)}/8 rivals unlocked`, { primary: true, size: 18 });
  button('daily', bx, 564, 164, 42, '☼ Daily Duel', { size: 16 });
  button('tower', bx + 176, 564, 164, 42, `♟ Endless Tower${G.bestTower ? ' · best ' + G.bestTower : ''}`, { size: 15 });
  button('codex', bx, 614, 164, 42, '▦ Codex 240×2=480', { size: 14.5 });
  button('help', bx + 176, 614, 164, 42, '? How to Play', { size: 16 });
  text(`Wins: ${G.wins}   ·   Keys: 1-9 select · Enter play · Space end turn · P pause · M ${isMuted() ? 'unmute' : 'mute'}`, W / 2, 688, 14, 'rgba(255,255,255,.75)', 'center', 600);
}

function drawCampaign(t) {
  drawBackground('night', t);
  text('✕ CAMPAIGN — Eight Rivals of the Two Skies', W / 2, 52, 34, '#fff', 'center', 900);
  text('Beat a rival to unlock the next. ◐ Eclipse every 4th round · ↯ charge held cards · read the forecast.', W / 2, 86, 16, '#cdd9ff', 'center', 700);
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
  text('Your deck: Tidecallers + Sunforged + Stardust — 24 cards, 48 faces, from the 480-face pool', W / 2 + 80, 641, 15, 'rgba(255,255,255,.85)', 'center', 600);
}

function codexList() {
  if (G.codexFaction !== 'all') return CARD_POOL.filter(c => c.faction === G.codexFaction);
  const byFaction = FACTIONS.map(f => CARD_POOL.filter(c => c.faction === f.id));
  const out = [];
  for (let i = 0; i < 40; i++) for (const list of byFaction) out.push(list[i]);
  return out;
}
function drawCodex(t) {
  drawBackground('night', t);
  text('▦ CARD CODEX — 240 Cards, 480 Faces', 56, 42, 32, '#fff', 'left', 900);
  text('Every card: ☼ DAY face ⇄ ☾ NIGHT face. The tide decides which one you hold — ◐ eclipse rounds fire both.', 56, 72, 15.5, '#cdd9ff');
  const filters = [['all', 'All 240'], ...FACTIONS.map(f => [f.id, `${f.glyph} ${f.zh} ${f.name} 40`])];
  let fx = 56;
  for (const [id, label] of filters) {
    ctx.font = '800 14px "Segoe UI", system-ui, sans-serif';
    const w = ctx.measureText(label).width + 26;
    button('codexFilter', fx, 90, w, 34, label, { size: 14, primary: G.codexFaction === id, data: id });
    fx += w + 8;
  }
  const list = codexList(), perPage = 24, pages = Math.ceil(list.length / perPage);
  G.codexPage = Math.max(0, Math.min(pages - 1, G.codexPage));
  const pageCards = list.slice(G.codexPage * perPage, G.codexPage * perPage + perPage);
  pageCards.forEach((card, i) => {
    const x = 56 + (i % 6) * 138, y = 136 + Math.floor(i / 6) * 126, cw = 128, ch = 118;
    G.buttons.push({ id: 'codexCard', x, y, w: cw, h: ch, data: card.id });
    const f = factionOf(card);
    rr(x, y, cw, ch, 10);
    const grad = ctx.createLinearGradient(x, y, x, y + ch);
    grad.addColorStop(0, f.day[1]); grad.addColorStop(1, f.night[0]);
    ctx.fillStyle = grad; ctx.fill();
    ctx.strokeStyle = G.codexSel.id === card.id ? '#ffd94d' : RARITIES[card.rarity].gem;
    ctx.lineWidth = G.codexSel.id === card.id ? 3 : [1.2, 2, 2.6, 3.2][card.rarity]; ctx.stroke();
    let nm = card.name.replace(/,.*$/, ''), ns = 11.5;
    ctx.font = `800 ${ns}px "Segoe UI", system-ui, sans-serif`;
    while (ctx.measureText(nm).width > cw - 34 && ns > 8) { ns -= 0.5; ctx.font = `800 ${ns}px "Segoe UI", system-ui, sans-serif`; }
    text(nm, x + 8, y + 13, ns, card.rarity === 3 ? '#ffe9a6' : '#fff', 'left', 800);
    ctx.beginPath(); ctx.arc(x + cw - 14, y + 13, 10, 0, 7); ctx.fillStyle = '#123a8f'; ctx.fill(); ctx.strokeStyle = '#7fe7ff'; ctx.stroke();
    text(String(card.cost), x + cw - 14, y + 14, 12, '#fff', 'center', 900);
    drawFactionArt(x + 6, y + 24, cw - 12, 36, card, 'day');
    rr(x + 6, y + 63, cw - 12, 17, 5); ctx.fillStyle = 'rgba(255,176,46,.92)'; ctx.fill();
    text(`☼ ${EFFECTS[card.day.kind].icon} ${panelText(card.day)}`, x + 11, y + 72, 11, '#3a2200', 'left', 800);
    rr(x + 6, y + 83, cw - 12, 17, 5); ctx.fillStyle = 'rgba(13,20,64,.9)'; ctx.fill();
    text(`☾ ${EFFECTS[card.night.kind].icon} ${panelText(card.night)}`, x + 11, y + 92, 11, '#eaf3ff', 'left', 800);
    ctx.beginPath(); ctx.arc(x + 12, y + 109, 4, 0, 7); ctx.fillStyle = RARITIES[card.rarity].gem; ctx.fill();
    text(`${f.glyph} ${f.zh} · ${RARITIES[card.rarity].name}`, x + 21, y + 109.5, 10.5, 'rgba(255,255,255,.9)', 'left', 700);
  });
  // detail: both faces side by side, full size
  const sel = G.codexSel;
  text('BOTH FACES — 1 CARD, 2 WEAPONS', 1046, 136, 14.5, '#ffe9a6', 'center', 900);
  drawCard(906, 150, 132, 192, sel, 'day', { glow: true, charge: 2 });
  drawCard(1054, 150, 132, 192, sel, 'night', { glow: true, eclipse: true });
  text('⇋', 1046, 246, 24, '#ffd94d', 'center', 900);
  text('☼ by day (↯ charged)', 972, 356, 12.5, '#ffe9a6', 'center', 800);
  text('☾ by night (◐ eclipse)', 1120, 356, 12.5, '#cdd9ff', 'center', 800);
  wrap(`“${sel.flavor}”`, 1046, 386, 270, 14, 'rgba(255,255,255,.88)', 19, 'center');
  const counts = RARITIES.map((r, i) => `${r.name} ${CARD_POOL.filter(c => c.rarity === i).length}`).join(' · ');
  wrap(`Pool: ${counts}. Epic & legendary cards carry a rider bonus. Border colour = rarity.`, 1046, 438, 272, 13, '#cdd9ff', 18, 'center');
  wrap('◐ Eclipse (every 4th round): both faces trigger, +1 cost. ↯ Flip charge: held cards +1 per flip, max +2.', 1046, 508, 272, 13, '#ffe9a6', 18, 'center');
  button('codexPrev', 56, 664, 120, 38, '← Prev', { disabled: G.codexPage === 0 });
  text(`Page ${G.codexPage + 1} / ${pages} — ${list.length} cards · ${list.length * 2} faces`, 340, 684, 15, '#fff', 'center', 700);
  button('codexNext', 506, 664, 120, 38, 'Next →', { disabled: G.codexPage >= pages - 1 });
  button('back', 1060, 664, 160, 38, '← Back', {});
}

function drawHelp(t) {
  drawBackground(G.battle ? (isEclipse(G.battle) ? 'eclipse' : G.battle.tide) : 'day', t);
  rr(220, 36, 840, 648, 20); ctx.fillStyle = 'rgba(8,18,40,.95)'; ctx.fill();
  ctx.strokeStyle = '#7fe7ff'; ctx.lineWidth = 2; ctx.stroke();
  text('⇋ HOW TIDEFLIP DUEL WORKS — 480 FACES, ONE TIDE', W / 2, 76, 29, '#fff', 'center', 900);
  const lines = [
    ['☼☾ The tide flips every round.', 'Round 1 is DAY, round 2 is NIGHT. When it flips, EVERY card in both hands turns over — the lower panel of each card shows what it becomes. Your sword by day is your shield by night.'],
    ['◐ Eclipse rounds: BOTH faces live.', 'Every 4th round (4, 8, 12…) is an eclipse: a played card triggers its DAY and NIGHT face at full strength, for +1 energy. Save your best double-faced cards for the eclipse!'],
    ['↯ Flip charge: patience is power.', 'A card held through a tide flip gains +1 charge (max +2, shown as an amber ↯ badge). When played, its damage / heal / shield / poison number grows by the charge.'],
    ['▦ Read the forecast.', 'The banner forecasts the next 3 rounds (☼ day · ☾ night · ◐ eclipse). Hold a sword tonight, swing it charged tomorrow — or keep it for the eclipse.'],
    ['⚡ Energy & combos.', 'Energy grows 3→6, draw 2 a turn, hand limit 9. Click a card (or 1-9 then Enter) to play its current face; Space ends your turn. 3rd card in a turn draws 1; 5th surges for 4.'],
    ['⛨☠❀▲▼ Statuses & tide tricks.', 'Shield absorbs damage, Poison ticks, Regen heals, Strength boosts strikes, Weaken cuts them. Turntide flips the tide mid-round; Stillwater locks it (no flip, no charge).'],
    ['🏆 Win.', 'Drop the rival to 0 HP. Campaign unlocks 8 rivals; Daily Duel is seeded by the UTC date; the Endless Tower heals less after every floor.'],
  ];
  let y = 118;
  for (const [head, body] of lines) { text(head, 272, y, 17.5, '#ffe9a6', 'left', 900); y = wrap(body, 272, y + 24, 736, 14.5, '#eaf3ff', 19) + 30; }
  button('helpBack', W / 2 - 110, 616, 220, 46, '← Back to the duel', { primary: true });
}

// ---------- battle ----------
// Segmented centred text (forecast chips with per-segment colours).
function segText(parts, cx, y, size) {
  ctx.font = `800 ${size}px "Segoe UI", system-ui, sans-serif`;
  const widths = parts.map(([str]) => ctx.measureText(str).width);
  let x = cx - widths.reduce((a, b) => a + b, 0) / 2;
  parts.forEach(([str, color], i) => { text(str, x, y, size, color, 'left', 800); x += widths[i]; });
}
function forecastParts(b, dark) {
  const parts = [[dark ? 'Forecast ▸ ' : 'Forecast ▸ ', dark ? 'rgba(58,34,0,.8)' : 'rgba(205,217,255,.85)']];
  forecast(b, 3).forEach((f, i) => {
    if (i) parts.push(['  ·  ', dark ? 'rgba(58,34,0,.6)' : 'rgba(205,217,255,.6)']);
    if (f.eclipse) parts.push([`R${f.round} ◐ ECLIPSE`, dark ? '#8a3c00' : '#ffd94d']);
    else parts.push([`R${f.round} ${f.tide === 'day' ? '☼ DAY' : '☾ NIGHT'}`,
      dark ? 'rgba(58,34,0,.9)' : f.tide === 'day' ? '#ffe9a6' : '#a9c2ff']);
  });
  if (b.tideLocked > 0) parts.push(['  ⚓ locked', dark ? '#8a3c00' : '#7fe7ff']);
  return parts;
}

function drawBattle(t) {
  const b = G.battle; if (!b) return;
  const tide = b.tide, eclipse = isEclipse(b);
  ctx.save();
  if (G.shake > 0) ctx.translate((Math.random() - 0.5) * G.shake, (Math.random() - 0.5) * G.shake);
  drawBackground(eclipse ? 'eclipse' : tide, t);
  const flipScale = G.flipAnim > 0 ? Math.cos((1 - G.flipAnim) * Math.PI) : 1;
  const e = b.enemy, p = b.player;

  // top banner: tide/eclipse state + 3-round forecast — the mechanic, always on screen
  rr(296, 8, 688, 54, 14);
  ctx.fillStyle = eclipse ? 'rgba(58,34,0,.94)' : tide === 'day' ? 'rgba(255,176,46,.94)' : 'rgba(16,24,72,.95)'; ctx.fill();
  ctx.strokeStyle = eclipse ? '#ffd94d' : tide === 'day' ? '#fff3c4' : '#7a9cff'; ctx.lineWidth = eclipse ? 2.6 : 2; ctx.stroke();
  if (eclipse) text(`◐ ECLIPSE ROUND ${b.round} — BOTH FACES LIVE! (full strength, +1 cost)`, W / 2, 26, 19.5, '#ffd94d', 'center', 900);
  else text(`${tide === 'day' ? '☼ DAY TIDE' : '☾ NIGHT TIDE'} · Round ${b.round} · every card shows its ${tide.toUpperCase()} face`, W / 2, 26, 18.5, tide === 'day' ? '#3a2200' : '#eaf3ff', 'center', 900);
  segText(forecastParts(b, tide === 'day' && !eclipse), W / 2, 48, 13.5);
  text(G.mode === 'campaign' ? `✕ Campaign ${G.rivalIndex + 1}/8` : G.mode === 'daily' ? `☼ Daily Duel ${G.dailyKey}` : `♟ Endless Tower · Floor ${G.towerFloor}`,
    24, 25, 16, '#fff', 'left', 800);
  text('240 cards · 480 faces', 24, 48, 13, 'rgba(255,255,255,.8)', 'left', 700);
  button('pauseBtn', 1028, 12, 62, 40, G.paused ? '▶' : '❚❚', { size: 15 });
  button('helpBtn', 1098, 12, 46, 40, '?', { size: 18 });
  button('muteBtn', 1152, 12, 62, 40, isMuted() ? '🔇' : '🔊', { size: 16 });

  // enemy panel + hand (faces public — plan around their flips and charges)
  ctx.beginPath(); ctx.arc(64, 112, 32, 0, 7); ctx.fillStyle = b.rival.color; ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.stroke();
  text(b.rival.glyph, 64, 114, 34, '#10203c', 'center', 900);
  text(`${b.rival.name}  ${b.rival.zh}`, 110, 86, 19, '#fff', 'left', 900);
  hpBar(110, 100, 280, e.hp, e.maxHp, '#ff7a59');
  statusChips(e, 110, 126);
  energyOrbs(e, 416, 108);
  text(`Deck ${e.deck.length} · Discard ${e.discard.length}`, 416, 140, 13.5, 'rgba(255,255,255,.85)', 'left', 700);
  const ecw = 100, ech = 145, esp = 106;
  const eStartX = 1256 - ((e.hand.length - 1) * esp + ecw);
  e.hand.forEach((id, i) => {
    drawCard(eStartX + i * esp, 70, ecw, ech, CARD_BY_ID.get(id), tide,
      { flipScale, charge: e.charge[i] || 0, eclipse });
  });
  text('rival hand — faces & ↯ charge public, plan around them!', 1256, 226, 12, 'rgba(255,255,255,.78)', 'right', 700);

  // left column: taunt, eclipse/charge legend, turn indicator
  wrap(`“${b.rival.taunt}”`, 24, 180, 252, 15, 'rgba(255,255,255,.92)', 20);
  rr(24, 232, 252, 152, 14); ctx.fillStyle = 'rgba(4,16,36,.62)'; ctx.fill();
  ctx.strokeStyle = eclipse ? '#ffd94d' : 'rgba(160,200,255,.4)'; ctx.lineWidth = eclipse ? 2 : 1.4; ctx.stroke();
  text('◐ ECLIPSE · ↯ FLIP CHARGE', 38, 252, 13.5, '#ffd94d', 'left', 900);
  wrap('Every 4th round BOTH faces trigger (+1 cost).', 38, 276, 224, 13, '#eaf3ff', 17);
  wrap('Held cards gain ↯+1 charge per flip (max +2) — their numbers grow.', 38, 316, 224, 13, '#eaf3ff', 17);
  wrap('Forecast up top: hold for the flip, strike on the eclipse.', 38, 356, 224, 13, '#cdd9ff', 17);
  text(b.phase === 'player' ? (eclipse ? '▶ YOUR TURN — eclipse!' : '▶ YOUR TURN') : b.phase === 'enemy' ? `⏳ ${rivalShort(b)} is thinking…` : '',
    24, 414, 18, b.phase === 'player' ? '#9dff57' : '#ffd94d', 'left', 900);
  if (G.message) wrap(G.message, 24, 444, 252, 14.5, '#ffe9a6', 19);

  // centre table: both sides' played cards + last-play spotlight — never empty
  rr(292, 232, 696, 264, 18); ctx.fillStyle = 'rgba(4,16,36,.58)'; ctx.fill();
  ctx.strokeStyle = eclipse ? 'rgba(255,207,92,.75)' : 'rgba(160,200,255,.35)'; ctx.lineWidth = eclipse ? 2 : 1.5; ctx.stroke();
  const playedRow = (who, rowY, label) => {
    const mine = b.playedLog.filter(pl => pl.who === who).slice(-5);
    ctx.save(); ctx.translate(308, rowY + 55); ctx.rotate(-Math.PI / 2);
    text(label, 0, 0, 11.5, 'rgba(255,255,255,.75)', 'center', 900); ctx.restore();
    if (!mine.length) {
      for (let i = 0; i < 5; i++) { rr(324 + i * 84, rowY, 76, 110, 9); ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.setLineDash([5, 5]); ctx.stroke(); ctx.setLineDash([]); }
      text('no cards played yet', 530, rowY + 55, 13, 'rgba(255,255,255,.55)', 'center', 700);
    }
    mine.forEach((pl, i) => {
      drawCard(324 + i * 84, rowY, 76, 110, CARD_BY_ID.get(pl.cardId), pl.tide,
        { charge: pl.charge, eclipse: pl.eclipse, glow: i === mine.length - 1 });
    });
  };
  playedRow('enemy', 244, `${rivalShort(b).toUpperCase()} PLAYED`);
  playedRow('player', 366, 'YOU PLAYED');
  // centre emblem + combo between the rows
  text(eclipse ? '◐' : '⇋', 796, 348, 34, eclipse ? '#ffd94d' : 'rgba(255,255,255,.65)', 'center', 900);
  if (b.combo >= 2) {
    const comboLabel = `✧ COMBO x${b.combo}${b.combo === 2 ? ' — next draws!' : b.combo === 4 ? ' — next surges!' : ''}`;
    ctx.font = '900 16.5px "Segoe UI", system-ui, sans-serif';
    const cw2 = ctx.measureText(comboLabel).width + 28;
    rr(530 - cw2 / 2, 348, cw2, 26, 13); ctx.fillStyle = 'rgba(58,34,0,.92)'; ctx.fill();
    ctx.strokeStyle = '#ffd94d'; ctx.lineWidth = 1.4; ctx.stroke();
    text(comboLabel, 530, 362, 16.5, '#ffd94d', 'center', 900);
  }
  // spotlight: last play big, or the eclipse countdown before any play
  if (b.lastPlay) {
    const lc = CARD_BY_ID.get(b.lastPlay.cardId);
    text('LAST PLAY', 906, 262, 12, '#7fe7ff', 'center', 900);
    drawCard(856, 274, 100, 145, lc, b.lastPlay.tide,
      { glow: true, charge: b.lastPlay.charge, eclipse: b.lastPlay.eclipse });
    text(`${b.lastPlay.who === 'player' ? 'You' : rivalShort(b)}: ${lc.name.replace(/,.*$/, '')}${b.lastPlay.eclipse ? ' ◐' : ''}`,
      906, 434, 13, '#ffe9a6', 'center', 800);
    const fcE = forecast(b, 4).find(f => f.eclipse);
    text(eclipse ? '◐ both faces fired!' : fcE ? `◐ eclipse in round ${fcE.round}` : '', 906, 458, 13, '#ffd94d', 'center', 800);
  } else {
    rr(856, 274, 100, 145, 12); ctx.fillStyle = 'rgba(58,34,0,.55)'; ctx.fill();
    ctx.strokeStyle = '#ffd94d'; ctx.lineWidth = 1.6; ctx.stroke();
    text('◐', 906, 322, 52, '#ffd94d', 'center', 900);
    wrap('ECLIPSE round 4: both faces fire!', 906, 372, 88, 13, '#ffe9a6', 17, 'center');
    text('Play a card — it flips next round', 530, 360, 15, 'rgba(255,255,255,.85)', 'center', 700);
  }
  // log panel right
  rr(1000, 232, 256, 264, 14); ctx.fillStyle = 'rgba(4,16,36,.7)'; ctx.fill();
  ctx.strokeStyle = 'rgba(160,200,255,.3)'; ctx.stroke();
  text('DUEL LOG', 1016, 252, 13, '#7fe7ff', 'left', 900);
  let logY = 274; const logLines = b.log.slice(-6);
  logLines.forEach((line, i) => { logY = wrap(line, 1016, logY, 228, 12, i === logLines.length - 1 ? '#ffffff' : 'rgba(255,255,255,.72)', 15) + 17; });

  // player panel
  ctx.beginPath(); ctx.arc(56, 552, 30, 0, 7); ctx.fillStyle = '#35c4e8'; ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.stroke();
  text('≋', 56, 554, 32, '#083a5c', 'center', 900);
  text('You — Tidecaller', 98, 522, 18, '#fff', 'left', 900);
  hpBar(98, 536, 180, p.hp, p.maxHp, '#57c84b');
  statusChips(p, 98, 562);
  energyOrbs(p, 110, 602);
  text(`Deck ${p.deck.length} · Discard ${p.discard.length} · Hand ${p.hand.length}/9`, 24, 640, 14, 'rgba(255,255,255,.88)', 'left', 700);
  text(`⇋ flips ${b.flips} · ◐ eclipse ${b.eclipsePlays} · ↯ spent ${b.chargeSpent}`, 24, 666, 13.5, 'rgba(255,255,255,.8)');
  text(`best combo x${b.bestCombo}`, 24, 690, 13.5, 'rgba(255,255,255,.7)');

  // player hand
  const n = p.hand.length, cw = 124, ch = 180;
  const spacing = n <= 5 ? cw + 10 : Math.min(130, 800 / n);
  const startX = 700 - ((n - 1) * spacing + cw) / 2;
  G.handRects = [];
  p.hand.forEach((id, i) => {
    const card = CARD_BY_ID.get(id);
    const lift = (i === G.hover || i === G.selected) && b.phase === 'player' ? 24 : 0;
    const x = startX + i * spacing, y = 512 - lift;
    G.handRects.push({ x, y, w: cw, h: ch, i });
    drawCard(x, y, cw, ch, card, tide, { flipScale, charge: p.charge[i] || 0, eclipse,
      selected: i === G.selected, dim: b.phase !== 'player' || effectiveCost(b, card) > p.energy, glow: i === G.hover });
    ctx.beginPath(); ctx.arc(x + 13, y + ch - 13, 10, 0, 7); ctx.fillStyle = 'rgba(4,16,36,.85)'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1; ctx.stroke();
    text(String(i + 1), x + 13, y + ch - 12, 11.5, '#fff', 'center', 900);
  });

  if (b.phase === 'player' && !G.paused) button('endTurn', 1104, 540, 152, 64, eclipse ? 'END TURN ▸' : 'END TURN ▸ ⇋', { primary: true, size: 17 });
  else if (b.phase === 'enemy') { rr(1104, 540, 152, 64, 10); ctx.fillStyle = 'rgba(20,30,54,.9)'; ctx.fill(); text('Rival turn…', 1180, 572, 17, '#cdd9ff', 'center', 800); }
  if (b.phase === 'player' && eclipse) text('◐ both faces fire!', 1180, 626, 14, '#ffd94d', 'center', 900);

  // floaters
  for (const fl of G.floaters) text(fl.text, fl.x, fl.y, fl.size, fl.color, 'center', 900);
  if (G.bannerT > 0) {
    ctx.save(); ctx.globalAlpha = Math.min(1, G.bannerT / 400);
    ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 12;
    text(G.banner, W / 2, 222, 42, '#ffffff', 'center', 900); ctx.restore();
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
    ['Rounds', b.round], ['Tide flips ⇋', b.flips], ['◐ Eclipse plays', b.eclipsePlays], ['↯ Charge spent', b.chargeSpent],
    ['Cards played', b.cardsPlayed], ['Best combo', 'x' + b.bestCombo], ['Damage dealt', b.damageDealt], ['HP remaining', `${Math.max(0, b.player.hp)}/${b.player.maxHp}`],
  ];
  stats.forEach(([k, v], i) => {
    const x = 432 + (i % 4) * 142, y = 326 + Math.floor(i / 4) * 76;
    text(String(v), x, y, 29, i === 2 || i === 3 ? '#ffd94d' : '#fff', 'center', 900);
    text(k, x, y + 27, 12.5, '#cdd9ff', 'center', 700);
  });
  if (b.eclipsePlays > 0) text(`◐ ${b.eclipsePlays} eclipse plays fired both faces — 480 faces, one tide.`, W / 2, 458, 14.5, '#ffe9a6', 'center', 800);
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
    else if (ev.type === 'eclipse') { banner('◐ ECLIPSE — BOTH FACES!'); sfx.flip(); }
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
  if (!canPlay(b, b.player, i)) { sfx.deny(); G.message = isEclipse(b) ? '◐ Eclipse cards cost +1 energy — not enough!' : 'Not enough energy — or hold it: ↯ charge grows each flip!'; return; }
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
    if (b.tide !== tideBefore) G.flipAnim = 1;
    if (isEclipse(b)) { banner('◐ ECLIPSE ROUND — BOTH FACES LIVE!'); sfx.flip(); }
    else if (b.tide !== tideBefore) {
      banner(forecast(b, 1)[0].eclipse ? `${b.tide === 'day' ? '☼ DAY' : '☾ NIGHT'} — eclipse next round!`
        : b.tide === 'day' ? '☼ DAY TIDE — hands flip, ↯ charge up!' : '☾ NIGHT TIDE — hands flip, ↯ charge up!');
      sfx.flip();
    }
    else banner(`⚓ ${b.tide.toUpperCase()} holds — round ${b.round}`);
    afterAction();
  }
}

function onButton(id, data) {
  sfx.click();
  switch (id) {
    case 'campaign': G.screen = 'campaign'; break;
    case 'daily': { const d = dailySeed(); G.dailyKey = d.key; startBattle('daily', d.seed % 8, d.seed); break; }
    case 'tower': G.towerFloor = 1; G.towerHp = 40; startBattle('tower', 0, hashSeed('tower-' + Date.now())); break;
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
      if (G.mode === 'tower') { G.towerFloor = 1; G.towerHp = 40; startBattle('tower', 0); }
      else if (G.mode === 'daily') { const d = dailySeed(); startBattle('daily', d.seed % 8, d.seed); }
      else startBattle('campaign', G.rivalIndex);
      break;
    case 'nextRival': startBattle('campaign', Math.min(7, G.rivalIndex + 1)); break;
    case 'towerNext': {
      const heal = Math.max(3, 13 - G.towerFloor); // healing shrinks as you climb
      G.towerHp = Math.min(40, Math.max(1, G.battle.player.hp) + heal);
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
  if (n === 2) {
    G.screen = 'codex'; G.codexFaction = 'all'; G.codexPage = 0;
    G.codexSel = CARD_POOL.find(c => c.faction === 'star' && c.rarity === 3);
    return;
  }
  if (n === 1 || n === 3 || n === 4) {
    const rivalIndex = n === 1 ? 5 : n === 3 ? 6 : 7;
    G.mode = n === 3 ? 'tower' : 'campaign'; G.towerFloor = 6; G.rivalIndex = rivalIndex;
    const b = newBattle({ seed: n === 1 ? 20261218 : 777, rival: RIVALS[rivalIndex] });
    G.battle = b; G.screen = 'battle';
    // Pick distinct cards by faction/face/rarity — no repeated names or factions
    // within a hand, rarity mixed, costs playable in the frozen state.
    const used = new Set();
    const short = c => c.name.replace(/,.*$/, '');
    const pick = (faction, kind, tide, rarity = -1, maxCost = 5) => {
      const pool = CARD_POOL.filter(c => c.faction === faction && c[tide].kind === kind
        && !used.has(short(c)) && c.cost <= maxCost && (rarity < 0 || c.rarity === rarity));
      const c = pool[0] || CARD_POOL.find(c2 => c2.faction === faction && !used.has(short(c2)));
      used.add(short(c)); return c;
    };
    const played = (who, card, tide, charge, eclipse) =>
      ({ who, cardId: card.id, tide, charge, eclipse });
    if (n === 1) {
      // ECLIPSE round 4 (night tide): both faces live, charges spent, table full.
      b.round = 4; b.tide = 'night'; b.flips = 3; b.combo = 3; b.bestCombo = 4;
      b.cardsPlayed = 12; b.damageDealt = 31; b.eclipsePlays = 2; b.chargeSpent = 5;
      b.player.hp = 27; b.player.shield = 6; b.player.strength = 2; b.player.energy = 4; b.player.maxEnergy = 5;
      b.enemy.hp = 24; b.enemy.poison = 3; b.enemy.shield = 4; b.enemy.energy = 1; b.enemy.maxEnergy = 4;
      const pHand = [
        pick('sun', 'heal', 'night', 1, 3), pick('tide', 'draw', 'night', 0, 3),
        pick('star', 'energy', 'night', 1, 3), pick('iron', 'shield', 'night', 0, 3),
        pick('abyss', 'poison', 'night', 1, 3), pick('thorn', 'regen', 'night', 0, 3),
      ];
      const eHand = [
        pick('star', 'draw', 'night', 3), pick('sun', 'heal', 'night', 2),
        pick('tide', 'lock', 'night', 1), pick('thorn', 'regen', 'night', 2),
        pick('abyss', 'drain', 'night', 1), pick('iron', 'shield', 'night', 2),
      ];
      b.player.hand = pHand.map(c => c.id); b.player.charge = [2, 1, 0, 2, 1, 0];
      b.enemy.hand = eHand.map(c => c.id); b.enemy.charge = [1, 2, 0, 1, 0, 2];
      const pPlayed = [pick('sun', 'strike', 'day', 0), pick('star', 'combo', 'day', 1),
        pick('tide', 'flip', 'day', 0), pick('iron', 'shield', 'night', 1)];
      const ePlayed = [pick('abyss', 'poison', 'day', 0), pick('thorn', 'regen', 'night', 0),
        pick('star', 'draw', 'night', 1), pick('sun', 'heal', 'night', 0), pick('iron', 'pierce', 'day', 1)];
      const last = pick('sun', 'heal', 'night', 2, 5);
      b.playedLog = [
        played('enemy', ePlayed[0], 'day', 0, false), played('player', pPlayed[0], 'day', 1, false),
        played('enemy', ePlayed[1], 'night', 0, false), played('player', pPlayed[1], 'day', 2, false),
        played('enemy', ePlayed[2], 'night', 1, false), played('player', pPlayed[2], 'day', 0, false),
        played('enemy', ePlayed[3], 'night', 0, false), played('player', pPlayed[3], 'night', 1, true),
        played('enemy', ePlayed[4], 'day', 1, false),
        played('player', last, 'night', 2, true),
      ];
      b.lastPlay = b.playedLog[b.playedLog.length - 1];
      b.player.deck = b.player.deck.slice(0, 13);
      b.player.discard = b.playedLog.filter(pl => pl.who === 'player').map(pl => pl.cardId);
      b.enemy.deck = b.enemy.deck.slice(0, 13);
      b.enemy.discard = b.playedLog.filter(pl => pl.who === 'enemy').map(pl => pl.cardId);
      b.log = ['◐ Round 4 — ECLIPSE! Both faces of every played card trigger (+1 cost).',
        `◐ ECLIPSE! You play ${short(last)} — BOTH faces: ☾ ${panelText(chargedFace(last.night, 2))} ↯+2 + ☼ ${panelText(last.day)}.`,
        '✧ Combo x3! You draws a card.',
        'Astra holds a ↯+2 charged card for her eclipse play…',
        '☠ Astra takes 3 poison damage.',
        'Forecast: R5 ☼ · R6 ☾ · R7 ☼ — next eclipse R8.'];
      G.floaters = [{ text: '-12', x: 252, y: 168, color: '#ffd94d', size: 40, life: 99999 },
        { text: '+9 ♥', x: 196, y: 490, color: '#9dff57', size: 30, life: 99999 }];
      G.banner = ''; G.bannerT = 0;
    } else if (n === 3) {
      // Night tide, tower floor 6, eclipse visible in the forecast (round 8).
      b.round = 6; b.tide = 'night'; b.flips = 5; b.combo = 2; b.bestCombo = 5;
      b.cardsPlayed = 19; b.damageDealt = 47; b.eclipsePlays = 3; b.chargeSpent = 7;
      b.player.hp = 19; b.player.regen = 3; b.player.shield = 9; b.player.energy = 4; b.player.maxEnergy = 5;
      b.enemy.maxHp = 51; b.enemy.hp = 33; b.enemy.poison = 5; b.enemy.weaken = 2; b.enemy.energy = 2; b.enemy.maxEnergy = 5;
      const pHand = [
        pick('sun', 'heal', 'night', 2, 4), pick('iron', 'shield', 'night', 1, 4),
        pick('tide', 'lock', 'night', 1, 4), pick('abyss', 'drain', 'night', 1, 4),
        pick('star', 'draw', 'night', 0, 4), pick('thorn', 'heal', 'night', 2, 4),
      ];
      const eHand = [
        pick('abyss', 'poison', 'night', 3), pick('tide', 'flip', 'night', 1),
        pick('sun', 'heal', 'night', 1), pick('star', 'energy', 'night', 2),
        pick('thorn', 'heal', 'night', 1),
      ];
      b.player.hand = pHand.map(c => c.id); b.player.charge = [2, 0, 1, 2, 0, 1];
      b.enemy.hand = eHand.map(c => c.id); b.enemy.charge = [2, 0, 1, 0, 2];
      const pPlayed = [pick('star', 'combo', 'day', 1), pick('sun', 'strike', 'day', 2),
        pick('tide', 'draw', 'night', 0), pick('iron', 'pierce', 'day', 1), pick('thorn', 'poison', 'day', 0)];
      const ePlayed = [pick('abyss', 'weaken', 'night', 1), pick('tide', 'draw', 'day', 0),
        pick('thorn', 'poison', 'day', 1), pick('sun', 'regen', 'night', 0)];
      const last = pick('abyss', 'poison', 'night', 2, 4);
      b.playedLog = [
        played('player', pPlayed[0], 'day', 0, false), played('enemy', ePlayed[0], 'night', 1, false),
        played('player', pPlayed[1], 'day', 2, true), played('enemy', ePlayed[1], 'day', 0, false),
        played('player', pPlayed[2], 'night', 0, false), played('enemy', ePlayed[2], 'day', 1, false),
        played('player', pPlayed[3], 'day', 1, false), played('enemy', ePlayed[3], 'night', 0, true),
        played('player', pPlayed[4], 'day', 0, false),
        played('enemy', last, 'night', 2, false),
      ];
      b.lastPlay = b.playedLog[b.playedLog.length - 1];
      b.player.deck = b.player.deck.slice(0, 13);
      b.player.discard = b.playedLog.filter(pl => pl.who === 'player').map(pl => pl.cardId);
      b.enemy.deck = b.enemy.deck.slice(0, 14);
      b.enemy.discard = b.playedLog.filter(pl => pl.who === 'enemy').map(pl => pl.cardId);
      b.log = ['☾ Round 6 — NIGHT tide. Forecast: R7 ☼ · R8 ◐ECLIPSE · R9 ☼.',
        `The Twins play ${short(last)} (☾ Venom ↯+2 charge).`,
        'You play a charged Mend — heal grows by ↯+2.',
        '⚓ Stillwater could lock the night before the eclipse…',
        'Every sword in hand is now a shield. Hold for R8!'];
      G.floaters = [{ text: '+10 ♥', x: 196, y: 490, color: '#9dff57', size: 34, life: 99999 }];
      G.banner = ''; G.bannerT = 0;
    } else {
      // Victory over the Sovereign, eclipse/charge stats on the panel.
      b.round = 9; b.tide = 'night'; b.flips = 8; b.combo = 5; b.bestCombo = 6;
      b.cardsPlayed = 27; b.damageDealt = 74; b.eclipsePlays = 4; b.chargeSpent = 11;
      b.player.hp = 13; b.player.shield = 5; b.enemy.hp = 0; b.phase = 'over'; b.winner = 'player';
      const pHand = [pick('sun', 'heal', 'night', 2), pick('tide', 'draw', 'night', 1), pick('star', 'combo', 'day', 3)];
      const eHand = [pick('abyss', 'poison', 'night', 2), pick('iron', 'shield', 'night', 1)];
      b.player.hand = pHand.map(c => c.id); b.player.charge = [2, 1, 0];
      b.enemy.hand = eHand.map(c => c.id); b.enemy.charge = [1, 0];
      const pPlayed = [pick('sun', 'strike', 'day', 2), pick('star', 'energy', 'night', 1),
        pick('tide', 'flip', 'day', 0), pick('thorn', 'regen', 'night', 1)];
      const ePlayed = [pick('abyss', 'drain', 'night', 2), pick('sun', 'heal', 'night', 1),
        pick('star', 'draw', 'night', 0)];
      const last = pick('sun', 'heal', 'night', 3);
      b.playedLog = [
        played('enemy', ePlayed[0], 'night', 1, false), played('player', pPlayed[0], 'day', 2, true),
        played('enemy', ePlayed[1], 'night', 0, false), played('player', pPlayed[1], 'night', 1, false),
        played('enemy', ePlayed[2], 'night', 2, true), played('player', pPlayed[2], 'day', 0, false),
        played('player', pPlayed[3], 'night', 1, false), played('player', last, 'night', 2, true),
      ];
      b.lastPlay = b.playedLog[b.playedLog.length - 1];
      b.log = ['◐ ECLIPSE! You play the final card — BOTH faces fire.', '🏆 Victory!'];
      G.floaters = []; G.banner = ''; G.bannerT = 0;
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
  text(`TIDEFLIP DUEL SELF-TEST (480 faces) — ${passed}/${G.testResults.length} passed`, 70, 54, 30, passed === G.testResults.length ? '#9dff57' : '#ff7a7a', 'left', 900);
  G.testResults.forEach((r, i) => text(`${r.ok ? '✓' : '✗'} ${r.name}`, 70, 96 + i * 18.5, 14.5, r.ok ? '#eaf3ff' : '#ff7a7a'));
}

if (SHOT || TEST) { document.getElementById('hint').style.display = 'none'; document.getElementById('wrap').style.padding = '0'; canvas.style.cssText = 'position:fixed;left:0;top:0;width:1280px;height:720px;border-radius:0;'; document.body.style.margin='0'; }
if (SHOT) setupShot(Number(SHOT));
const SCREEN_PARAM = params.get('screen');
if (SCREEN_PARAM && ['title','campaign','codex','help'].includes(SCREEN_PARAM)) G.screen = SCREEN_PARAM;
requestAnimationFrame(frame);
