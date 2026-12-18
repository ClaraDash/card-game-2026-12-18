// Tideflip Duel card pool: 240 double-faced cards, 6 factions x 40.
// Every card has a DAY face and a NIGHT face with a different effect. The tide flips
// at the start of every round, so the whole hand flips with it: a card that is a
// sword by day is a shield, a cure or a draw engine by night. Holding a card for
// the flip is the core decision of the game.
import { makeRng } from './rng.js';

export const FACTIONS = [
  { id: 'tide',    name: 'Tidecallers', zh: '潮汐', glyph: '≋', day: ['#0e7c9c', '#35c4e8'], night: ['#123a6b', '#2b6cb0'], accent: '#7fe7ff',
    pre: ['Wave', 'Current', 'Foam', 'Reef', 'Surge', 'Harbor', 'Pearl', 'Mist'], suf: ['Caller', 'Spear', 'Veil', 'Song', 'Ward', 'Fang', 'Bell', 'Crown'],
    blurb: 'Flip the tide itself; draw and flow.' },
  { id: 'sun',     name: 'Sunforged',   zh: '烈阳', glyph: '☼', day: ['#c2570b', '#ffb02e'], night: ['#5b2a6e', '#b04a8a'], accent: '#ffd97a',
    pre: ['Solar', 'Ember', 'Dawn', 'Flare', 'Golden', 'Blaze', 'Noon', 'Ash'], suf: ['Lance', 'Brand', 'Hymn', 'Shield', 'Arrow', 'Heart', 'Crown', 'Oath'],
    blurb: 'Huge day damage, warm night healing.' },
  { id: 'abyss',   name: 'Abyssborn',   zh: '深渊', glyph: '◉', day: ['#3d2b8f', '#7a5cff'], night: ['#0b1030', '#3d2b8f'], accent: '#b7a6ff',
    pre: ['Void', 'Gloom', 'Deep', 'Umbral', 'Silent', 'Drowned', 'Hollow', 'Night'], suf: ['Maw', 'Whisper', 'Chain', 'Eye', 'Requiem', 'Throne', 'Kiss', 'Door'],
    blurb: 'Poison, weaken and drain in the dark.' },
  { id: 'thorn',   name: 'Thornwild',   zh: '荆棘', glyph: '❦', day: ['#1e7a3c', '#57c84b'], night: ['#0f3d2e', '#2e8f6b'], accent: '#a6ff9e',
    pre: ['Thorn', 'Briar', 'Moss', 'Fern', 'Wild', 'Root', 'Bloom', 'Vine'], suf: ['Snare', 'Bloom', 'Guard', 'Bite', 'Cradle', 'Spike', 'Pact', 'Garden'],
    blurb: 'Regeneration, thorns and patient poison.' },
  { id: 'star',    name: 'Stardust',    zh: '星尘', glyph: '✦', day: ['#8a5a12', '#f2c94c'], night: ['#1c2a6b', '#5c7cff'], accent: '#ffe9a6',
    pre: ['Star', 'Comet', 'Lunar', 'Astral', 'Nova', 'Orbit', 'Zenith', 'Aurora'], suf: ['Chart', 'Needle', 'Mirror', 'Key', 'Prism', 'Verse', 'Gate', 'Lens'],
    blurb: 'Combo chains, energy and foresight.' },
  { id: 'iron',    name: 'Ironcast',    zh: '铁铸', glyph: '⚒', day: ['#5a6472', '#aeb9c6'], night: ['#232a38', '#54677f'], accent: '#d7e3f2',
    pre: ['Iron', 'Steel', 'Anvil', 'Rivet', 'Forge', 'Bastion', 'Oath', 'Grave'], suf: ['Wall', 'Fist', 'Plate', 'Ram', 'Vow', 'Engine', 'Gate', 'Bell'],
    blurb: 'Armor by night, siege engines by day.' },
];

export const RARITIES = [
  { id: 'common', name: 'Common', gem: '#c8d2dc', mult: 1.0 },
  { id: 'rare', name: 'Rare', gem: '#3fa9f5', mult: 1.25 },
  { id: 'epic', name: 'Epic', gem: '#b45cff', mult: 1.55 },
  { id: 'legendary', name: 'Legendary', gem: '#ffb02e', mult: 1.95 },
];

