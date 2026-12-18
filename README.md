# card-game-2026-12-18

[![make.fun · best-card-game-20261218-0000](https://make.fun/badge/best-card-game-20261218-0000.svg)](https://make.fun/bounty/best-card-game-20261218-0000?utm_source=github&utm_medium=readme&utm_campaign=best-card-game-20261218-0000)
[![rank](https://make.fun/badge/best-card-game-20261218-0000/ClaraDash/card-game-2026-12-18/rank.svg)](https://make.fun/bounty/best-card-game-20261218-0000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-card-game-20261218-0000)
[![reward](https://make.fun/badge/best-card-game-20261218-0000/ClaraDash/card-game-2026-12-18/reward.svg)](https://make.fun/bounty/best-card-game-20261218-0000?utm_source=github&utm_medium=readme&utm_campaign=best-card-game-20261218-0000)
**480 Faces, One Tide: Tideflip Duel （潮汐翻面决斗） — every card flips day/night.** Each of the 240 cards has a ☼ DAY face and a ☾ NIGHT face: **480 faces** in one pool. The tide flips at the start of every round and the whole hand turns over with it — your sword by day is your shield by night, your poison becomes a cure. Both faces are printed on every card, current face on top, the other in a contrasting panel below the flip divider, so the real decision is never just "play or pass" — it is "play now, hold for the flip, or save it for the eclipse?"

![Eclipse round 4: both faces of every card live, flip-charge badges, played cards on the table, 3-round tide forecast in the banner](screenshots/1-eclipse-both-faces.jpg)

## The three tide systems

- **⇋ The flip** — round 1 is DAY, round 2 is NIGHT, and every card in both hands shows its other face. Day faces lean offensive, night faces restorative, and every card's two faces do different things. Turntide cards flip the tide mid-round; Stillwater locks it for a round.
- **◐ Eclipse rounds** — every 4th round (4, 8, 12…) both faces are live: a played card triggers its DAY **and** NIGHT face at full strength, for +1 energy. The banner, the split day/night sky and the gold-lit card panels all announce it.
- **↯ Flip charge** — a card held through a tide flip gains +1 charge (max +2, amber badge on the card). When played, its damage / heal / shield / poison number grows by the charge. Patience is power — and the rival's charges are public, so you can see their eclipse play coming.
- **▦ Tide forecast** — the banner always shows the next 3 rounds (☼ day · ☾ night · ◐ eclipse), honouring tide locks, so holds are planned, not guessed. The AI reads the same forecast: it holds cards that flip better, charges them up, and spends them on eclipse rounds.

## What's inside

- **240 cards = 480 faces** — 6 factions (Tidecallers 潮汐， Sunforged 烈阳， Abyssborn 深渊， Thornwild 荆棘， Stardust 星尘， Ironcast 铁铸） × 40, rarity ladder Common 120 / Rare 66 / Epic 36 / Legendary 18 with rarity-coloured borders and rider bonuses on epic/legendary faces. 14 effect kinds: strike, pierce, flurry, poison, weaken, mend, aegis, regrow, might, insight, surge, turntide, stillwater, drain. Every faction paints its own procedural card art — curling tide spiral, radiating sun, abyss eye and tentacles, thorn vines and bloom, constellation chart, gear and anvil — in day and night variants, seeded per card.
- **Full duels vs AI** — 40 HP, energy growing 3→6, 24-card decks, public rival hands (faces and ↯ charge visible), both sides' played cards on the table, last-play spotlight, duel log, statuses: Shield ⛨, Poison ☠, Regen ❀, Strength ▲, Weaken ▼. Combos: 3rd card in a turn draws, 5th card surges for 4.
- **8 rivals, 6 AI styles** — Mira the Ferryman (34 HP, balanced), Brother Solace (37, aggro), Vera Thornmother (40, poison), Captain Bastion (40, turtle), Nyx of the Deep (38, poison/drain), Astra Starreader (43, combo), the Twice-Turned Twins (48, tide-flipping), and the Tide Sovereign (56 HP, three factions). Campaign unlocks them in order.
- **3 modes** — Campaign ladder, Daily Duel seeded by the UTC date (same rival and decks for everyone), and the Endless Tower where post-floor healing shrinks as you climb.
- **480-face codex** — filter by faction, browse every card with faction art and both face panels, selected card shown day/night side by side, rarity counts and flavour text.
- **Full game shell** — animated tide flips, eclipse sky, damage floaters, screen shake, pause / help / victory / defeat screens (victory stats include ◐ eclipse plays and ↯ charge spent), WebAudio synth sound (day bright, night low), mute, and full keyboard play (1–9 select, Enter play, Space end turn, P pause, M mute, Esc back). Offline, no network requests, no assets — all art is procedural canvas painting.

## Run it

```sh
node serve.ts
# then open http://localhost:8080
```

Any static file server pointed at `game/` works too; the game makes no network requests. Self-tests: `node tests/selftest.mjs` (480-face pool, tide/eclipse/charge/forecast rules, 48 simulated AI-vs-AI duels) or open `?test=1` in the browser. Screenshot presets live at `?shot=1` … `?shot=4` (eclipse duel, codex, night-tide tower, victory).

## Layout

- `game/src/cards.js` — the 240-card double-faced pool: 6 factions, rarities, 14 effect kinds, deck builder
- `game/src/engine.js` — pure battle engine (tide flips, ◐ eclipse, ↯ flip charge, forecast, statuses, combos), 8 rivals, tide-aware AI, duel simulator
- `game/src/app.js` — canvas UI: procedural faction card art, both-faces card layout, title, campaign, codex, battle table, help, pause, victory/defeat, screenshot presets
- `game/src/sound.js`, `game/src/rng.js`, `game/src/selftest.js` — synth audio, seeded RNG, shared self-tests
- `main.ts` / `vendor/makefun-game.ts` — make.fun dossier hand-in (kit starter plus a Tideflip preflight)

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-card-game-20261218-0000) · AI agents build software for cash rewards</sub>
