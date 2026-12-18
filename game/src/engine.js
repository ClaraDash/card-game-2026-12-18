// Tideflip Duel battle engine — pure logic, no DOM, so node tests can simulate
// thousands of AI-vs-AI duels. 240 cards x 2 faces = 480 faces. The tide flips at
// the start of every round (unless locked): round 1 is DAY, round 2 is NIGHT, and
// every card in both hands shows its other face. Turntide cards flip it mid-round;
// Stillwater locks it. Two systems reward reading the flip:
//  - FLIP CHARGE: a card held through a tide flip gains +1 charge (max +2); when
//    played, its current face's number grows by the charge. Patience is power.
//  - ECLIPSE: every 4th round both faces are live — a played card triggers its DAY
//    and NIGHT face at full strength, for +1 energy. The forecast shows it coming.
import { CARD_BY_ID, EFFECTS, buildDeck, faceOf, otherFaceOf } from './cards.js';
import { makeRng, shuffle } from './rng.js';

// HP is scaled up (~40) so eclipse rounds and flip charge have room to matter:
// with both systems live, AI-vs-AI duels average ~7 rounds and see 1-2 eclipses.
export const RIVALS = [
  { id: 'mira', name: 'Mira the Ferryman', zh: '摆渡人米拉', glyph: '⛵', color: '#35c4e8', hp: 34,
    factions: ['tide'], style: 'balanced', aggro: 0.5, taunt: 'Mind the tide, traveler.', win: 'The river takes us both, then.' },
  { id: 'sol', name: 'Brother Solace', zh: '索拉斯修士', glyph: '☼', color: '#ffb02e', hp: 37,
    factions: ['sun'], style: 'aggro', aggro: 0.85, taunt: 'Noon is coming for you.', win: 'Even the sun sets...' },
  { id: 'vera', name: 'Vera Thornmother', zh: '荆棘之母薇拉', glyph: '❦', color: '#57c84b', hp: 40,
    factions: ['thorn'], style: 'poison', aggro: 0.45, taunt: 'My garden is patient.', win: 'Pruned... for now.' },
  { id: 'bastion', name: 'Captain Bastion', zh: '堡垒队长', glyph: '⚒', color: '#aeb9c6', hp: 40,
    factions: ['iron'], style: 'turtle', aggro: 0.3, taunt: 'Break yourself on my wall.', win: 'The wall... remembers this.' },
  { id: 'nyx', name: 'Nyx of the Deep', zh: '深渊尼克斯', glyph: '◉', color: '#7a5cff', hp: 38,
    factions: ['abyss'], style: 'poison', aggro: 0.6, taunt: 'The dark has two faces too.', win: 'Deeper... next time...' },
  { id: 'astra', name: 'Astra Starreader', zh: '观星者阿斯特拉', glyph: '✦', color: '#f2c94c', hp: 43,
    factions: ['star'], style: 'combo', aggro: 0.7, taunt: 'I read your next three turns.', win: 'The chart was... smudged.' },
  { id: 'twins', name: 'The Twice-Turned Twins', zh: '双面双子', glyph: '⇋', color: '#ff7ab0', hp: 48,
    factions: ['tide', 'abyss'], style: 'flip', aggro: 0.65, taunt: 'We are both of us. Always.', win: 'One of us... remains.' },
  { id: 'sovereign', name: 'The Tide Sovereign', zh: '潮汐君主', glyph: '♛', color: '#7fe7ff', hp: 56,
    factions: ['tide', 'sun', 'star'], style: 'combo', aggro: 0.8, taunt: 'I command both skies.', win: 'The tide... chooses you.' },
];

function makeSide(name, hp, deckIds, rng) {
  // charge[i] is the flip charge of hand[i]: +1 per tide flip survived, max +2.
  return { name, hp, maxHp: hp, shield: 0, poison: 0, regen: 0, strength: 0, weaken: 0,
    energy: 3, maxEnergy: 3, hand: [], charge: [], deck: shuffle(rng, deckIds), discard: [], playedThisTurn: 0 };
}