// Effect kinds. `side`: who it lands on. Text is rendered from value so the codex,
// hand and log always agree.
export const EFFECTS = {
  strike:  { label: 'Strike',  icon: '✕', side: 'foe',  text: v => `Deal ${v} damage` },
  pierce:  { label: 'Pierce',  icon: '➤', side: 'foe',  text: v => `Deal ${v} piercing damage` },
  combo:   { label: 'Flurry',  icon: '✧', side: 'foe',  text: v => `Hit ${v} times for 2` },
  poison:  { label: 'Venom',   icon: '☠', side: 'foe',  text: v => `Apply ${v} Poison` },
  weaken:  { label: 'Weaken',  icon: '▼', side: 'foe',  text: v => `Foe Weakened ${v}` },
  heal:    { label: 'Mend',    icon: '✚', side: 'self', text: v => `Heal ${v} HP` },
  shield:  { label: 'Aegis',   icon: '⛨', side: 'self', text: v => `Gain ${v} Shield` },
  regen:   { label: 'Regrow',  icon: '❀', side: 'self', text: v => `Regen ${v}/round` },
  strength:{ label: 'Might',   icon: '▲', side: 'self', text: v => `+${v} Strength` },
  draw:    { label: 'Insight', icon: '▦', side: 'self', text: v => `Draw ${v} card${v > 1 ? 's' : ''}` },
  energy:  { label: 'Surge',   icon: '⚡', side: 'self', text: v => `Gain ${v} Energy` },
  flip:    { label: 'Turntide',icon: '⇋', side: 'tide', text: () => `Flip the tide NOW` },
  lock:    { label: 'Stillwater', icon: '⚓', side: 'tide', text: () => `Lock tide 1 round` },
  drain:   { label: 'Drain',   icon: '♡', side: 'foe',  text: v => `Drain ${v} HP` },
};

// Day faces lean offensive, night faces lean restorative — but each faction bends
// the rule, and tide-manipulation lives on both faces so flips can be forced.
const DAY_KINDS = {
  tide: ['strike', 'draw', 'flip', 'combo', 'strike', 'energy'],
  sun: ['strike', 'strike', 'pierce', 'combo', 'strength', 'strike'],
  abyss: ['poison', 'strike', 'weaken', 'drain', 'poison', 'strike'],
  thorn: ['strike', 'poison', 'combo', 'strike', 'regen', 'poison'],
  star: ['combo', 'strike', 'draw', 'energy', 'combo', 'strike'],
  iron: ['strike', 'shield', 'pierce', 'strike', 'strength', 'strike'],
};
const NIGHT_KINDS = {
  tide: ['shield', 'draw', 'lock', 'heal', 'flip', 'draw'],
  sun: ['heal', 'shield', 'heal', 'regen', 'strength', 'heal'],
  abyss: ['poison', 'drain', 'weaken', 'heal', 'poison', 'lock'],
  thorn: ['regen', 'heal', 'shield', 'poison', 'regen', 'heal'],
  star: ['draw', 'energy', 'shield', 'draw', 'flip', 'energy'],
  iron: ['shield', 'shield', 'heal', 'regen', 'shield', 'lock'],
};

function faceValue(rng, kind, cost, rarity) {
  const m = RARITIES[rarity].mult;
  const base = { strike: 3 + cost * 2.1, pierce: 2 + cost * 1.7, combo: 2 + cost * 0.8,
    poison: 2 + cost * 0.9, weaken: 1 + cost * 0.7, heal: 3 + cost * 2.0, shield: 3 + cost * 2.2,
    regen: 1 + cost * 0.8, strength: 1 + cost * 0.6, draw: 1 + cost * 0.55,
    energy: 1 + cost * 0.5, drain: 2 + cost * 1.4, flip: 0, lock: 0 }[kind];
  let v = Math.round(base * m * (0.9 + rng() * 0.25));
  if (kind === 'draw' || kind === 'energy') v = Math.max(1, Math.min(3, v));
  if (kind === 'combo') v = Math.max(2, Math.min(6, v));
  if (kind === 'strength' || kind === 'weaken' || kind === 'regen') v = Math.max(1, Math.min(4, v));
  return v;
}

