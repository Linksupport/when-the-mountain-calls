// render.js — painting: the 72x30 glyph map on canvas (glow, vignette, storm tint) and the side
// panels (quest+clue, bars, gear, regions, log, overlay). No game rules live here.

import { GLYPHS } from './world.js';
import { INTENTS, beastLabel, intentText } from './beasts.js';

const TERRAIN = {
  trail: '#96c3ae', snow: '#eaf2f6', scree: '#d4c7a4', gravel: '#afab96', rubble: '#9a8e78',
  narrow: '#e0c98e', water: '#aed0e4', ice: '#d9f4fb', gap: '#6a8091', wall: '#526156',
  cliff: '#3f5245', rock: '#7e6552', tree: '#8fbc8f', shrine: '#ffe06e', mark: '#f3ece0',
  void: '#0b1110',
};

const CW = 12, CH = 19, FONT = '15px ui-monospace, Menlo, Consolas, monospace';

function el(id) { return document.getElementById(id); }

export function createRenderer() {
  const canvas = el('map');
  const ctx = canvas.getContext('2d');
  const dom = {};
  for (const id of ['seed', 'region-name', 'region-progress', 'map-caption', 'turn', 'weather',
    'quest-title', 'quest-desc', 'clue', 'hp-bar', 'hp-text', 'sta-bar', 'sta-text', 'gear',
    'gear-count', 'regions', 'log', 'mute', 'overlay', 'overlay-title', 'overlay-body', 'overlay-hint']) {
    dom[id] = el(id);
  }

  const lit = (state, x, y) => typeof state.visible === 'function' ? state.visible(x, y) : true;
  const seen = (state, x, y) => typeof state.explored === 'function' ? state.explored(x, y) : true;

  function glyph(x, y, ch, color, bright, glow) {
    const px = x * CW + CW / 2, py = y * CH + CH / 2;
    ctx.globalAlpha = bright >= 1 ? 1 : bright;
    ctx.shadowBlur = glow ? 8 : 0;
    ctx.shadowColor = color;
    ctx.fillStyle = color;
    ctx.fillText(ch, px, py);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  function drawMap(state) {
    const { world, herd, player, storm, dim } = state;
    ctx.fillStyle = '#0b1110';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let y = 0; y < world.height; y += 1) {
      for (let x = 0; x < world.width; x += 1) {
        const t = world.terrainAt(x, y);
        if (t === 'void') continue;
        const bright = lit(state, x, y) ? 1 : seen(state, x, y) ? 0.62 : 0.14;
        glyph(x, y, GLYPHS[t] ?? '?', TERRAIN[t] ?? '#96c3ae', bright,
          bright >= 1 && (t === 'shrine' || t === 'water' || t === 'gap'));
      }
    }

    for (const it of world.items) {
      if (!lit(state, it.x, it.y)) continue;
      glyph(it.x, it.y, it.glyph, it.color, 1, true);
    }
    for (const b of herd.living()) {
      if (!lit(state, b.x, b.y)) continue;
      glyph(b.x, b.y, b.glyph, b.color, 1, true);
      if (b.intent === INTENTS.LUNGE) {
        ctx.fillStyle = '#ff6a5a';
        ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
        ctx.shadowBlur = 8;
        ctx.shadowColor = '#ff6a5a';
        ctx.fillText('!', b.x * CW + CW - 2, b.y * CH + 3);
        ctx.shadowBlur = 0;
        ctx.font = FONT;
      }
    }

    const px = player.x * CW + CW / 2, py = player.y * CH + CH / 2;
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.beginPath();
    ctx.arc(px, py, CW * 0.6, 0, Math.PI * 2);
    ctx.fill();
    glyph(player.x, player.y, '@', '#fffef5', 1, true);

    if (storm) {
      ctx.fillStyle = 'rgba(115, 105, 200, 0.09)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    const v = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, canvas.height * 0.34,
      canvas.width / 2, canvas.height / 2, canvas.height * 0.9);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, storm ? 'rgba(6,4,14,0.42)' : 'rgba(0,0,0,0.30)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (dim) { ctx.fillStyle = 'rgba(3,5,4,0.40)'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  }

  function bar(barEl, textEl, now, max) {
    const pct = Math.max(0, Math.min(100, Math.round((now / Math.max(1, max)) * 100)));
    barEl.style.width = pct + '%';
    textEl.textContent = `${Math.max(0, now)} / ${max}`;
  }

  function updatePanel(state) {
    const { world, player, herd } = state;
    const region = world.regionAt(player.x, player.y);
    const visited = world.regions.filter((r) => r.visited).length;
    dom.seed.textContent = '#' + world.seed;
    dom['region-name'].textContent = region ? region.name : 'the high crags';
    dom['region-progress'].textContent = `${visited} / 9`;
    dom.turn.textContent = 'turn ' + (state.turn ?? 0);
    dom.weather.textContent = world.storm ? 'storm' : 'calm';
    dom.weather.className = 'chip ' + (world.storm ? 'storm' : 'calm');

    dom['quest-title'].textContent = world.quest.title;
    dom['quest-desc'].textContent = world.quest.objective;
    dom.clue.textContent = world.quest.clue;

    bar(dom['hp-bar'], dom['hp-text'], state.hp, state.maxHp);
    bar(dom['sta-bar'], dom['sta-text'], state.sta, state.maxSta);

    dom['gear-count'].textContent = `${state.gear.length} / 4`;
    dom.gear.textContent = '';
    if (state.gear.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'nothing carried yet';
      dom.gear.appendChild(li);
    } else {
      for (const g of state.gear) {
        const li = document.createElement('li');
        li.textContent = g.name ?? g;
        if (g.quest || g.kind === world.quest.gearId) li.className = 'quest-item';
        const tag = document.createElement('span');
        tag.className = 'gear-tag';
        tag.textContent = g.glyph ?? '';
        li.appendChild(tag);
        dom.gear.appendChild(li);
      }
    }

    const lis = dom.regions.children;
    world.regions.forEach((r, i) => {
      const li = lis[i];
      if (!li) return;
      li.querySelector('.mark').textContent = r.visited ? '[x]' : '[ ]';
      const here = region === r;
      li.className = (r.visited ? 'seen ' : '') + (here ? 'here ' : '') + (r.storm ? 'storm-mark' : '');
    });

    let banner = null;
    for (const b of herd.living()) {
      const d = Math.max(Math.abs(b.x - player.x), Math.abs(b.y - player.y));
      if (b.intent === INTENTS.LUNGE && d <= 6) banner = `${beastLabel(b)}: ${intentText(b)}!`;
      else if (banner === null && d <= 4) banner = `${beastLabel(b)}: ${intentText(b)}`;
    }
    dom['map-caption'].textContent = banner ?? (state.caption ?? 'the mountain road');

    dom.log.textContent = '';
    for (const m of (state.log ?? []).slice(-6)) {
      const li = document.createElement('li');
      li.textContent = typeof m === 'string' ? m : m.text;
      if (typeof m === 'object' && m.kind) li.className = m.kind;
      dom.log.appendChild(li);
    }

    dom.mute.textContent = state.muted ? 'sound off' : 'sound on';
    dom.mute.className = 'chip' + (state.muted ? '' : ' on');
  }

  function hideOverlay() { dom.overlay.hidden = true; }
  function showOverlay() { dom.overlay.hidden = false; }

  /** outcome: { win, cause, turns, regions, gear, score } */
  function showOutcome(outcome) {
    const o = outcome;
    dom['overlay-title'].textContent = o.win ? 'The mountain is answered' : 'The mountain keeps you';
    const cell = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
    const q = o.world ? o.world.quest : { title: o.quest ?? '—' };
    dom['overlay-body'].innerHTML =
      `<p class="verdict ${o.win ? 'win' : 'lose'}">${o.win ? 'VICTORY' : 'DEATH'} — score ${o.score}</p>` +
      `<p class="causa">${o.cause}</p>` +
      `<dl class="outcome">${cell('seed', '#' + (o.seed ?? ''))}${cell('quest', q.title)}` +
      `${cell('turns', o.turns ?? 0)}${cell('regions', `${o.regions ?? 0} / 9`)}${cell('gear', o.gear ?? 'none')}` +
      `${cell('score', o.score ?? 0)}</dl>` +
      `<p class="keys"><kbd>R</kbd> climb again, new seed · <kbd>Enter</kbd> same seed again</p>`;
    dom['overlay-hint'].textContent = 'R for a new mountain · Enter for this one again';
    showOverlay();
  }

  return { drawMap, updatePanel, showOutcome, showOverlay, hideOverlay };
}

export default createRenderer;
