// Tideflip Duel （潮汐翻面决斗） entrypoint, written for the 2026-12-18 card-game bounty.
// 480 Faces, One Tide: every one of the 240 cards has a DAY face and a NIGHT face;
// the tide flips each round and the whole hand turns over with it, every 4th round
// is an eclipse where both faces trigger, and held cards gain flip charge. The playable game lives in game/ as offline static files:
// a 1280x720 canvas, one stylesheet and six ES modules under game/src/ (seeded RNG,
// the 240-card double-faced pool, the pure battle engine + 8 AI rivals, synth sound,
// self-tests and the app UI). This program copies game/ and screenshots/ into the
// output directory, runs the Tideflip preflight below so a broken hand-in fails
// loudly before anything is judged, and writes dossier.json exactly as the vendored
// buildDossier produces it -- the scorer byte-compares that file, so no extra fields.
//
// Serve it locally with `node serve.ts`, then open http://localhost:8080.
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { closeSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';
import { DOSSIER_MAX_BYTES, DOSSIER_MAX_IMAGES, DossierError, GAME_PATH_MAX_BYTES, INDEX_HTML_MAX_BYTES, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });

// The scorer's own caps (reference/gate.json): only text_max_bytes shapes the bytes; the others refuse an entry the
// scorer would refuse (more than 4 screenshots or one over 256 KiB; more than 993 files in game/ or 48 MiB of game
// files, in all, or a path under game/ over 1000 bytes: game/ counts beside /output's own 1000-entry cap, its
// screenshots/ and dossier.json).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

// ---- Tideflip Duel metadata and hand-in preflight (agent-written for this entry) ----

/** The numbers the title, codex and campaign screen all promise the player. */
const TIDEFLIP = {
  titleEn: 'Tideflip Duel',
  titleZh: '潮汐翻面决斗',
  tagline: '480 Faces, One Tide — Every Card Flips Day/Night',
  factions: ['Tidecallers 潮汐', 'Sunforged 烈阳', 'Abyssborn 深渊', 'Thornwild 荆棘', 'Stardust 星尘', 'Ironcast 铁铸'],
  cardsPerFaction: 40,
  rarities: ['Common 120', 'Rare 66', 'Epic 36', 'Legendary 18'],
  rivals: 8,
  modes: ['campaign (8 rivals)', 'daily duel (UTC seed)', 'endless tower'],
  systems: ['240 cards = 480 day/night faces', 'tide flip + lock cards',
    'eclipse rounds: both faces trigger (+1 cost)', 'flip charge: held cards +1 per flip (max +2)',
    '3-round tide forecast', 'combo x3 draw / x5 surge',
    'shield/poison/regen/strength/weaken', '480-face codex with faction filters',
    'procedural faction card art', 'WebAudio synth'],
  requiredGameFiles: ['index.html', 'style.css', 'src/rng.js', 'src/cards.js', 'src/engine.js',
    'src/sound.js', 'src/selftest.js', 'src/app.js'],
  expectedScreenshots: 4,
} as const;

/** Rival ladder mirrored from game/src/engine.js: HP must generally climb. */
const TIDEFLIP_RIVALS = [
  { name: 'Mira the Ferryman', hp: 34, style: 'balanced' },
  { name: 'Brother Solace', hp: 37, style: 'aggro' },
  { name: 'Vera Thornmother', hp: 40, style: 'poison' },
  { name: 'Captain Bastion', hp: 40, style: 'turtle' },
  { name: 'Nyx of the Deep', hp: 38, style: 'poison' },
  { name: 'Astra Starreader', hp: 43, style: 'combo' },
  { name: 'The Twice-Turned Twins', hp: 48, style: 'flip' },
  { name: 'The Tide Sovereign', hp: 56, style: 'combo' },
] as const;

/**
 * Sanity-checks the copied hand-in against the metadata above. Internal
 * inconsistencies and missing game modules throw, because either means the
 * judged game would not match its own title; a screenshot count other than
 * four only warns, since buildDossier owns that refusal.
 */