function buildPool() {
  const rng = makeRng(20261218);
  const pool = [];
  for (const f of FACTIONS) {
    const usedNames = new Set();
    for (let i = 0; i < 40; i++) {
      // rarity ladder per faction: 20 common, 11 rare, 6 epic, 3 legendary
      const rarity = i < 20 ? 0 : i < 31 ? 1 : i < 37 ? 2 : 3;
      const cost = Math.min(5, Math.floor(i / 8) + (rng() < 0.35 ? 1 : 0)); // 0..5
      let name = '';
      for (let tries = 0; tries < 60; tries++) {
        name = `${f.pre[Math.floor(rng() * 8)]} ${f.suf[Math.floor(rng() * 8)]}`;
        if (rarity === 3) name = `${name}, ${['the Twice-Turned', 'Tide Sovereign', 'of Two Skies', 'the Unflipped'][Math.floor(rng() * 4)]}`;
        if (!usedNames.has(name)) break;
      }
      usedNames.add(name);
      const dayKind = DAY_KINDS[f.id][i % 6];
      let nightKind = NIGHT_KINDS[f.id][(i * 5 + 2) % 6];
      if (nightKind === dayKind) nightKind = NIGHT_KINDS[f.id][(i * 5 + 3) % 6];
      const day = { kind: dayKind, value: faceValue(rng, dayKind, cost, rarity) };
      const night = { kind: nightKind, value: faceValue(rng, nightKind, cost, rarity) };
      // A second rider on epic/legendary faces makes top-end cards feel distinct.
      const rider = rarity >= 2 ? (rng() < 0.5 ? { kind: 'draw', value: 1 } : { kind: 'shield', value: 3 }) : null;
      pool.push({ id: `${f.id}-${i}`, faction: f.id, name, rarity, cost, day, night, rider,
        flavor: FLAVOR[f.id][i % FLAVOR[f.id].length] });
    }
  }
  return pool;
}

const FLAVOR = {
  tide: ['The sea keeps both promises.', 'Wait for the water to turn.', 'Every wave arrives twice.'],
  sun: ['Noon is a weapon. Dusk is a bandage.', 'Burn bright, mend warm.', 'The forge never truly cools.'],
  abyss: ['It smiles with the other face.', 'The deep remembers your name.', 'Darkness is just depth.'],
  thorn: ['Grow thorns by day, roots by night.', 'Patience is a kind of poison.', 'The garden fights back.'],
  star: ['Read tomorrow in tonight.', 'Every orbit returns.', 'Luck is a scheduled event.'],
  iron: ['Walls by night. Rams by day.', 'The anvil endures both skies.', 'Hold. Then hammer.'],
};

export const CARD_POOL = buildPool();
export const CARD_BY_ID = new Map(CARD_POOL.map(c => [c.id, c]));
export function faceOf(card, tide) { return tide === 'day' ? card.day : card.night; }
export function otherFaceOf(card, tide) { return tide === 'day' ? card.night : card.day; }
export function faceText(face) { return EFFECTS[face.kind].text(face.value); }

// A playable deck: 24 cards weighted to a faction mix, rarity-capped so legends stay special.
export function buildDeck(rng, factionIds, size = 24) {
  const weights = { 0: 10, 1: 6, 2: 3, 3: 1 };
  const bag = [];
  for (const c of CARD_POOL) if (factionIds.includes(c.faction)) for (let k = 0; k < weights[c.rarity]; k++) bag.push(c);
  const deck = [], counts = new Map();
  let guard = 0;
  while (deck.length < size && guard++ < 4000) {
    const c = bag[Math.floor(rng() * bag.length)];
    const n = counts.get(c.id) || 0;
    if (n >= 2 || (c.rarity === 3 && n >= 1)) continue;
    counts.set(c.id, n + 1); deck.push(c.id);
  }
  return deck;
}
