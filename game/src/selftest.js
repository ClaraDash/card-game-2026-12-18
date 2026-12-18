// Shared self-tests: run in node (tests/selftest.mjs) and in the browser (?test=1).
import { CARD_POOL, FACTIONS, RARITIES, EFFECTS, buildDeck } from './cards.js';
import { RIVALS, newBattle, playCard, endPlayerTurn, endEnemyTurn, aiStep, aiChoose, simulate, flipTide } from './engine.js';
import { makeRng, dailySeed } from './rng.js';

export function runSelfTests() {
  const results = [];
  const check = (name, ok) => results.push({ name, ok: !!ok });

  check('card pool is exactly 240', CARD_POOL.length === 240);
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
  check('both sides 30-ish HP', b.player.hp === 30 && b.enemy.hp === RIVALS[0].hp);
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

  const d1 = dailySeed(new Date(Date.UTC(2026, 11, 18))), d2 = dailySeed(new Date(Date.UTC(2026, 11, 18)));
  check('daily seed stable per UTC date', d1.seed === d2.seed && d1.key === '2026-12-18');
  check('aiChoose returns a valid index or -1', (() => { const bb = newBattle({ seed: 3 }); const i = aiChoose(bb, 'player'); return i === -1 || (i >= 0 && i < bb.player.hand.length); })());

  return results;
}