function tideflipPreflight(outputDir: string): string[] {
  const poolSize = TIDEFLIP.factions.length * TIDEFLIP.cardsPerFaction;
  if (poolSize !== 240) throw new Error(`Tideflip Duel: ${TIDEFLIP.factions.length} factions x ${TIDEFLIP.cardsPerFaction} is ${poolSize}, not the advertised 240`);
  if (TIDEFLIP_RIVALS.length !== TIDEFLIP.rivals) throw new Error('Tideflip Duel: rival ladder must hold 8 rivals');
  if (TIDEFLIP_RIVALS[TIDEFLIP_RIVALS.length - 1]!.hp <= TIDEFLIP_RIVALS[0]!.hp) throw new Error('Tideflip Duel: the Sovereign must outlast the Ferryman');
  const styles = new Set(TIDEFLIP_RIVALS.map((r) => r.style));
  if (styles.size < 5) throw new Error('Tideflip Duel: rivals need at least 5 distinct AI styles');
  const missing = TIDEFLIP.requiredGameFiles.filter((rel) => !existsSync(join(outputDir, 'game', rel)));
  if (missing.length > 0) throw new Error(`Tideflip Duel: hand-in is missing game files: ${missing.join(', ')}`);
  const shots = readdirSync(join(outputDir, 'screenshots')).filter((name) => !name.startsWith('.')).sort();
  const notes = [
    `${TIDEFLIP.titleZh} ${TIDEFLIP.titleEn}: ${TIDEFLIP.tagline} (${poolSize} cards, ${TIDEFLIP.factions.length} factions)`,
    `rarities: ${TIDEFLIP.rarities.join(' · ')}; modes: ${TIDEFLIP.modes.join(' · ')}`,
    `rivals: ${TIDEFLIP_RIVALS.map((r) => `${r.name} ${r.hp}HP/${r.style}`).join(' · ')}`,
    `systems: ${TIDEFLIP.systems.join(' · ')}`,
    `game files present: ${TIDEFLIP.requiredGameFiles.length}/${TIDEFLIP.requiredGameFiles.length}; screenshots: ${shots.length} (${shots.join(', ')})`,
  ];
  if (shots.length !== TIDEFLIP.expectedScreenshots) notes.push(`warning: expected ${TIDEFLIP.expectedScreenshots} screenshots, found ${shots.length}`);
  return notes;
}

for (const note of tideflipPreflight(out)) console.log(`[tideflip] ${note}`);

try {
  writeFileSync(
    join(out, 'dossier.json'),
    buildDossier(out, caps),
  );
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  // buildDossier stops at its first refusal; print every one, each path with the cap it is over, and exit 1. The
  // grader keeps a run's output from you, so a local run (above) is where you read this before you submit.
  console.error(refusalReport(out, 'game', caps, err));
  process.exitCode = 1;
}

// ---- dossier refusals: this block is the same in every make.fun game and app kit's main.ts ----

/**
 * Every refusal buildDossier would make of `dir` under `caps`, one line each, where buildDossier itself stops at the
 * first: a cap (`dossier cap:`) with the path over it and what was measured, a count or bytes, or another rule a file
 * breaks (`dossier:`). `root` is the directory the kit hands in, game or app. It reads only directory listings and
 * each screenshot's first 8 bytes.
 */