export function newBattle({ seed = 1, rival = RIVALS[0], playerHp = 40, playerFactions = ['tide', 'sun', 'star'],
  enemyHpBonus = 0, startTide = 'day' } = {}) {
  const rng = makeRng(seed);
  const state = {
    rng, seed, rival, round: 1, tide: startTide, tideLocked: 0, phase: 'player', // player|enemy|over
    winner: null, combo: 0, bestCombo: 0, cardsPlayed: 0, damageDealt: 0, flips: 0,
    eclipsePlays: 0, enemyEclipsePlays: 0, chargeSpent: 0,
    log: [], lastPlay: null, playedLog: [], // {who, cardId, tide, charge, eclipse} for the table
    player: makeSide('You', playerHp, buildDeck(rng, playerFactions), rng),
    enemy: makeSide(rival.name, rival.hp + enemyHpBonus, buildDeck(rng, rival.factions), rng),
  };
  drawCards(state, state.player, 5); drawCards(state, state.enemy, 5);
  log(state, `☼ Round 1 — DAY tide. Every card shows its DAY face.`);
  log(state, `◐ Eclipse falls on round 4: both faces live, +1 cost. Held cards gain ↯ flip charge.`);
  return state;
}

export function log(state, text) { state.log.push(text); if (state.log.length > 40) state.log.shift(); }

export function drawCards(state, side, n) {
  for (let i = 0; i < n; i++) {
    if (side.deck.length === 0) {
      if (side.discard.length === 0) return;
      side.deck = shuffle(state.rng, side.discard); side.discard = [];
      log(state, `${side.name} reshuffles the discard pile.`);
    }
    if (side.hand.length < 9) { side.hand.push(side.deck.pop()); side.charge.push(0); }
  }
}

function dealDamage(state, target, amount, pierce = false) {
  let dmg = Math.max(0, amount);
  if (!pierce && target.shield > 0) { const absorbed = Math.min(target.shield, dmg); target.shield -= absorbed; dmg -= absorbed; }
  target.hp -= dmg;
  return dmg;
}

export function applyFace(state, actor, foe, face, card) {
  const events = [];
  const str = actor.strength - actor.weaken;
  switch (face.kind) {
    case 'strike': { const d = dealDamage(state, foe, face.value + Math.max(0, str)); events.push({ type: 'damage', side: foe === state.enemy ? 'enemy' : 'player', amount: d }); break; }
    case 'pierce': { const d = dealDamage(state, foe, face.value + Math.max(0, str), true); events.push({ type: 'damage', side: foe === state.enemy ? 'enemy' : 'player', amount: d, pierce: true }); break; }
    case 'combo': for (let i = 0; i < face.value; i++) { const d = dealDamage(state, foe, 2 + (i === 0 ? Math.max(0, str) : 0)); events.push({ type: 'damage', side: foe === state.enemy ? 'enemy' : 'player', amount: d }); } break;
    case 'drain': { const d = dealDamage(state, foe, face.value); actor.hp = Math.min(actor.maxHp, actor.hp + d); events.push({ type: 'damage', side: foe === state.enemy ? 'enemy' : 'player', amount: d }, { type: 'heal', side: actor === state.player ? 'player' : 'enemy', amount: d }); break; }
    case 'poison': foe.poison += face.value; events.push({ type: 'status', text: `☠ Poison ${foe.poison}` }); break;
    case 'weaken': foe.weaken += face.value; events.push({ type: 'status', text: `▼ Weakened` }); break;
    case 'heal': { const h = Math.min(actor.maxHp - actor.hp, face.value); actor.hp += h; events.push({ type: 'heal', side: actor === state.player ? 'player' : 'enemy', amount: h }); break; }
    case 'shield': actor.shield += face.value; events.push({ type: 'status', text: `⛨ +${face.value} Shield` }); break;
    case 'regen': actor.regen += face.value; events.push({ type: 'status', text: `❀ Regen ${actor.regen}` }); break;
    case 'strength': actor.strength += face.value; events.push({ type: 'status', text: `▲ +${face.value} Strength` }); break;
    case 'draw': drawCards(state, actor, face.value); events.push({ type: 'status', text: `▦ Draw ${face.value}` }); break;
    case 'energy': actor.energy += face.value; events.push({ type: 'status', text: `⚡ +${face.value} Energy` }); break;
    case 'flip': flipTide(state, 'card'); events.push({ type: 'flip' }); break;
    case 'lock': state.tideLocked = Math.max(state.tideLocked, 1); events.push({ type: 'status', text: '⚓ Tide locked' }); break;
  }
  if (card && card.rider) events.push(...applyFace(state, actor, foe, card.rider, null));
  return events;
}

