// world.js — seeded generation: the nine-region mountain, the seed's one quest, its true clue, and the gear that gates it.
//
// Contract (render.js / game.js / beasts.js rely on this shape):
//   import { createWorld, mulberry32, parseSeed, GEAR, GLYPHS } from './world.js';
//   const world = createWorld(7);
//   world.terrainAt(x,y) -> token ('trail','scree','narrow','water','ice','gap','wall','rock','tree','rubble','shrine','snow','mark','void','cliff')
//   world.blocked(x,y), world.inBounds(x,y), world.player {x,y}
//   world.regionAt(x,y) -> region {id,name,props,visited,...} | null; world.markVisitedAt(x,y)
//   world.items[], world.itemAt(x,y), world.take(item) — gear placement + relic
//   world.tileEffect(x,y,gearIds) -> {enter,slow,damage,need,msg} — hazard/gear gating
//   world.beastSpawns[] (initial), world.applyStorm() -> msgs (rocked pass, flooded ford, world.stormSpawns[])
//   world.quest {type,title,goalName,gearId,gearName,clue,objective,...} — always accurate for the seed.

import { beastName } from './beasts.js';

export const GEAR = {
  rope:    { name: 'braided rope',  glyph: '~', color: '#b5925a', desc: 'bridges gaps' },
  lantern: { name: 'storm lantern', glyph: '(', color: '#e8c35a', desc: 'holds back the dark' },
  spikes:  { name: 'iron spikes',   glyph: '^', color: '#9fb4c9', desc: 'grips bare ice' },
  cloak:   { name: 'goosecloak',    glyph: '&', color: '#d77b4a', desc: 'keeps summit cold out' },
  bell:    { name: 'silver bell',   glyph: '*', color: '#cfd8ff', desc: 'one clear, clean note' },
  herbs:   { name: 'herb bundle',   glyph: '%', color: '#7fae6a', desc: 'bitter, warding reek' },
  mirror:  { name: 'sun mirror',    glyph: '*', color: '#ffd76e', desc: 'catches any light' },
  stones:  { name: 'stone cache',   glyph: 'o', color: '#a8a29a', desc: 'throwing stones' },
};

export const GLYPHS = {
  wall: '#', void: ' ', cliff: 'n', rock: '#', tree: 'T', trail: '.', snow: '.',
  scree: '`', gravel: ':', rubble: '%', narrow: '-', water: '~', ice: '=',
  gap: '_', shrine: '*', mark: '?',
};

const SOLID = new Set(['wall', 'void', 'cliff', 'rock', 'tree', 'gap']);

const REGION_DEFS = [
  ['trailhead', 'Trailhead',  0, 0, {}],
  ['pine',      'Pine Hollow', 1, 0, {}],
  ['scree',     'Scree Slope', 2, 0, {}],
  ['ford',      'Mist Ford',  0, 1, { dark: true }],
  ['shrine',    'Old Shrine', 1, 1, { dark: true }],
  ['den',       'Wolf Den',   2, 1, { dark: true }],
  ['ledge',     'High Ledge', 0, 2, {}],
  ['ice',       'Ice Gate',   1, 2, {}],
  ['summit',    'Summit',     2, 2, { cold: true }],
];

const QUESTS = {
  relic: {
    type: 'relic', title: 'Recover the relic', goal: 'summit', gearId: 'mirror',
    relic: { kind: 'relic', name: 'the Amberglass', glyph: '"', color: '#ffd76e', desc: 'warm as a coal' },
    objective: 'Take the Amberglass from the Summit shrine; carry it back to Trailhead.',
  },
  curse: {
    type: 'curse', title: 'Break the curse', goal: 'shrine', gearId: 'bell',
    objective: 'Ring the silver bell at the Old Shrine rite-stone.',
  },
  beast: {
    type: 'beast', title: 'Drive out the beast', goal: 'den', gearId: 'herbs',
    objective: 'Turn the herb bundle on the beast in the Wolf Den to drive it out.',
  },
};

export function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function parseSeed(search) {
  const m = /[?&]seed=(\d+)/.exec(String(search || ''));
  return m ? (Number(m[1]) >>> 0) : ((Math.random() * 1e9) | 0);
}