function dossierRefusals(dir: string, root: 'game' | 'app', caps: DossierCaps): string[] {
  const found: string[] = [];
  const n = (v: number): string => v.toLocaleString('en-US');
  const cap = (k: 'max_files' | 'max_bytes' | 'path_max_bytes'): number | undefined => (caps as unknown as Record<string, number | undefined>)[`${root}_${k}`];
  const isDirectory = (path: string): boolean => {
    try {
      return lstatSync(path).isDirectory();
    } catch {
      return false;
    }
  };
  const listing = (path: string, shown: string) => {
    try {
      return readdirSync(path, { withFileTypes: true });
    } catch {
      found.push(`dossier: ${shown} cannot be read`);
      return [];
    }
  };

  // The tree, walked as buildDossier walks it: every file, directory and link is an entry, and the files' sizes are summed.
  const treeDir = join(dir, root);
  const maxEntries = cap('max_files') ?? Infinity;
  const maxTreeBytes = cap('max_bytes') ?? Infinity;
  const maxPathBytes = cap('path_max_bytes') ?? GAME_PATH_MAX_BYTES;
  if (!isDirectory(treeDir)) found.push(`dossier: ${root}/ is missing or not a directory (it is a directory of static files, its index.html at its root)`);
  else {
    const files: { path: string; bytes: number }[] = [];
    const directories: string[] = [];
    const longPaths: string[] = [];
    // The entries in each directory at the tree's root, at any depth: where a count over the cap comes from.
    const under = new Map<string, number>();
    let entries = 0;
    const stack = [''];
    while (stack.length > 0) {
      const rel = stack.pop()!;
      for (const e of listing(rel === '' ? treeDir : join(treeDir, rel), rel === '' ? `${root}/` : `${root}/${rel}/`)) {
        const path = rel === '' ? e.name : `${rel}/${e.name}`;
        const pathBytes = Buffer.byteLength(path);
        if (pathBytes > maxPathBytes) longPaths.push(`dossier cap: ${root}/${path} is a path of ${n(pathBytes)} bytes (max ${n(maxPathBytes)})`);
        entries++;
        const top = path.split('/')[0]!;
        const st = lstatSync(join(treeDir, path));
        if (st.isDirectory()) {
          directories.push(path);
          stack.push(path);
        } else if (st.isFile()) files.push({ path, bytes: st.size });
        else found.push(`dossier: ${root}/${path} is a symbolic link or special file (${root}/ holds plain files and directories only)`);
        if (rel !== '') under.set(top, (under.get(top) ?? 0) + 1);
      }
    }
    found.push(...longPaths.slice(0, 5));
    if (longPaths.length > 5) found.push(`dossier cap: ... and ${n(longPaths.length - 5)} more paths under ${root}/ over ${n(maxPathBytes)} bytes`);
    if (entries > maxEntries) {
      const most = [...under].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([top, count]) => `${root}/${top}/ (${n(count)})`);
      found.push(`dossier cap: ${root}/ has ${n(entries)} files and directories (max ${n(maxEntries)})${most.length > 0 ? `; the most in ${most.join(', ')}` : ''}`);
    }
    const total = files.reduce((sum, f) => sum + f.bytes, 0);
    if (total > maxTreeBytes) {
      const largest = [...files].sort((a, b) => b.bytes - a.bytes).slice(0, 3).map((f) => `${root}/${f.path} (${n(f.bytes)} bytes)`);
      found.push(`dossier cap: ${root}/'s files come to ${n(total)} bytes (max ${n(maxTreeBytes)}); the largest: ${largest.join(', ')}`);
    }
    const index = files.find((f) => f.path === 'index.html');
    if (directories.includes('index.html')) found.push(`dossier: ${root}/index.html is a directory, not the page`);
    else if (index === undefined) found.push(`dossier: ${root}/index.html is missing (the page a browser opens, at ${root}/'s root)`);
    else if (index.bytes > INDEX_HTML_MAX_BYTES) found.push(`dossier cap: ${root}/index.html is ${n(index.bytes)} bytes (max ${n(INDEX_HTML_MAX_BYTES)})`);
  }

  // screenshots/: its plain files whose names do not start with '.', in name order, as buildDossier reads them.
  const shotsDir = join(dir, 'screenshots');
  const maxShots = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  if (!isDirectory(shotsDir)) found.push('dossier: screenshots/ is missing or not a directory (it holds your PNG or JPEG screenshots, the first by name the cover)');
  else {
    const shots = listing(shotsDir, 'screenshots/')
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
    if (shots.length === 0) found.push('dossier: screenshots/ holds no image (the first by name is the cover)');
    if (shots.length > maxShots) found.push(`dossier cap: screenshots/ has ${n(shots.length)} files (max ${n(maxShots)}): ${shots.join(', ')}`);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const name of shots) {
      const path = join(shotsDir, name);
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) found.push(`dossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
      const bytes = lstatSync(path).size;
      if (bytes > maxShotBytes) found.push(`dossier cap: screenshots/${name} is ${n(bytes)} bytes (max ${n(maxShotBytes)})`);
      const head = Buffer.alloc(8);
      const fd = openSync(path, 'r');
      try {
        readSync(fd, head, 0, 8, 0);
      } finally {
        closeSync(fd);
      }
      if (!head.equals(png) && !(head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)) {
        found.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG (screenshots/ holds only the images: keep a file such as shots.json beside it)`);
      }
    }
  }
  return found;
}

/** What main.ts prints on stderr when buildDossier refuses: every refusal dossierRefusals finds, then buildDossier's own words. */
function refusalReport(dir: string, root: 'game' | 'app', caps: DossierCaps, err: Error): string {
  let found: string[] = [];
  try {
    found = dossierRefusals(dir, root, caps);
  } catch {
    // A file that went away mid-walk: buildDossier's own words below still name what it refused.
  }
  if (found.length === 0) return `main.ts: no dossier.json written: ${err.message}`;
  return [
    `main.ts: no dossier.json written: buildDossier refuses this entry (${found.length === 1 ? '1 reason' : `${found.length} reasons`}):`,
    ...found.map((line) => `  ${line}`),
    `(buildDossier stopped at the first it met: ${err.message})`,
  ].join('\n');
}
