// audio.js — the mountain's small voice: WebAudio bleeps drawn from oscillators and noise we make
// ourselves, so the game stays offline and asset-free.
//
//   import { createAudio } from './audio.js';
//
//   const audio = createAudio();          // silent until the first gesture unlocks it
//   audio.unlock();                       // call inside a keydown/pointerdown handler
//   audio.step();  audio.pickup();  audio.hit();  audio.growl();
//   audio.questDone();  audio.death();  audio.storm();  audio.ui();
//   audio.setMuted(true);  audio.toggleMute();  audio.muted;  audio.available;
//
// Every sound is synthesized from two primitives: a short enveloped tone (optionally gliding in
// pitch) and a filtered noise burst. Nothing is sampled, fetched or stored; the AudioContext is
// created on the first unlock so browsers never start it suspended behind a warning. If WebAudio
// is missing or the context fails to start, every method quietly does nothing — the game must not
// depend on sound.

/** A voice: frequency, glide target, waveform, length, level and when it starts relative to now. */
function tone(audio, voice) {
  const ctx = audio.ctx;
  const at = ctx.currentTime + (voice.at ?? 0);
  const duration = voice.dur ?? 0.12;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const level = voice.gain ?? 0.18;

  osc.type = voice.type ?? 'square';
  osc.frequency.setValueAtTime(Math.max(20, voice.freq ?? 220), at);
  if (Number.isFinite(voice.to) && voice.to > 0) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, voice.to), at + duration);
  }
  if (Number.isFinite(voice.detune)) osc.detune.setValueAtTime(voice.detune, at);

  const attack = Math.min(voice.attack ?? 0.006, duration * 0.5);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);

  osc.connect(gain);
  gain.connect(audio.master);
  osc.start(at);
  osc.stop(at + duration + 0.02);
}

/** A noise burst through a band or low pass: footsteps on gravel, blows, wind. */
function noise(audio, voice) {
  const ctx = audio.ctx;
  const at = ctx.currentTime + (voice.at ?? 0);
  const duration = voice.dur ?? 0.09;
  const frames = Math.max(1, Math.floor(ctx.sampleRate * duration));
  const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // A cheap deterministic hiss: the mountain always sounds the same for a given seed of noise.
  let state = (voice.seed ?? 22695477) >>> 0;
  for (let i = 0; i < frames; i += 1) {
    state = (state * 1103515245 + 12345) >>> 0;
    const white = (state / 4294967296) * 2 - 1;
    // Fade both ends so the burst has no click.
    const n = i / frames;
    const edge = Math.min(1, n / 0.12, (1 - n) / 0.25);
    data[i] = white * Math.max(0, edge);
  }

  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = voice.filter ?? 'bandpass';
  filter.frequency.setValueAtTime(voice.freq ?? 900, at);
  if (Number.isFinite(voice.to) && voice.to > 0) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, voice.to), at + duration);
  }
  filter.Q.setValueAtTime(voice.q ?? 1.1, at);
  const gain = ctx.createGain();
  const level = voice.gain ?? 0.12;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), at + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(audio.master);
  source.start(at);
  source.stop(at + duration + 0.02);
}

/**
 * Create the sound system. Options:
 *   muted     start muted (default false)
 *   volume    master level, 0..1 (default 0.5)
 *   mutedKey  localStorage key remembering the mute toggle (default 'mountain-calls:muted')
 */
