// beasts.js — the mountain's beasts: three kinds, their telegraphed intents, and the herd's turn.
//
// Cross-file contract (world.js and game.js rely on this shape):
//
//   import { createHerd, BEAST_KINDS, INTENTS } from './beasts.js';
//
//   const herd = createHerd({ rng, diagonal });          // rng: () => [0,1); diagonal: 8-way when true
//   herd.spawn('wolf', x, y, { boss: true, name, hp });   // -> beast
//   herd.wake('goat', x, y);                              // storm: a beast that starts awake and hunting
//   herd.at(x, y);                                        // -> living beast or null
//   herd.monsterTurn(world);                              // -> events[]  (execute declared, then re-declare)
//   herd.hurt(beast, 4);                                  // player bump/stone: -> { killed, hp }
//   herd.distract(x, y, 2, 2);                            // thrown stone: -> how many beasts were drawn off
//   herd.frighten(x, y, 2);                               // herb bundle: -> how many beasts recoil
//   herd.intentLine(beast);                               // -> "lunges next turn" for the intent line
//
//   world = {
//     player: { x, y },
//     blocked(x, y): boolean,            // optional
//     isWalkable(x, y, beast): boolean,  // optional, stricter than blocked
//     terrainAt(x, y): string,           // optional: 'trail' by default; 'scree', 'narrow', 'water', 'wall' matter
//     inBounds(x, y): boolean,           // optional
//   }
//
// A beast's declared intent is what it will do on the *next* monster turn. It is declared at the
// end of a turn so the player reads it ("lunges next turn") and can step aside, spend a herb, or
// put a narrow pass between them before it resolves. A lunge lands only if the player is still
// adjacent when it resolves, so every attack is avoidable — or at least survivable — with a read.
//
// No DOM, no imports, no randomness beyond the rng handed in: beasts.js is deterministic per seed.

/** The intents a beast can declare. `!` in the renderer marks a lunge. */
export const INTENTS = Object.freeze({
  STALK: 'stalk',
  LUNGE: 'lunge',
  GUARD: 'guard',
  FLEE: 'flee',
  DISTRACTED: 'distracted',
  SLOWED: 'slowed',
  STUCK: 'stuck',
});

/** Terrain tokens herds understand. Anything else is plain ground. */
const SCREE = new Set(['scree', 'shale', 'gravel', 'rubble']);
const NARROW = new Set(['narrow', 'pass', 'gate', 'chokepoint', 'ledge']);
const HARD = new Set(['wall', 'void', 'cliff', 'rock']);

/**
 * The three beast kinds. `hp` and `damage` are [min, max] rolled per spawn and per blow.
 * `avoid` names terrain the kind cannot enter; `slowOn` names terrain that costs it a turn;
 * `flees` is the wound fraction below which it runs; `sight` bounds how far it will path.
 */
export const BEAST_KINDS = Object.freeze({
  wolf: {
    id: 'wolf',
    noun: 'wolf',
    plural: 'wolves',
    glyph: 'w',
    bossGlyph: 'W',
    color: '#c9d7de',
    hp: [4, 6],
    damage: [2, 3],
    sight: 9,
    flees: 0.2,
    avoid: ['water', 'wall', 'void', 'cliff', 'rock', 'gap'],
    slowOn: ['scree', 'shale', 'gravel', 'rubble'],
    names: ['Greyfen', 'Marrow', 'Sleet', 'Hollow', 'Rime', 'Ashfell', 'Longshadow', 'Quarry'],
  },
  goat: {
    id: 'goat',
    noun: 'goat',
    plural: 'goats',
    glyph: 'g',
    bossGlyph: 'G',
    color: '#d8c08a',
    hp: [5, 8],
    damage: [2, 4],
    sight: 6,
    flees: 0.34,
    avoid: ['water', 'wall', 'void', 'cliff', 'rock'],
    slowOn: [],
    names: ['Bristlehorn', 'Old Cairn', 'Stoneback', 'Nettlebeard', 'Kettle', 'Bramble'],
  },
  wraith: {
    id: 'wraith',
    noun: 'wraith',
    plural: 'wraiths',
    glyph: 'z',
    bossGlyph: 'Z',
    color: '#a9b7e8',
    hp: [3, 5],
    damage: [2, 4],
    sight: 11,
    flees: 0,
    avoid: ['wall', 'void', 'cliff', 'rock'],
    slowOn: [],
    names: ['Pale Lantern', 'Cold Vigil', 'The Unnamed', 'Hush', 'Wick', 'Ninefold'],
  },
});

