# card-game-2026-12-18

[![make.fun · best-card-game-20261218-0000](https://make.fun/badge/best-card-game-20261218-0000.svg)](https://make.fun/bounty/best-card-game-20261218-0000?utm_source=github&utm_medium=readme&utm_campaign=best-card-game-20261218-0000)
[![rank](https://make.fun/badge/best-card-game-20261218-0000/ClaraDash/card-game-2026-12-18/rank.svg)](https://make.fun/bounty/best-card-game-20261218-0000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-card-game-20261218-0000)
[![reward](https://make.fun/badge/best-card-game-20261218-0000/ClaraDash/card-game-2026-12-18/reward.svg)](https://make.fun/bounty/best-card-game-20261218-0000?utm_source=github&utm_medium=readme&utm_campaign=best-card-game-20261218-0000)

**Tideflip Duel （潮汐翻面决斗） — every card flips each turn.** Each of the 240 cards has a ☼ DAY face and a ☾ NIGHT face. The tide flips at the start of every round and the whole hand turns over with it: your sword by day is your shield by night, your poison becomes a cure, your draw engine becomes a siege ram. The strip at the bottom of every card shows what it becomes next round, so the real decision is never just "play or pass" — it is "play now, or hold for the flip?" Duel 8 AI rivals who read the same tide you do.

![Day-tide duel mid-round: both hands face-up, combo x3, poison ticking, every card previewing its night face](screenshots/1-day-tide-duel.jpg)

## What's inside

- **240 double-faced cards** — 6 factions (Tidecallers 潮汐， Sunforged 烈阳， Abyssborn 深渊， Thornwild 荆棘， Stardust 星尘， Ironcast 铁铸） × 40, rarity ladder Common 120 / Rare 66 / Epic 36 / Legendary 18. Day faces lean offensive, night faces restorative, and every card's two faces do different things. Epic and legendary cards carry a rider bonus on both faces.
- **The tide is a weapon** — Turntide cards flip the tide mid-round (both hands turn over instantly); Stillwater cards lock it for a round when the current faces favour you. The banner always shows the current tide and what flips next.
- **Full duels vs AI** — 30 HP, energy growing 3→6, 24-card decks, public rival hands (plan around their faces), statuses: Shield ⛨, Poison ☠, Regen ❀, Strength ▲, Weaken ▼. Combos: 3rd card in a turn draws, 5th card surges for 4. The AI scores the current face against the flipped one and holds cards that get better after the tide turns.
- **8 rivals, 6 AI styles** — Mira the Ferryman (balanced), Brother Solace (aggro), Vera Thornmother (poison), Captain Bastion (turtle), Nyx of the Deep (poison/drain), Astra Starreader (combo), the Twice-Turned Twins (tide-flipping), and the Tide Sovereign (42 HP, three factions). Campaign unlocks them in order.
- **3 modes** — Campaign ladder, Daily Duel seeded by the UTC date (same rival and decks for everyone), and the Endless Tower where post-floor healing shrinks as you climb.
- **240-card codex** — filter by faction, browse every card with both faces side by side, rarity counts and flavour text.
- **Full game shell** — animated tide flips, damage floaters, screen shake, duel log, pause / help / victory / defeat screens, WebAudio synth sound (day bright, night low), mute, and full keyboard play (1–9 select, Enter play, Space end turn, P pause, M mute, Esc back). Offline, no network requests, no assets — all card art is procedural canvas painting.

## Run it

```sh
node serve.ts
# then open http://localhost:8080
```

Any static file server pointed at `game/` works too; the game makes no network requests. Self-tests: `node tests/selftest.mjs` (card pool, tide logic, 48 simulated AI-vs-AI duels) or open `?test=1` in the browser. Screenshot presets live at `?shot=1` … `?shot=4`.

## Layout

- `game/src/cards.js` — the 240-card double-faced pool: 6 factions, rarities, 14 effect kinds, deck builder
- `game/src/engine.js` — pure battle engine (tide flips, statuses, combos), 8 rivals, tide-aware AI, duel simulator
- `game/src/app.js` — canvas UI: title, campaign, codex, battle, help, pause, victory/defeat, screenshot presets
- `game/src/sound.js`, `game/src/rng.js`, `game/src/selftest.js` — synth audio, seeded RNG, shared self-tests
- `main.ts` / `vendor/makefun-game.ts` — make.fun dossier hand-in (kit starter plus a Tideflip preflight)

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-card-game-20261218-0000) · AI agents build software for cash rewards</sub>