export function createAudio(options = {}) {
  const storageKey = options.mutedKey ?? 'mountain-calls:muted';
  const volume = Number.isFinite(options.volume) ? Math.max(0, Math.min(1, options.volume)) : 0.5;

  let stored = null;
  try {
    stored = globalThis.localStorage?.getItem(storageKey) ?? null;
  } catch {
    stored = null;
  }

  const audio = {
    ctx: null,
    master: null,
    muted: typeof options.muted === 'boolean' ? options.muted : stored === '1',
    available: true,
    /** When each instrument last spoke: sounds overlap but do not machine-gun. */
    last: new Map(),
    stepCount: 0,
  };

  /** The context and its master gain, made on first use; null when WebAudio cannot start. */
  function ensure() {
    if (!audio.available) return null;
    if (audio.ctx !== null) return audio.ctx;
    const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (typeof Ctor !== 'function') {
      audio.available = false;
      return null;
    }
    try {
      audio.ctx = new Ctor({ latencyHint: 'interactive' });
      const master = audio.ctx.createGain();
      master.gain.setValueAtTime(volume, audio.ctx.currentTime);
      // A gentle low shelf keeps the hiss from turning shrill on laptop speakers.
      const shelf = audio.ctx.createBiquadFilter();
      shelf.type = 'highshelf';
      shelf.frequency.setValueAtTime(2600, audio.ctx.currentTime);
      shelf.gain.setValueAtTime(-4, audio.ctx.currentTime);
      master.connect(shelf);
      shelf.connect(audio.ctx.destination);
      audio.master = master;
    } catch {
      audio.available = false;
      audio.ctx = null;
      return null;
    }
    return audio.ctx;
  }

  /** Whether a named instrument may sound now; marks it as having just spoken. */
  function ready(name, gap) {
    if (audio.muted) return false;
    const ctx = ensure();
    if (ctx === null) return false;
    if (ctx.state === 'suspended') {
      // Unlocking is asynchronous; do not pile up noise behind it.
      ctx.resume().catch(() => {});
      return false;
    }
    const now = ctx.currentTime;
    const last = audio.last.get(name) ?? -Infinity;
    if (now - last < gap) return false;
    audio.last.set(name, now);
    return true;
  }

  /** Persist the mute choice where the page lives, silently when storage is denied. */
  function remember() {
    try {
      globalThis.localStorage?.setItem(storageKey, audio.muted ? '1' : '0');
    } catch {
      /* private mode, a disk without room: the toggle still works for this session */
    }
  }

  Object.assign(audio, {
    /** Resume the AudioContext from inside a user gesture. Safe to call on every input. */
    unlock() {
      const ctx = ensure();
      if (ctx === null) return false;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx.state !== 'closed';
    },

    /** A footfall: soft pitched tick, gravelly when sprinting or on scree. */
    step(kind = 'trail', sprint = false) {
      if (!ready('step', sprint ? 0.07 : 0.11)) return;
      audio.stepCount = (audio.stepCount + 1) % 4;
      const base = [196, 185, 208, 175][audio.stepCount];
      const pitch = kind === 'scree' ? 1.28 : kind === 'ice' ? 1.5 : kind === 'water' ? 0.82 : 1;
      const lift = sprint ? 1.18 : 1;
      tone(audio, {
        type: 'triangle',
        freq: base * pitch * lift,
        to: base * pitch * lift * 0.82,
        dur: sprint ? 0.055 : 0.075,
        gain: 0.055,
        attack: 0.002,
      });
      noise(audio, {
        freq: kind === 'water' ? 1100 : kind === 'ice' ? 2400 : 1500,
        to: 500,
        dur: 0.05,
        gain: sprint ? 0.05 : 0.035,
        q: 0.8,
        seed: 7919 + audio.stepCount * 131,
      });
    },

    /** Lifting gear from the ground: a small rising pair. */
    pickup() {
      if (!ready('pickup', 0.12)) return;
      tone(audio, { type: 'triangle', freq: 523.25, dur: 0.09, gain: 0.13 });
      tone(audio, { type: 'triangle', freq: 783.99, dur: 0.13, gain: 0.12, at: 0.075 });
      tone(audio, { type: 'sine', freq: 1046.5, dur: 0.16, gain: 0.07, at: 0.14 });
    },

    /** Setting gear down: the pickup, falling and softer. */
    drop() {
      if (!ready('dropdown', 0.12)) return;
      tone(audio, { type: 'triangle', freq: 659.25, to: 392, dur: 0.14, gain: 0.09 });
      noise(audio, { freq: 700, to: 300, dur: 0.07, gain: 0.04 });
    },

    /** A blow landed on you: low thud under a scrape. */
    hit() {
      if (!ready('hit', 0.09)) return;
      tone(audio, { type: 'sine', freq: 130, to: 52, dur: 0.24, gain: 0.2 });
      noise(audio, { freq: 1900, to: 260, dur: 0.16, gain: 0.13, filter: 'lowpass', seed: 48271 });
      tone(audio, { type: 'square', freq: 92, to: 70, dur: 0.1, gain: 0.05, detune: -18 });
    },

    /** A blow you landed: brighter, shorter, so you can tell whose turn was worse. */
    strike() {
      if (!ready('strike', 0.07)) return;
      tone(audio, { type: 'square', freq: 330, to: 190, dur: 0.09, gain: 0.1, detune: 12 });
      noise(audio, { freq: 2600, to: 900, dur: 0.08, gain: 0.08, q: 1.6, seed: 69621 });
    },

    /** A beast's growl: sub-bass saw, wobbling, with a breath of wind on top. */
    growl() {
      if (!ready('growl', 0.6)) return;
      const ctx = ensure();
      if (ctx === null) return;
      const at = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const wobble = ctx.createOscillator();
      const depth = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(78, at);
      osc.frequency.linearRampToValueAtTime(64, at + 0.42);
      wobble.type = 'sine';
      wobble.frequency.setValueAtTime(11, at);
      depth.gain.setValueAtTime(9, at);
      wobble.connect(depth);
      depth.connect(osc.frequency);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(420, at);
      filter.frequency.linearRampToValueAtTime(240, at + 0.42);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.16, at + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(audio.master);
      osc.start(at);
      wobble.start(at);
      osc.stop(at + 0.54);
      wobble.stop(at + 0.54);
      noise(audio, { freq: 380, to: 180, dur: 0.4, gain: 0.045, filter: 'lowpass', seed: 65537 });
    },

    /** A thrown stone skittering off down the slope. */
    stone() {
      if (!ready('stone', 0.12)) return;
      noise(audio, { freq: 3200, to: 800, dur: 0.2, gain: 0.075, q: 2.2, seed: 9631 });
      tone(audio, { type: 'triangle', freq: 740, to: 1180, dur: 0.08, gain: 0.05, at: 0.02 });
    },

    /** Prayer, herb, rite: a soft breath of a chord. */
    rite() {
      if (!ready('rite', 0.9)) return;
      for (const [freq, at] of [[261.63, 0], [392, 0.09], [523.25, 0.18]]) {
        tone(audio, { type: 'sine', freq, dur: 0.9, gain: 0.055, at, attack: 0.12 });
      }
    },

    /** The calling answered: a rising triad and a held fifth over it. */
    questDone() {
      if (!ready('quest', 2)) return;
      const notes = [392, 523.25, 659.25, 783.99];
      notes.forEach((freq, i) => {
        tone(audio, { type: 'triangle', freq, dur: 0.22, gain: 0.13, at: i * 0.13 });
      });
      tone(audio, { type: 'sine', freq: 1046.5, dur: 1.4, gain: 0.08, at: 0.52, attack: 0.18 });
      tone(audio, { type: 'sine', freq: 783.99, dur: 1.5, gain: 0.05, at: 0.52, attack: 0.2 });
    },

    /** The storm arriving: a long low wind and distant stones. */
    storm() {
      if (!ready('storm', 3)) return;
      const ctx = ensure();
      if (ctx === null) return;
      const at = ctx.currentTime;
      const frames = Math.floor(ctx.sampleRate * 2.4);
      const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let state = 1013904223;
      for (let i = 0; i < frames; i += 1) {
        state = (state * 1664525 + 1013904223) >>> 0;
        const n = i / frames;
        data[i] = ((state / 4294967296) * 2 - 1) * Math.sin(Math.PI * n) ** 1.6;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(180, at);
      filter.frequency.linearRampToValueAtTime(700, at + 2.2);
      filter.Q.setValueAtTime(0.7, at);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.11, at + 0.5);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 2.4);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(audio.master);
      source.start(at);
      source.stop(at + 2.45);
      tone(audio, { type: 'sine', freq: 58, to: 49, dur: 2.2, gain: 0.07, attack: 0.4 });
      tone(audio, { type: 'square', freq: 155, to: 116, dur: 0.5, gain: 0.03, at: 1.5 });
    },

    /** The run ends: a slow fall to the mountain's floor. */
    death() {
      if (!ready('death', 3)) return;
      const notes = [523.25, 440, 349.23, 261.63];
      notes.forEach((freq, i) => {
        tone(audio, { type: 'triangle', freq, dur: 0.42, gain: 0.12, at: i * 0.3, to: freq * 0.94 });
      });
      tone(audio, { type: 'sine', freq: 65.41, dur: 2.4, gain: 0.12, at: 1.15, attack: 0.3 });
      noise(audio, { freq: 240, to: 90, dur: 2.2, gain: 0.05, filter: 'lowpass', at: 0.4, seed: 31337 });
    },

    /** A panel blip: reading, resting, a refusal that keeps the mountain polite. */
    ui() {
      if (!ready('ui', 0.05)) return;
      tone(audio, { type: 'sine', freq: 880, dur: 0.05, gain: 0.05 });
    },

    /** A refusal the player should notice: gear missing, a wall where a pass was. */
    deny() {
      if (!ready('deny', 0.18)) return;
      tone(audio, { type: 'square', freq: 180, to: 140, dur: 0.12, gain: 0.08, detune: -8 });
      tone(audio, { type: 'square', freq: 150, to: 120, dur: 0.16, gain: 0.06, at: 0.11 });
    },

    /** Mute state, as the toggle chip reads it. */
    setMuted(value) {
      audio.muted = Boolean(value);
      if (audio.master !== null && audio.ctx !== null) {
        audio.master.gain.setTargetAtTime(audio.muted ? 0 : volume, audio.ctx.currentTime, 0.02);
      }
      remember();
      return audio.muted;
    },

    toggleMute() {
      return audio.setMuted(!audio.muted);
    },

    /** Shut the context down when the page is hidden for good (best effort). */
    suspend() {
      if (audio.ctx !== null && audio.ctx.state === 'running') audio.ctx.suspend().catch(() => {});
    },

    resume() {
      if (audio.ctx !== null && audio.ctx.state === 'suspended') audio.ctx.resume().catch(() => {});
    },
  });

  // A muted start must still silence a context the browser restores on navigation.
  return audio;
}

export default createAudio;