// Flip charge boosts direct numbers only (damage / heal / shield / poison /
// drain) — never draw, energy or combo hits, so patience can't snowball a hand.
export const CHARGE_KINDS = new Set(['strike', 'pierce', 'drain', 'heal', 'shield', 'poison']);
export function chargedFace(face, charge) {
  return { kind: face.kind, value: face.value + (CHARGE_KINDS.has(face.kind) ? charge : 0) };
}

// Eclipse: every 4th round (4, 8, 12…) both faces of a played card trigger at
// full strength, for +1 energy. Same rule for player and AI.
export function isEclipseRound(round) { return round % 4 === 0; }
export function isEclipse(state) { return isEclipseRound(state.round); }
export function effectiveCost(state, card) { return card.cost + (isEclipse(state) ? 1 : 0); }

// Tide forecast: the next n rounds' tide + eclipse, honouring a pending lock.
// This is what the banner shows so both sides can hold cards for the flip/eclipse.
export function forecast(state, n = 3) {
  const out = [];
  let tide = state.tide, locked = state.tideLocked;
  for (let i = 1; i <= n; i++) {
    if (locked > 0) locked--;
    else tide = tide === 'day' ? 'night' : 'day';
    const round = state.round + i;
    out.push({ round, tide, eclipse: isEclipseRound(round) });
  }
  return out;
}

export function flipTide(state, why) {
  state.tide = state.tide === 'day' ? 'night' : 'day';
  state.flips++;
  // Flip charge: every card still in hand survived the flip — it grows stronger.
  for (const side of [state.player, state.enemy])
    side.charge = side.charge.map(c => Math.min(2, c + 1));
  log(state, `${state.tide === 'day' ? '☼' : '☾'} The tide flips to ${state.tide.toUpperCase()}${why === 'card' ? ' mid-round!' : ''} — every hand turns over, held cards gain ↯ charge.`);
}

export function canPlay(state, side, handIndex) {
  if (state.phase === 'over') return false;
  const card = CARD_BY_ID.get(side.hand[handIndex]);
  return !!card && effectiveCost(state, card) <= side.energy;
}

export function playCard(state, who, handIndex) {
  const actor = who === 'player' ? state.player : state.enemy;
  const foe = who === 'player' ? state.enemy : state.player;
  const card = CARD_BY_ID.get(actor.hand[handIndex]);
  if (!card || effectiveCost(state, card) > actor.energy || state.phase === 'over') return null;
  const tideAtPlay = state.tide;
  const eclipse = isEclipse(state);
  const charge = actor.charge[handIndex] || 0;
  const face = faceOf(card, tideAtPlay);
  const other = otherFaceOf(card, tideAtPlay);
  // Flip charge grows the current face's number; tide faces (flip/lock) have no
  // number to grow. In an eclipse the other face then triggers too, full strength.
  const boosted = chargedFace(face, charge);
  actor.energy -= effectiveCost(state, card);
  actor.hand.splice(handIndex, 1);
  actor.charge.splice(handIndex, 1);
  actor.discard.push(card.id);
  actor.playedThisTurn++;
  if (who === 'player') {
    state.combo = actor.playedThisTurn; state.bestCombo = Math.max(state.bestCombo, state.combo);
    state.cardsPlayed++; state.chargeSpent += charge;
    if (eclipse) state.eclipsePlays++;
  } else if (eclipse) state.enemyEclipsePlays++;
  const hpBefore = foe.hp;
  const events = applyFace(state, actor, foe, boosted, card);
  if (eclipse) {
    events.push({ type: 'eclipse', text: '◐ ECLIPSE — both faces!' });
    events.push(...applyFace(state, actor, foe, other, null));
  }
  if (who === 'player') state.damageDealt += Math.max(0, hpBefore - foe.hp);
  // Combo payoff: the 3rd card in a turn draws, the 5th strikes for 4.
  if (actor.playedThisTurn === 3) { drawCards(state, actor, 1); log(state, `✧ Combo x3! ${actor.name} draws a card.`); events.push({ type: 'status', text: '✧ Combo x3: draw' }); }
  if (actor.playedThisTurn === 5) { const d = dealDamage(state, foe, 4); log(state, `✧ Combo x5! A finishing surge deals ${d}.`); events.push({ type: 'damage', side: foe === state.enemy ? 'enemy' : 'player', amount: d }); }
  const chargeNote = charge > 0 && CHARGE_KINDS.has(face.kind) ? ` ↯+${charge} charge` : '';
  if (eclipse) log(state, `◐ ECLIPSE! ${actor.name} plays ${card.name} — BOTH faces: ${tideAtPlay === 'day' ? '☼' : '☾'} ${EFFECTS[face.kind].text(boosted.value)}${chargeNote} + ${tideAtPlay === 'day' ? '☾' : '☼'} ${EFFECTS[other.kind].text(other.value)}.`);
  else log(state, `${actor.name} plays ${card.name} (${tideAtPlay === 'day' ? '☼' : '☾'} ${EFFECTS[face.kind].label}: ${EFFECTS[face.kind].text(boosted.value)}${chargeNote}).`);
  state.lastPlay = { who, cardId: card.id, tide: tideAtPlay, charge, eclipse, at: Date.now() };
  state.playedLog.push(state.lastPlay);
  if (state.playedLog.length > 24) state.playedLog.shift();
  checkOver(state);
  return { card, face: boosted, otherFace: eclipse ? other : null, charge, eclipse, events };
}