export function createWorld(seed) {
  const rng = mulberry32(seed);
  const ri = (a, b) => a + Math.floor(rng() * (b - a + 1));
  const pick = (list) => list[Math.floor(rng() * list.length)];

  const W = 72, H = 30, CW = 24, CH = 10;
  const terrain = Array.from({ length: H }, () => Array(W).fill('wall'));

  const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < W && y < H) terrain[y][x] = v; };
  const get = (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? terrain[y][x] : 'void');
  const rect = (x, y, w, h, v) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(x + i, y + j, v); };

  const regions = REGION_DEFS.map(([id, name, gx, gy, props]) => {
    const x0 = gx * CW + 2, y0 = gy * CH + 2;
    const w = CW - 6 + ri(0, 2), h = CH - 5 + ri(0, 2);
    return { id, name, gx, gy, x0, y0, w, h, props, visited: false, storm: false };
  });
  const byId = Object.fromEntries(regions.map((r) => [r.id, r]));
  const center = (r) => ({ x: r.x0 + (r.w >> 1), y: r.y0 + (r.h >> 1) });

  for (const r of regions) rect(r.x0, r.y0, r.w, r.h, 'trail');

  // Region texture first; passes are carved after, so no decoration can ever seal the mountain.
  const corridors = [];
  const carve = (points) => { const tiles = []; for (const [x, y] of points) { set(x, y, 'narrow'); tiles.push([x, y]); } return tiles; };
  const lPath = (ax, ay, bx, by) => {
    const pts = []; const x = ax, y = ay;
    const sx = Math.sign(bx - ax), sy = Math.sign(by - ay);
    for (let i = ax; i !== bx; i += sx) pts.push([i, ay]);
    pts.push([bx, ay]);
    for (let j = ay; j !== by; j += sy) pts.push([bx, j]);
    pts.push([bx, by]);
    return pts;
  };
  const link = (a, b, tiles) => corridors.push({ a: a.id, b: b.id, tiles });
  for (const r of regions) {
    const c = center(r);
    const right = regions.find((o) => o.gx === r.gx + 1 && o.gy === r.gy);
    if (right) { const rc = center(right); link(r, right, carve(lPath(r.x0 + r.w - 1, c.y, right.x0, rc.y))); }
    const down = regions.find((o) => o.gx === r.gx && o.gy === r.gy + 1);
    if (down) { const dc = center(down); link(r, down, carve(lPath(c.x, r.y0 + r.h - 1, dc.x, down.y0))); }
  }

  // Region texture (passes carved above stay 'narrow' and never get re-textured).
  const each = (r, fn) => { for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) fn(r.x0 + i, r.y0 + j, terrain[r.y0 + j][r.x0 + i]); };
  const cluster = (r, v, n) => { for (let k = 0; k < n; k++) { const x = r.x0 + 2 + ri(0, r.w - 4), y = r.y0 + 1 + ri(0, r.h - 2); set(x, y, v); set(x + 1, y, v); set(x, y + 1, v); } };
  each(byId.pine, (x, y, t) => { if (t === 'trail' && rng() < 0.12) set(x, y, 'tree'); });
  each(byId.scree, (x, y, t) => { if (t === 'trail' && rng() < 0.6) set(x, y, 'scree'); });
  cluster(byId.scree, 'gap', 3);
  { const r = byId.ford; for (let i = 0; i < r.w; i++) { set(r.x0 + i, r.y0 + 1, 'water'); if (rng() < 0.8) set(r.x0 + i, r.y0 + 2, 'water'); } }
  each(byId.shrine, (x, y, t) => { if (t === 'trail' && rng() < 0.15) set(x, y, 'rubble'); });
  each(byId.den, (x, y, t) => { if (t === 'trail' && rng() < 0.2) set(x, y, 'rubble'); });
  each(byId.ledge, (x, y, t) => { if (t === 'trail' && rng() < 0.7) set(x, y, 'narrow'); });
  cluster(byId.ledge, 'gap', 3);
  each(byId.ice, (x, y, t) => { if (t === 'trail' && rng() < 0.75) set(x, y, 'ice'); });
  each(byId.summit, (x, y, t) => { if (t === 'trail' && rng() < 0.5) set(x, y, 'snow'); });

  // Guarantee every region stays whole: a clear cross of trail through its center, re-cut after all texture.
  for (const r of regions) {
    const c = center(r);
    for (let i = 1; i < r.w - 1; i++) { const t = get(r.x0 + i, c.y); if (t !== 'water' && t !== 'narrow') set(r.x0 + i, c.y, 'trail'); }
    for (let j = 1; j < r.h - 1; j++) { const t = get(c.x, r.y0 + j); if (t !== 'water' && t !== 'narrow') set(c.x, r.y0 + j, 'trail'); }
  }
  set(center(byId.shrine).x, center(byId.shrine).y, 'shrine');
  set(center(byId.summit).x, center(byId.summit).y, 'shrine');

  // The seed's one quest, always truthful.
  const q = QUESTS[pick(['relic', 'curse', 'beast'])];
  const bossName = q.type === 'beast' ? beastName(rng, 'wolf') : null;
  const quest = {
    type: q.type, title: q.title,
    goal: q.goal, goalName: byId[q.goal].name,
    gearId: q.gearId, gearName: GEAR[q.gearId].name,
    objective: q.objective,
    boss: bossName ? { kind: 'wolf', name: bossName, region: 'den' } : null,
    relic: q.relic ?? null,
    clue:
      q.type === 'relic'
        ? `Waystone, cut deep: "The Amberglass sleeps in the shrine on the Summit; no hand lifts it without a mirror to catch the sun. Bear it home to the Trailhead."`
        : q.type === 'curse'
          ? `Waystone, cut deep: "A curse knits the mist to the Old Shrine. A silver bell's one clear note, rung at the rite-stone, unpicks it."`
          : `Waystone, cut deep: "${bossName} dens in the Wolf Den. A herb bundle's bitter reek will drive the beast off the mountain."`,
  };

  // Player + clue waystone at the start.
  const start = center(byId.trailhead);
  const player = { x: start.x, y: start.y };
  const clue = { x: start.x + 2, y: start.y, glyph: '?', color: '#e8e3d5', text: quest.clue };
  set(clue.x, clue.y, 'mark');

  // Reachability from the start, for honest item/beast placement.
  const flood = () => {
    const seen = new Set([`${player.x},${player.y}`]);
    const q = [[player.x, player.y]];
    while (q.length) {
      const [x, y] = q.pop();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, k = `${nx},${ny}`;
        if (!seen.has(k) && inBounds(nx, ny) && !SOLID.has(get(nx, ny))) { seen.add(k); q.push([nx, ny]); }
      }
    }
    return seen;
  };
  const reach = (() => { const inB = (x, y) => x >= 0 && y >= 0 && x < W && y < H; const seen = new Set([`${player.x},${player.y}`]); const q = [[player.x, player.y]]; while (q.length) { const [x, y] = q.pop(); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy, k = `${nx},${ny}`; if (!seen.has(k) && inB(nx, ny) && !SOLID.has(get(nx, ny))) { seen.add(k); q.push([nx, ny]); } } } return seen; })();

  // Gear placement: the gating kit is always findable before the goal; carry limit 4 makes the loadout a choice.
  const items = [];
  let iid = 0;
  const floorIn = (rid, ok = new Set(['trail', 'snow', 'narrow', 'scree', 'gravel', 'ice'])) => {
    const r = byId[rid];
    for (let t = 0; t < 99; t++) {
      const x = r.x0 + ri(0, r.w - 1), y = r.y0 + ri(0, r.h - 1);
      if (ok.has(terrain[y][x]) && reach.has(x + ',' + y) && !items.some((it) => it.x === x && it.y === y) && !(x === player.x && y === player.y)) return { x, y };
    }
    return center(r);
  };
  const place = (kind, rid) => {
    const g = GEAR[kind], at = floorIn(rid);
    items.push({ id: `i${++iid}`, kind, name: g.name, glyph: g.glyph, color: g.color, desc: g.desc, x: at.x, y: at.y });
  };
  place('rope', 'pine'); place('lantern', 'pine');
  place('spikes', 'ledge'); place('cloak', 'ice');
  place(quest.gearId, quest.type === 'relic' ? 'ice' : quest.type === 'curse' ? 'ford' : 'pine');
  place('stones', 'trailhead'); place('stones', 'shrine'); place('stones', 'ledge');
  if (quest.relic) { const s = center(byId.summit); items.push({ id: `i${++iid}`, kind: 'relic', name: quest.relic.name, glyph: quest.relic.glyph, color: quest.relic.color, desc: quest.relic.desc, x: s.x, y: s.y, quest: true }); }
  items[items.length - 1].quest = true; // the quest gear itself

  // Beasts: asleep until near, except one early wolf whose telegraph teaches the game.
  const beastSpawns = [];
  const spawn = (kind, rid, awake, opts = {}) => { const at = floorIn(rid); beastSpawns.push({ kind, x: at.x, y: at.y, awake, ...opts }); };
  spawn('wolf', 'pine', true);
  spawn('wolf', 'den', false);
  spawn('wolf', 'den', false);
  spawn('wraith', 'shrine', false);
  spawn('wraith', 'ford', false);
  spawn('goat', 'ledge', false);
  spawn('goat', 'ice', false);
  spawn('wraith', 'summit', false);
  if (quest.boss) { const at = center(byId.den); beastSpawns.push({ kind: 'wolf', x: at.x, y: at.y, awake: false, boss: true, name: quest.boss.name, hp: 10 }); }

  const inBounds = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
  const terrainAt = (x, y) => get(x, y);
  const blocked = (x, y) => SOLID.has(get(x, y));
  const regionAt = (x, y) => regions.find((r) => x >= r.x0 && x < r.x0 + r.w && y >= r.y0 && y < r.y0 + r.h) ?? null;
  const itemAt = (x, y) => items.find((it) => it.x === x && it.y === y) ?? null;

  byId.trailhead.visited = true;

  const world = {
    seed, width: W, height: H, terrain, regions, byId,
    player, clue, quest, items, beastSpawns,
    storm: false, stormSpawns: [], stormMessages: [],
    shrines: { summit: center(byId.summit), shrine: center(byId.shrine) },
    inBounds, terrainAt, blocked, regionAt, itemAt,
    isWalkable: (x, y) => !blocked(x, y),

    markVisitedAt(x, y) { const r = regionAt(x, y); if (r) r.visited = true; return r; },

    take(item) { const i = items.indexOf(item); if (i >= 0) items.splice(i, 1); },
    drop(kind, x, y) { const g = GEAR[kind]; items.push({ id: `i${++iid}`, kind, name: g.name, glyph: g.glyph, color: g.color, desc: g.desc, x, y }); },

    /** Gear-gated hazards: trying without the kit blocks or hurts, and says exactly what is needed. */
    tileEffect(x, y, gear) {
      const t = get(x, y);
      if (t === 'gap') return gear.has('rope')
        ? { enter: true, slow: 1, msg: 'Rope out — you bridge the gap.' }
        : { enter: false, need: 'rope', msg: 'A gap yawns: braided rope would bridge it.' };
      if (t === 'ice') return gear.has('spikes')
        ? { enter: true, msg: 'Iron spikes bite the glare-ice.' }
        : { enter: true, damage: 1, need: 'spikes', msg: 'You skid on bare ice — iron spikes would grip.' };
      if (t === 'water') return { enter: true, slow: 1, msg: 'You wade the cold water.' };
      if (t === 'rubble') return { enter: true, slow: 1, msg: 'Loose rubble shifts underfoot.' };
      return { enter: true };
    },

    /** The changed return: rock seals a pass, the ford floods, new beasts wake, the storm marks every region. */
    applyStorm() {
      if (world.storm) return world.stormMessages;
      world.storm = true;
      const msgs = ['The sky slams shut — storm-wind screams down the pass.'];
      const pass = corridors.find((c) => (c.a === 'ford' && c.b === 'shrine') || (c.a === 'shrine' && c.b === 'ford'));
      if (pass) { for (const [x, y] of pass.tiles) if (terrain[y][x] !== 'shrine') set(x, y, 'rock'); msgs.push('Rockfall seals the Mist Ford–Old Shrine pass; the long way round still holds.'); }
      const r = byId.ford;
      for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) {
        const x = r.x0 + i, y = r.y0 + j;
        if (terrain[y][x] === 'trail' && (get(x + 1, y) === 'water' || get(x - 1, y) === 'water' || get(x, y + 1) === 'water' || get(x, y - 1) === 'water') && rng() < 0.75) set(x, y, 'water');
      }
      msgs.push('The ford has flooded bank to bank — wade it, cold to the bone.');
      for (const reg of regions) reg.storm = true;
      world.stormSpawns = [
        { kind: 'wraith', ...floorIn('shrine', new Set(['trail', 'rubble'])) },
        { kind: 'wolf', ...floorIn('pine') },
        { kind: 'wraith', ...floorIn('scree', new Set(['scree'])) },
      ];
      msgs.push('New shapes move in the storm: something at the shrine, something on the scree.');
      world.stormMessages = msgs;
      return msgs;
    },
  };

  return world;
}

export default createWorld;