/** Every way a caller might spell a kind. */
const ALIASES = {
  wolf: 'wolf',
  wolves: 'wolf',
  goat: 'goat',
  goats: 'goat',
  wraith: 'wraith',
  wraiths: 'wraith',
  beast: 'wolf',
};

/** Resolve a caller's kind name, or throw with a useful list. */
function kindOf(name) {
  const id = typeof name === 'string' ? ALIASES[name.trim().toLowerCase()] : undefined;
  const kind = id === undefined ? undefined : BEAST_KINDS[id];
  if (kind === undefined) {
    throw new TypeError(`beasts: unknown kind ${JSON.stringify(name)}; use ${Object.keys(BEAST_KINDS).join(', ')}`);
  }
  return kind;
}

/** An integer in [a, b] from rng. */
function roll(rng, a, b) {
  return a + Math.floor(rng() * (b - a + 1));
}

/** One of a list, from rng. */
function pick(rng, list) {
  return list[Math.floor(rng() * list.length) % list.length];
}

/** A name for the kind, never the same as one already carried. */
export function beastName(rng, kindName, taken = []) {
  const kind = kindOf(kindName);
  const free = kind.names.filter((name) => !taken.includes(name));
  if (free.length > 0) return pick(rng, free);
  return `${pick(rng, kind.names)} ${roll(rng, 2, 9)}`;
}

const key = (x, y) => `${x},${y}`;

