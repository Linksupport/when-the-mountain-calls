# When the Mountain Calls — design notes

An original ASCII roguelike with no build step, no network and no external art. Open
`game/index.html` in desktop Chrome and it plays offline; every glyph on the mountain is drawn by
the game's own code (the in-game credit line says so). Nine linked regions, one seeded calling, and
a pass that is never quite the same on the way back.

## The mountain

The seed (`?seed=N`, or a random one shown in the panel and on the title card) grows a 3×3
arrangement of nine named regions on one big ASCII map, roughly 72×30 glyphs, joined by passes:

```
Trailhead   Pine Hollow   Scree Slope
Mist Ford   Old Shrine    Wolf Den
High Ledge  Ice Gate      Summit
```

The panel's region list marks where you stand (`@`), where you have been (`[x]`), and — after the
storm — which regions it has touched (`!`). The map is a canvas: colored glyphs per terrain and
entity, with a vignette and a dark glow so it reads at a glance when the screenshot is shrunk.

## The calling

Every seed carves exactly one of three quests into the inscription stone at the Trailhead, and the
stone never lies. The clue always names the quest, the region holding the goal, and the gear that
gates the way:

- **Recover the relic** — lift the relic from the shrine at the Summit and carry it back to the
  Trailhead. Picking it up is what changes the mountain.
- **Break the curse** — reach the Old Shrine with the gear the clue names and perform the rite.
- **Drive out the beast** — find the named beast in its den, survive its telegraphs, and end its
  rule. Some seeds put the den at Wolf Den, others at the Summit.

The quest panel stays visible for the whole run: name, one-line description, and the clue.

## Gear gates danger

Gear sits in regions, four pieces at most, so what you carry is a decision:

| gear | opens |
| --- | --- |
| rope | crossing scree and ledge gaps that otherwise refuse you |
| lantern | dark regions; without it vision shrinks to one tile and something worse waits |
| iron spikes | the ice at Ice Gate, and the climb above it |
| warm cloak | the Summit cold, which otherwise drains HP each turn |
| silver bell / herb bundle / sun mirror | the rite for a cursed seed, per the clue |

Hazards are drawn as their own glyphs with warnings, and trying them without the gear is never
silent: the log names the piece you need. `G` lifts gear underfoot, `,` sets a piece down — you
cannot hold five things, so the loadout is a decision, not a checklist.

## Beasts and the tactical turn

Wolves, goats and wraiths live on the mountain and move on your turns. Bumping one attacks it;
each beast declares its next move so you can read it first (`!` plus an intent line in the panel:
"lunges next turn", "guards", "flees, wounded"). Because the lunge resolves next turn, stepping
aside, backing into a narrow pass, spending a herb bundle (`H`), or throwing a stone (`T`) to pull
it off your trail all really change how the fight ends. Scree slows beasts; water and walls stop
some kinds; a narrow pass fits only one body beside you. HP and stamina show in the panel; `Shift`
sprints, `.` rests to recover slowly (and lets beasts close), so every ordinary encounter is a
choice rather than a dice roll you watch.

## The changed return

The moment the objective is taken or done, the storm rolls in. Vision shrinks, the pass behind you
changes — fallen rock blocks a corridor, the ford floods, an alternate route opens — new beasts
wake, and the region list takes on storm marks. The log announces it. The goal is now simply to
get back to the Trailhead alive. `?shot=return` shows this state directly: the blocked flood or
rockfall in view, the objective carried or the rite done.

## Death ends the run

Dying — or winning — ends the run with an outcome card over the dimmed map: seed, quest, turns,
regions visited, gear carried, cause of death or the victory line, and a score. `R` starts fresh
with a new seed; `Enter` replays the same seed. The title card explains the three quests and the
controls before the first step.

## Controls

| key | does |
| --- | --- |
| arrows / `WASD` / `hjkl` | move, or bump a beast to strike it |
| `Shift` + move | sprint (spends stamina) |
| `.` | wait one turn, recovering a little |
| `G` | pick up gear underfoot |
| `,` | drop a carried piece |
| `T` | throw a stone to distract beasts |
| `H` | spend a herb bundle to make beasts recoil |
| `M` | mute or unmute sound |
| `R` / `Enter` | on the outcome card: new seed / same seed |

## Screenshot modes

All shot modes are deterministic and take no input:

- `?shot=play&seed=7` — mid-run: `@` in a middle region, quest and clue in the panel, gear carried,
  and a beast telegraphing an encounter (`!`).
- `?shot=return&seed=7` — the storm-changed pass on the way back: blocked or flooded way visible,
  objective carried.
- `?shot=end&seed=7` — the outcome screen (a victory or a death report) over a dimmed map.

## Files

- `game/index.html` — the page: canvas, side panel, footer, title and outcome overlay.
- `game/style.css` — the whole look, system monospace only, no external fonts or images.
- `game/src/world.js` — seeded generation, nine regions, passes, quest, clue and gear placement.
- `game/src/beasts.js` — beast kinds, telegraphed intents, the herd's turn.
- `game/src/render.js` — the glyph map on canvas and the side-panel painting.
- `game/src/audio.js` — WebAudio bleeps made from oscillators and generated noise, no samples.
- `game/src/game.js` — state, turns, input, hazards, storm, shot modes, outcome.
- `main.ts` — copies `game/` and `screenshots/` beside the entry into the output directory and
  writes `dossier.json` with the shared dossier builder.

Nothing in the game reaches the network: no `http`/`https` references, no assets, no fonts. Sound
is synthesized on first input; if WebAudio is unavailable the game simply plays silent.