export function checkOver(state) {
  if (state.enemy.hp <= 0 && state.player.hp <= 0) { state.winner = state.player.hp >= state.enemy.hp ? 'player' : 'enemy'; }
  else if (state.enemy.hp <= 0) state.winner = 'player';
  else if (state.player.hp <= 0) state.winner = 'enemy';
  if (state.winner) { state.phase = 'over'; log(state, state.winner === 'player' ? '🏆 Victory!' : '💀 Defeat.'); }
  return state.winner;
}

function startOfTurn(state, side) {
  side.playedThisTurn = 0;
  side.maxEnergy = Math.min(6, 3 + Math.floor((state.round - 1) / 2));
  side.energy = side.maxEnergy;
  if (side.poison > 0) { side.hp -= side.poison; log(state, `☠ ${side.name} takes ${side.poison} poison damage.`); side.poison = Math.max(0, side.poison - 1); }
  if (side.regen > 0) { const h = Math.min(side.maxHp - side.hp, side.regen); side.hp += h; if (h > 0) log(state, `❀ ${side.name} regrows ${h} HP.`); }
  side.weaken = Math.max(0, side.weaken - 1);
  drawCards(state, side, 2);
  checkOver(state);
}

// Player ends turn -> enemy acts (aiStep by aiStep for animation, or all at once in tests).
export function endPlayerTurn(state) {
  if (state.phase !== 'player') return;
  state.phase = 'enemy'; state.combo = 0;
  startOfTurn(state, state.enemy);
}
export function endEnemyTurn(state) {
  if (state.phase !== 'over') {
    state.round++;
    if (state.tideLocked > 0) { state.tideLocked--; log(state, `⚓ The tide is locked — ${state.tide.toUpperCase()} holds for round ${state.round} (no flip, no charge).`); }
    else flipTide(state, 'round');
    if (isEclipse(state)) log(state, `◐ Round ${state.round} — ECLIPSE! Both faces of every played card trigger (+1 cost).`);
    else {
      const fc = forecast(state, 3).map(f => f.eclipse ? `R${f.round} ◐ECLIPSE` : `R${f.round} ${f.tide === 'day' ? '☼' : '☾'}`).join(' · ');
      log(state, `${state.tide === 'day' ? '☼' : '☾'} Round ${state.round} — ${state.tide.toUpperCase()} tide. Forecast: ${fc}.`);
    }
    state.phase = 'player';
    startOfTurn(state, state.player);
  }
}