function chebyshev(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** A beast's display name: "Greyfen the wolf", or the whole title for a boss. */
export function beastLabel(beast) {
  if (beast === null || beast === undefined) return 'a beast';
  if (beast.boss) return beast.name;
  return `${beast.name} the ${beast.kindDef.noun}`;
}

/** What a beast is about to do, for the panel's intent line. */
export function intentText(beast) {
  const kind = beast.kindDef;
  switch (beast.intent) {
    case INTENTS.LUNGE:
      return 'lunges next turn';
    case INTENTS.STALK:
      return 'stalks you';
    case INTENTS.GUARD:
      return beast.hp < beast.maxHp ? 'guards, licking its wounds' : 'guards, watching';
    case INTENTS.FLEE:
      return 'flees, wounded';
    case INTENTS.DISTRACTED:
      return 'drawn off by the stone';
    case INTENTS.SLOWED:
      return 'picks through the scree';
    case INTENTS.STUCK:
      return 'cannot find a way through';
    default:
      return `watches (${kind.noun})`;
  }
}

/**
 * A herd of beasts. One herd holds every beast on the mountain; game.js keeps the reference and
 * drives it once per player turn. Dead beasts stay in `.beasts` with alive=false until purged, so
 * a renderer can fade them out over one frame.
 */
export function createHerd(options = {}) {
  const rng = typeof options.rng === 'function' ? options.rng : Math.random;
  const diagonal = options.diagonal !== false;
  const beasts = [];
  let serial = 0;

  const steps = diagonal
    ? [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
    : [[0, -1], [-1, 0], [1, 0], [0, 1]];

  const distance = (a, b) => (diagonal ? chebyshev(a, b) : manhattan(a, b));
  const adjacent = (beast, target) => distance(beast, target) <= 1 && !(beast.x === target.x && beast.y === target.y);

  /** Terrain at a tile, from whichever query the world offers. */
  function terrainOf(world, x, y) {
    if (typeof world.terrainAt === 'function') return String(world.terrainAt(x, y) ?? 'trail');
    const grid = world.terrain;
    if (Array.isArray(grid) && Array.isArray(grid[y])) return String(grid[y][x] ?? 'trail');
    return 'trail';
  }

  /** Whether the tile holds a living beast other than `except`. */
  function taken(x, y, except = null) {
    for (const other of beasts) {
      if (other !== except && other.alive && other.x === x && other.y === y) return other;
    }
    return null;
  }

  /**
   * Whether a beast may stand on a tile: bounds, the world's own test, its kind's terrain, and the
   * chokepoint rule (a narrow tile fits only one beast beside the player, so a held pass holds).
   */
  function walkable(world, beast, x, y) {
    if (typeof world.inBounds === 'function' && !world.inBounds(x, y)) return false;
    if (typeof world.isWalkable === 'function' && !world.isWalkable(x, y, beast)) return false;
    if (world.blocked && world.blocked(x, y)) return false;
    const terrain = terrainOf(world, x, y);
    if (HARD.has(terrain) && !beast.kindDef.avoid.includes(terrain)) {
      // A kind that does not avoid a hard tile still cannot walk a wall.
      if (terrain === 'wall' || terrain === 'void') return false;
    }
    if (beast.kindDef.avoid.includes(terrain)) return false;
    if (taken(x, y, beast) !== null) return false;
    if (NARROW.has(terrain) && world.player !== undefined) {
      const besideThePlayer = distance({ x, y }, world.player) <= 1;
      const alreadyThere = beasts.some((other) => other !== beast && other.alive && distance(other, world.player) <= 1);
      if (besideThePlayer && alreadyThere) return false;
    }
    return true;
  }

  /** Breadth-first one step toward a target tile, avoiding beasts and blocked ground; null when boxed in. */
  function firstStepToward(world, beast, target, sight) {
    const seen = new Set([key(beast.x, beast.y)]);
    const queue = [{ x: beast.x, y: beast.y, first: null }];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      if (Math.abs(cur.x - beast.x) > sight || Math.abs(cur.y - beast.y) > sight) continue;
      if (cur.x === target.x && cur.y === target.y) return cur.first;
      for (const [dx, dy] of steps) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        const k = key(nx, ny);
        if (seen.has(k)) continue;
        seen.add(k);
        const first = cur.first ?? { x: nx, y: ny };
        if (nx === target.x && ny === target.y) {
          queue.push({ x: nx, y: ny, first });
          continue;
        }
        if (taken(nx, ny, beast) !== null) continue;
        if (!walkable(world, beast, nx, ny)) continue;
        queue.push({ x: nx, y: ny, first });
      }
    }
    return null;
  }

  /** The neighbour that puts the most ground between beast and threat, or null. */
  function stepAway(world, beast, threat) {
    let best = null;
    let bestDistance = distance(beast, threat);
    for (const [dx, dy] of steps) {
      const nx = beast.x + dx;
      const ny = beast.y + dy;
      if (!walkable(world, beast, nx, ny)) continue;
      if (nx === threat.x && ny === threat.y) continue;
      const d = distance({ x: nx, y: ny }, threat);
      if (d > bestDistance) {
        bestDistance = d;
        best = { x: nx, y: ny };
      }
    }
    return best;
  }

  /** The neighbour that puts the least ground between beast and quarry, or null. */
  function stepToward(world, beast, quarry, sight) {
    return firstStepToward(world, beast, quarry, sight);
  }

  function move(beast, to, events) {
    const from = { x: beast.x, y: beast.y };
    beast.x = to.x;
    beast.y = to.y;
    beast.lastMove = { from, to };
    if (SCREE.has(terrainOf(beast.world ?? {}, to.x, to.y))) beast.slowed = 1;
    events.push({
      type: 'move',
      beast,
      from,
      to: { x: to.x, y: to.y },
      text: `${beastLabel(beast)} pads to ${to.x},${to.y}.`,
    });
  }

  /** Roll and apply a blow, without touching player state: game.js reads event.damage. */
  function strike(beast, target, events) {
    if (!adjacent(beast, target)) {
      events.push({
        type: 'miss',
        beast,
        text: `${beastLabel(beast)} lunges into empty air.`,
      });
      return;
    }
    const damage = roll(rng, beast.kindDef.damage[0], beast.kindDef.damage[1]);
    events.push({
      type: 'attack',
      beast,
      damage,
      text: `${beastLabel(beast)} lunges — ${damage} damage.`,
    });
  }

  /** Run the intent declared last turn. */
  function execute(beast, world, events) {
    const player = world.player;
    if (player === undefined) {
      beast.intent = INTENTS.GUARD;
      return;
    }
    beast.world = world;

    if (beast.slowed > 0) {
      beast.slowed = 0;
      events.push({
        type: 'slowed',
        beast,
        text: `${beastLabel(beast)} picks its way across the scree.`,
      });
      return;
    }

    if (beast.distracted > 0) {
      beast.distracted -= 1;
      const wander = stepAway(world, beast, player);
      if (wander !== null) move(beast, wander, events);
      events.push({
        type: 'distracted',
        beast,
        text: `${beastLabel(beast)} turns toward the clatter of the stone.`,
      });
      return;
    }

    if (beast.fleeTurns > 0) {
      beast.fleeTurns -= 1;
      const away = stepAway(world, beast, player);
      if (away !== null) move(beast, away, events);
      events.push({
        type: 'flee',
        beast,
        text: `${beastLabel(beast)} recoils from the herb's reek.`,
      });
      return;
    }

    switch (beast.intent) {
      case INTENTS.LUNGE: {
        strike(beast, player, events);
        return;
      }
      case INTENTS.FLEE: {
        const away = stepAway(world, beast, player);
        if (away !== null) {
          move(beast, away, events);
          events.push({
            type: 'flee',
            beast,
            text: `${beastLabel(beast)} flees, hurt and wary.`,
          });
        } else {
          beast.intent = INTENTS.GUARD;
          events.push({
            type: 'guard',
            beast,
            text: `${beastLabel(beast)} is cornered and turns to fight.`,
          });
        }
        return;
      }
      case INTENTS.GUARD: {
        let healed = 0;
        if (beast.hp < beast.maxHp) {
          healed = 1;
          beast.hp = Math.min(beast.maxHp, beast.hp + 1);
        }
        events.push({
          type: 'guard',
          beast,
          heal: healed,
          text:
            healed > 0
              ? `${beastLabel(beast)} guards and recovers its wind.`
              : `${beastLabel(beast)} guards, watching for an opening.`,
        });
        return;
      }
      case INTENTS.STALK:
      case INTENTS.STUCK:
      default: {
        const step = stepToward(world, beast, player, beast.kindDef.sight);
        if (step === null) {
          events.push({
            type: 'stuck',
            beast,
            text: `${beastLabel(beast)} cannot find a way through.`,
          });
          return;
        }
        if (step.x === player.x && step.y === player.y) return;
        move(beast, step, events);
        return;
      }
    }
  }

  /** Choose what the beast will do next turn, given where everything stands now. */
  function declare(beast, world) {
    const player = world.player;
    if (player === undefined) return INTENTS.GUARD;
    if (beast.slowed > 0) return INTENTS.SLOWED;
    if (beast.distracted > 0) return INTENTS.DISTRACTED;
    if (beast.fleeTurns > 0) return INTENTS.FLEE;
    if (beast.hp / beast.maxHp <= beast.kindDef.flees) return INTENTS.FLEE;
    if (adjacent(beast, player)) return INTENTS.LUNGE;
    if (distance(beast, player) <= beast.kindDef.sight) return INTENTS.STALK;
    return INTENTS.GUARD;
  }

  const herd = {
    beasts,
    diagonal,
    rng,

    /** Bring a beast onto the mountain. opts: { boss, name, hp, awake }. */
    spawn(kindName, x, y, opts = {}) {
      const kind = kindOf(kindName);
      const takenNames = beasts.map((b) => b.name);
      const name = opts.name ?? beastName(rng, kind.id, takenNames);
      const maxHp = Number.isFinite(opts.hp) ? Math.max(1, Math.round(opts.hp)) : roll(rng, kind.hp[0], kind.hp[1]);
      const boss = opts.boss === true;
      const beast = {
        id: `beast-${++serial}`,
        kind: kind.id,
        kindDef: kind,
        name,
        title: boss ? name : `${name} the ${kind.noun}`,
        glyph: boss ? kind.bossGlyph : kind.glyph,
        color: kind.color,
        x: Math.round(x),
        y: Math.round(y),
        hp: maxHp,
        maxHp,
        boss,
        alive: true,
        awake: opts.awake !== false,
        intent: opts.awake === false ? INTENTS.GUARD : INTENTS.STALK,
        slowed: 0,
        distracted: 0,
        fleeTurns: 0,
        lastMove: null,
        world: null,
        intentLine() {
          return intentText(this);
        },
      };
      beasts.push(beast);
      return beast;
    },

    /** A beast that the storm has woken: spawns hunting, and its first intent reads as such. */
    wake(kindName, x, y, opts = {}) {
      return herd.spawn(kindName, x, y, { ...opts, awake: true });
    },

    /** The living beast standing on a tile, or null. */
    at(x, y, options = {}) {
      for (const beast of beasts) {
        if (!beast.alive && options.includeDead !== true) continue;
        if (beast.x === x && beast.y === y) return beast;
      }
      return null;
    },

    /** The nearest living beast to a point within a radius, or null. */
    nearest(x, y, radius = Infinity) {
      let best = null;
      let bestDistance = radius;
      for (const beast of beasts) {
        if (!beast.alive) continue;
        const d = diagonal ? chebyshev({ x, y }, beast) : manhattan({ x, y }, beast);
        if (d <= bestDistance) {
          bestDistance = d;
          best = beast;
        }
      }
      return best;
    },

    /** Every living beast within a chebyshev radius. */
    around(x, y, radius = 1) {
      return beasts.filter((beast) => beast.alive && chebyshev({ x, y }, beast) <= radius);
    },

    /** Apply damage from the player (bump, stone, quest rite). */
    hurt(beast, amount) {
      if (beast === null || beast === undefined || !beast.alive) return { killed: false, hp: 0, damage: 0 };
      const damage = Math.max(0, Math.round(Number(amount) || 0));
      beast.hp -= damage;
      const killed = beast.hp <= 0;
      if (killed) {
        beast.hp = 0;
        beast.alive = false;
        beast.intent = INTENTS.STUCK;
      }
      return { killed, hp: beast.hp, damage };
    },

    /** A thrown stone: beasts near the landing point lose their read and wander for a while. */
    distract(x, y, radius = 2, turns = 2) {
      let affected = 0;
      for (const beast of herd.around(x, y, radius)) {
        beast.distracted = Math.max(beast.distracted, turns);
        beast.intent = INTENTS.DISTRACTED;
        beast.fleeTurns = 0;
        affected += 1;
      }
      return affected;
    },

    /** A spent herb bundle: beasts beside you recoil and lose a few turns. */
    frighten(x, y, radius = 2, turns = 2) {
      let affected = 0;
      for (const beast of herd.around(x, y, radius)) {
        beast.fleeTurns = Math.max(beast.fleeTurns, turns);
        beast.distracted = 0;
        beast.intent = INTENTS.FLEE;
        affected += 1;
      }
      return affected;
    },

    /**
     * The monster phase: resolve every declared intent against the world as it stands, then declare
     * the next intent from the new positions. Returns the events the player should hear and read.
     */
    monsterTurn(world) {
      const events = [];
      for (const beast of beasts) {
        if (!beast.alive) continue;
        execute(beast, world, events);
      }
      for (const beast of beasts) {
        if (!beast.alive) continue;
        beast.intent = declare(beast, world);
      }
      return events;
    },

    /** Re-declare intents without resolving any (used after the player acts out of turn, e.g. rest). */
    refreshIntents(world) {
      for (const beast of beasts) {
        if (!beast.alive) continue;
        beast.intent = declare(beast, world);
      }
    },

    /** A beast's intent, worded for the panel. */
    intentLine(beast) {
      return intentText(beast);
    },

    /** Every living beast with a lunge declared: the renderer marks these with "!". */
    lunging() {
      return beasts.filter((beast) => beast.alive && beast.intent === INTENTS.LUNGE);
    },

    /** Remove corpses, returning how many were cleared. */
    clearCorpses() {
      let removed = 0;
      for (let i = beasts.length - 1; i >= 0; i -= 1) {
        if (!beasts[i].alive) {
          beasts.splice(i, 1);
          removed += 1;
        }
      }
      return removed;
    },

    /** The quest beast, when the seed has one. */
    boss() {
      return beasts.find((beast) => beast.boss) ?? null;
    },

    /** Whether the quest beast has been driven out. */
    bossDown() {
      const boss = herd.boss();
      return boss !== null && !boss.alive;
    },

    /** Every living beast, for rendering and the legend. */
    living() {
      return beasts.filter((beast) => beast.alive);
    },
  };

  return herd;
}

export default createHerd;
