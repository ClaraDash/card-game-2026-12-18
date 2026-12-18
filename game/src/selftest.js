// Shared self-tests: run in node (tests/selftest.mjs) and in the browser (?test=1).
import { CARD_POOL, CARD_BY_ID, FACTIONS, RARITIES, EFFECTS, buildDeck } from './cards.js';
import { RIVALS, newBattle, playCard, endPlayerTurn, endEnemyTurn, aiStep, aiChoose, simulate, flipTide,
  isEclipseRound, isEclipse, effectiveCost, forecast, canPlay } from './engine.js';
import { makeRng, dailySeed } from './rng.js';

export function runSelfTests() {
  const results = [];
  const check = (name, ok) => results.push({ name, ok: !!ok });

  check('card pool is exactly 240 cards = 480 faces', CARD_POOL.length === 240 && CARD_POOL.length * 2 === 480);
  check('6 factions x 40 cards', FACTIONS.every(f => CARD_POOL.filter(c => c.faction === f.id).length === 40));
  check('every card has different day/night effects', CARD_POOL.every(c => c.day.kind !== c.night.kind));
  check('all effect kinds valid', CARD_POOL.every(c => EFFECTS[c.day.kind] && EFFECTS[c.night.kind]));
  check('rarity ladder 120/66/36/18', [120, 66, 36, 18].every((n, r) => CARD_POOL.filter(c => c.rarity === r).length === n));
  check('costs within 0..5', CARD_POOL.every(c => c.cost >= 0 && c.cost <= 5));
  check('names unique', new Set(CARD_POOL.map(c => c.name)).size === 240);
  check('tide-manipulation cards exist (flip+lock)', CARD_POOL.some(c => c.day.kind === 'flip' || c.night.kind === 'flip') && CARD_POOL.some(c => c.day.kind === 'lock' || c.night.kind === 'lock'));
  check('8 rivals, distinct styles covered', RIVALS.length === 8 && new Set(RIVALS.map(r => r.style)).size >= 5);
  const deck = buildDeck(makeRng(7), ['tide', 'sun', 'star']);
  check('deck builds 24 cards', deck.length === 24);

  const b = newBattle({ seed: 42, rival: RIVALS[0] });
  check('battle starts day, round 1, 5-card hands', b.tide === 'day' && b.round === 1 && b.player.hand.length === 5 && b.enemy.hand.length === 5);
  check('both sides 40-ish HP', b.player.hp === 40 && b.enemy.hp === RIVALS[0].hp);
  flipTide(b, 'card'); check('flipTide turns day to night', b.tide === 'night' && b.flips === 1);
  flipTide(b, 'card'); check('flipTide turns back', b.tide === 'day');

  // Tide alternates each full round.
  const b2 = newBattle({ seed: 9, rival: RIVALS[1] });
  endPlayerTurn(b2); let g = 0; while (b2.phase === 'enemy' && g++ < 12) { if (!aiStep(b2)) break; }
  if (b2.phase !== 'over') endEnemyTurn(b2);
  check('round 2 is night tide', b2.phase === 'over' || (b2.round === 2 && b2.tide === 'night'));

  // Playing a card spends energy and moves it to discard.
  const b3 = newBattle({ seed: 5, rival: RIVALS[0] });
  b3.player.energy = 9;
  const before = b3.player.hand.length;
  const played = playCard(b3, 'player', 0);
  check('playCard resolves and discards', !!played && b3.player.hand.length <= before && b3.player.discard.length === 1);

  // AI-vs-AI: every rival matchup finishes with a winner, no stalls.
  let finished = 0, totalRounds = 0;
  for (const rival of RIVALS) for (let s = 0; s < 6; s++) {
    const r = simulate(1000 + s * 17, rival);
    if (r.winner === 'player' || r.winner === 'enemy') finished++;
    totalRounds += r.rounds;
  }
  check(`48 simulated duels all finish (${finished}/48, avg ${(totalRounds / 48).toFixed(1)} rounds)`, finished === 48);

  // --- Eclipse: every 4th round, both faces at full strength, +1 energy. ---
  check('eclipse rounds are 4/8/12 only', [4, 8, 12].every(isEclipseRound) && ![1, 2, 3, 5, 6, 7].some(isEclipseRound));
  const be = newBattle({ seed: 11, rival: RIVALS[0] });
  const fc = forecast(be, 3);
  check('forecast from round 1: R2 night, R3 day, R4 eclipse',
    fc[0].round === 2 && fc[0].tide === 'night' && !fc[0].eclipse &&
    fc[1].round === 3 && fc[1].tide === 'day' && fc[2].round === 4 && fc[2].eclipse);
  be.tideLocked = 1;
  const fcLock = forecast(be, 3);
  check('forecast honours a tide lock (R2 stays day)', fcLock[0].tide === 'day' && fcLock[1].tide === 'night' && fcLock[2].eclipse);
  be.tideLocked = 0;
  // A known card: sun strike by day / heal by night if one exists, else any strike+shield pair.
  const eclipseCard = CARD_POOL.find(c => c.day.kind === 'strike' && c.night.kind === 'heal' && !c.rider)
    || CARD_POOL.find(c => c.day.kind === 'strike' && !c.rider);
  be.round = 4; be.tide = 'day'; be.phase = 'player';
  be.player.hand = [eclipseCard.id]; be.player.charge = [0];
  be.player.hp = 10; be.player.energy = 9; be.enemy.hp = 30; be.enemy.shield = 0; be.player.strength = 0; be.player.weaken = 0;
  check('eclipse cost is printed cost +1', effectiveCost(be, eclipseCard) === eclipseCard.cost + 1 && isEclipse(be));
  const hpBeforeE = be.enemy.hp, healBeforeE = be.player.hp, energyBeforeE = be.player.energy;
  const playedE = playCard(be, 'player', 0);
  check('eclipse play triggers BOTH faces (damage + other face)',
    !!playedE && playedE.eclipse && be.enemy.hp === hpBeforeE - eclipseCard.day.value &&
    (eclipseCard.night.kind !== 'heal' || be.player.hp === Math.min(be.player.maxHp, healBeforeE + eclipseCard.night.value)));
  check('eclipse play pays the +1 energy and logs to the table',
    be.player.energy === energyBeforeE - eclipseCard.cost - 1 && be.playedLog.length === 1 && be.eclipsePlays === 1);
  be.round = 5;
  check('non-eclipse round charges printed cost', effectiveCost(be, eclipseCard) === eclipseCard.cost && !isEclipse(be));

  // --- Flip charge: held cards grow +1 per flip (max +2), spent on play. ---
  const bc = newBattle({ seed: 13, rival: RIVALS[0] });
  check('charge starts at 0 and tracks hand size', bc.player.charge.length === bc.player.hand.length && bc.player.charge.every(c => c === 0));
  flipTide(bc, 'round'); flipTide(bc, 'round'); flipTide(bc, 'round');
  check('charge caps at +2 after 3 flips (both sides)',
    bc.player.charge.every(c => c === 2) && bc.enemy.charge.every(c => c === 2));
  const strikeCard = CARD_POOL.find(c => c.day.kind === 'strike' && !c.rider && c.cost <= 2);
  bc.tide = 'day'; bc.round = 5; bc.phase = 'player';
  bc.player.hand = [strikeCard.id, strikeCard.id]; bc.player.charge = [2, 1];
  bc.player.energy = 9; bc.player.strength = 0; bc.player.weaken = 0; bc.enemy.hp = 40; bc.enemy.maxHp = 40; bc.enemy.shield = 0;
  const playedC = playCard(bc, 'player', 0);
  check('charged play adds charge to the face number (strike +2)',
    !!playedC && playedC.charge === 2 && bc.enemy.hp === 40 - (strikeCard.day.value + 2) && bc.chargeSpent === 2);
  check('charge stays aligned with hand after play', bc.player.charge.length === 1 && bc.player.charge[0] === 1);
  // A locked tide does not flip, so no charge is gained.
  const bl = newBattle({ seed: 17, rival: RIVALS[0] });
  bl.phase = 'enemy'; bl.tideLocked = 1;
  const chargeBeforeLock = bl.player.charge.slice();
  endEnemyTurn(bl);
  check('locked tide: round advances, tide holds, no charge gained',
    bl.round === 2 && bl.tide === 'day' &&
    chargeBeforeLock.every((c, i) => bl.player.charge[i] === c) &&
    bl.player.charge.slice(chargeBeforeLock.length).every(c => c === 0)); // freshly drawn cards start uncharged
  check('canPlay respects eclipse +1 cost', (() => {
    const bx = newBattle({ seed: 19, rival: RIVALS[0] });
    bx.round = 4; bx.player.energy = CARD_BY_ID.get(bx.player.hand[0]).cost; // exactly printed cost: not enough in eclipse
    return canPlay(bx, bx.player, 0) === false;
  })());

  // Eclipse + charge actually occur in AI-vs-AI play (not dead rules).
  let eclipseSeen = 0, chargeSeen = 0;
  for (const rival of RIVALS) for (let s = 0; s < 4; s++) {
    const r = simulate(5000 + s * 31, rival);
    eclipseSeen += r.eclipsePlays; chargeSeen += r.chargeSpent;
  }
  check(`AI duels use eclipse (${eclipseSeen} plays) and flip charge (${chargeSeen} spent)`, eclipseSeen > 0 && chargeSeen > 0);

  const d1 = dailySeed(new Date(Date.UTC(2026, 11, 18))), d2 = dailySeed(new Date(Date.UTC(2026, 11, 18)));
  check('daily seed stable per UTC date', d1.seed === d2.seed && d1.key === '2026-12-18');
  check('aiChoose returns a valid index or -1', (() => { const bb = newBattle({ seed: 3 }); const i = aiChoose(bb, 'player'); return i === -1 || (i >= 0 && i < bb.player.hand.length); })());

  return results;
}