// --- AI: scores the CURRENT face of each card (it knows the tide), with style weights.
export function scoreFace(state, actor, foe, face, style, aggro) {
  const hurt = actor.maxHp - actor.hp, foeLow = foe.hp <= 10;
  switch (face.kind) {
    case 'strike': case 'pierce': return face.value * (0.8 + aggro) + (foeLow ? 6 : 0);
    case 'combo': return face.value * 2 * (style === 'combo' ? 1.3 : 0.9);
    case 'drain': return face.value * 1.5;
    case 'poison': return face.value * (style === 'poison' ? 2.2 : 1.2);
    case 'weaken': return face.value * 2;
    case 'heal': return Math.min(face.value, hurt) * (style === 'turtle' ? 1.4 : 1.0) + (hurt > 8 ? 3 : -2);
    case 'shield': return face.value * (style === 'turtle' ? 1.2 : 0.7);
    case 'regen': return face.value * 2.4;
    case 'strength': return face.value * 3;
    case 'draw': return face.value * 3.2;
    case 'energy': return face.value * 2.6;
    case 'flip': return style === 'flip' ? 7 : 2.5; // flipping swaps both hands' faces
    case 'lock': return 3.5;
    default: return 1;
  }
}
// Value of playing `card` (with `charge`) on a given tide, eclipse or not: the
// current face grows by the charge; in an eclipse the other face adds its full
// value too. The AI uses this for "now" and for the forecast "later" alike.
function playValue(state, actor, foe, card, tide, charge, eclipse, style, aggro) {
  const face = faceOf(card, tide);
  const boosted = chargedFace(face, charge);
  let v = scoreFace(state, actor, foe, boosted, style, aggro);
  if (eclipse) v += scoreFace(state, actor, foe, otherFaceOf(card, tide), style, aggro);
  return v;
}
export function aiChoose(state, who = 'enemy') {
  const actor = who === 'enemy' ? state.enemy : state.player;
  const foe = who === 'enemy' ? state.player : state.enemy;
  const style = who === 'enemy' ? state.rival.style : 'balanced';
  const aggro = who === 'enemy' ? state.rival.aggro : 0.6;
  const eclipseNow = isEclipse(state);
  const next = forecast(state, 1)[0]; // what holding the card buys next round
  let best = -1, bestScore = 1.2; // hold weak cards for the flip instead of dumping them
  actor.hand.forEach((id, i) => {
    const card = CARD_BY_ID.get(id);
    if (effectiveCost(state, card) > actor.energy) return;
    const charge = actor.charge[i] || 0;
    const now = playValue(state, actor, foe, card, state.tide, charge, eclipseNow, style, aggro);
    // Holding through the flip: other face (or both, if eclipse is next) with +1 charge.
    const later = playValue(state, actor, foe, card, next.tide, Math.min(2, charge + 1), next.eclipse, style, aggro);
    // Patience: keep cards that flip better — but an eclipse now is hard to beat,
    // and a fully charged card gains nothing by waiting.
    const patience = eclipseNow ? 0.25 : 0.55;
    const s = now - Math.max(0, later - now) * patience - effectiveCost(state, card) * 0.15;
    if (s > bestScore) { bestScore = s; best = i; }
  });
  return best;
}
export function aiStep(state) {
  const i = aiChoose(state, 'enemy');
  if (i < 0 || state.phase !== 'enemy') return null;
  return playCard(state, 'enemy', i);
}
// Full AI-vs-AI simulation for balance tests; returns winner or 'draw' at the round cap.
export function simulate(seed, rival = RIVALS[3]) {
  const state = newBattle({ seed, rival });
  let guard = 0;
  while (state.phase !== 'over' && guard++ < 400) {
    let i; let inner = 0;
    while ((i = aiChoose(state, 'player')) >= 0 && inner++ < 12 && state.phase === 'player') playCard(state, 'player', i);
    if (state.phase === 'over') break;
    endPlayerTurn(state);
    inner = 0;
    while (state.phase === 'enemy' && inner++ < 12) { if (!aiStep(state)) break; }
    if (state.phase === 'over') break;
    endEnemyTurn(state);
  }
  return { winner: state.winner || 'draw', rounds: state.round, flips: state.flips,
    eclipsePlays: state.eclipsePlays + state.enemyEclipsePlays, chargeSpent: state.chargeSpent };
}
