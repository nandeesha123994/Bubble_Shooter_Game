"use strict";
/* ===================== Bubble Shooter =====================
 * Sections: CFG (constants) · Logic (pure grid rules, no DOM)
 *           Sound (WebAudio synth) · Game (state, update, render, input, UI)            */

const CFG = {
  W: 480,
  H: 720,
  R: 20,
  COLS: 12,
  LOSE_Y: 600,
  CANNON: { x: 240, y: 672 },
  COLORS: [
    "#ff4d6d",
    "#4dabf7",
    "#51cf66",
    "#ffd43b",
    "#b197fc",
    "#ff922b",
    "#22d3ee",
    "#d946ef",
    "#ff3158",
    "#9be7ff",
    "#ffd700",
  ],
};
const SPECIAL = { RAINBOW: 7, BOMB: 8, ICE: 9, GOLD: 10 };
CFG.RH = CFG.R * Math.sqrt(3); // vertical distance between hex rows

/* ---------- Pure game rules. Grid = { off, rows[][] }, -1 = empty cell ---------- */
const Logic = {
  // Odd rows (accounting for the shift offset `off`) are indented by one radius and hold one fewer bubble.
  isOdd: (g, r) => ((r + g.off) & 1) === 1,
  cols: (g, r) => (Logic.isOdd(g, r) ? CFG.COLS - 1 : CFG.COLS),
  pos(g, r, c) {
    return {
      x: CFG.R + c * 2 * CFG.R + (Logic.isOdd(g, r) ? CFG.R : 0),
      y: CFG.R + r * CFG.RH,
    };
  },
  emptyRow: (g, r) => new Array(Logic.cols(g, r)).fill(-1),
  get(g, r, c) {
    const v = g.rows[r] && g.rows[r][c];
    return v === undefined ? -1 : v;
  },

  neighbors(g, r, c) {
    const d = Logic.isOdd(g, r)
      ? [
          [0, -1],
          [0, 1],
          [-1, 0],
          [-1, 1],
          [1, 0],
          [1, 1],
        ]
      : [
          [0, -1],
          [0, 1],
          [-1, -1],
          [-1, 0],
          [1, -1],
          [1, 0],
        ];
    return d
      .map(([a, b]) => [r + a, c + b])
      .filter(
        ([rr, cc]) =>
          rr >= 0 && rr < g.rows.length && cc >= 0 && cc < Logic.cols(g, rr),
      );
  },

  /** Colors currently on the board (used so the shooter never hands out a useless color). */
  present(g) {
    const s = new Set();
    g.rows.forEach((row) => row.forEach((v) => v >= 0 && s.add(v)));
    return [...s];
  },
  count: (g) =>
    g.rows.reduce((n, row) => n + row.filter((v) => v >= 0).length, 0),

  /** Does a projectile at (x,y) touch any bubble? */
  hits(g, x, y) {
    const lim = (CFG.R * 1.8) ** 2;
    for (let r = 0; r < g.rows.length; r++)
      for (let c = 0; c < g.rows[r].length; c++) {
        if (g.rows[r][c] < 0) continue;
        const p = Logic.pos(g, r, c);
        if ((p.x - x) ** 2 + (p.y - y) ** 2 < lim) return true;
      }
    return false;
  },

  /** Nearest empty cell to (x,y). */
  snap(g, x, y) {
    const r0 = Math.round((y - CFG.R) / CFG.RH);
    let best = null,
      bd = Infinity;
    for (let r = Math.max(0, r0 - 1); r <= r0 + 1; r++) {
      for (let c = 0; c < Logic.cols(g, r); c++) {
        if (Logic.get(g, r, c) >= 0) continue;
        const p = Logic.pos(g, r, c),
          d = (p.x - x) ** 2 + (p.y - y) ** 2;
        if (d < bd) {
          bd = d;
          best = { r, c };
        }
      }
    }
    return best || { r: g.rows.length, c: 0 };
  },

  place(g, r, c, color) {
    while (g.rows.length <= r) g.rows.push(Logic.emptyRow(g, g.rows.length));
    g.rows[r][c] = color;
  },

  /** Flood-fill same-colored group containing (r,c). */
  match(g, r, c) {
    const color = Logic.get(g, r, c);
    if (color < 0) return [];
    let target = color;
    if (color === SPECIAL.RAINBOW) {
      const counts = new Map();
      for (const [x, y] of Logic.neighbors(g, r, c)) {
        const neighbor = Logic.get(g, x, y);
        if (neighbor >= 0 && neighbor < 7) counts.set(neighbor, (counts.get(neighbor) || 0) + 1);
      }
      let best = 0;
      counts.forEach((count, value) => {
        if (count > best) {
          best = count;
          target = value;
        }
      });
      if (!counts.size) target = -1;
    }
    const seen = new Set([r + "," + c]);
    const out = [];
    const q = [[r, c]];
    while (q.length) {
      const [a, b] = q.pop();
      out.push([a, b]);
      for (const [x, y] of Logic.neighbors(g, a, b)) {
        const k = x + "," + y;
        const neighbor = Logic.get(g, x, y);
        const matches =
          neighbor === target ||
          neighbor === SPECIAL.RAINBOW ||
          (target === -1 && neighbor === SPECIAL.RAINBOW);
        if (!seen.has(k) && matches) {
          seen.add(k);
          q.push([x, y]);
        }
      }
    }
    return out;
  },

  /** Bubbles not connected (via neighbors) to the top row. */
  floating(g) {
    const seen = new Set(),
      q = [];
    (g.rows[0] || []).forEach((v, c) => {
      if (v >= 0) {
        seen.add("0," + c);
        q.push([0, c]);
      }
    });
    while (q.length) {
      const [a, b] = q.pop();
      for (const [x, y] of Logic.neighbors(g, a, b)) {
        const k = x + "," + y;
        if (!seen.has(k) && g.rows[x][y] >= 0) {
          seen.add(k);
          q.push([x, y]);
        }
      }
    }
    const out = [];
    g.rows.forEach((row, r) =>
      row.forEach((v, c) => {
        if (v >= 0 && !seen.has(r + "," + c)) out.push([r, c]);
      }),
    );
    return out;
  },

  trim(g) {
    while (g.rows.length && g.rows[g.rows.length - 1].every((v) => v < 0))
      g.rows.pop();
  },

  /** True when any bubble crosses the lose line. */
  lost(g) {
    return g.rows.some(
      (row, r) =>
        row.some((v) => v >= 0) && Logic.pos(g, r, 0).y + CFG.R > CFG.LOSE_Y,
    );
  },

  /** Difficulty curve. */
  colorsFor: (l) => Math.min(3 + Math.floor(l / 2), 7),
  speedFor: (l) => Math.min(11 + l * 0.6, 20),
  dropEvery: (l) => (l < 3 ? 0 : Math.max(4, 11 - l)), // shots (misses) between new rows

  /** Build a level layout: 5 rotating patterns, more rows/colors as level rises. */
  build(level) {
    const g = { off: 0, rows: [] };
    const n = Logic.colorsFor(level),
      nr = Math.min(4 + Math.floor(level / 2), 11),
      pat = (level - 1) % 5;
    const rnd = () => Math.floor(Math.random() * n);
    for (let r = 0; r < nr; r++) {
      const row = [],
        w = Logic.cols(g, r),
        inset = Math.floor(r * 0.8);
      for (let c = 0; c < w; c++) {
        let v;
        if (pat === 0)
          v = rnd(); // random
        else if (pat === 1)
          v = (r + c) % n; // diagonal stripes
        else if (pat === 2)
          v = ((c >> 1) + (r >> 1)) % n; // 2x2 blocks
        else if (pat === 3)
          v = c < inset || c >= w - inset ? -1 : rnd(); // inverted pyramid
        else v = r > 0 && Math.random() < 0.22 ? -1 : rnd(); // swiss cheese
        row.push(v);
      }
      g.rows.push(row);
    }
    if (level >= 2) {
      g.rows.forEach((row, r) => {
        row.forEach((v, c) => {
          if (v < 0) return;
          const roll = Math.random();
          if (level >= 6 && roll < 0.025) row[c] = SPECIAL.GOLD;
          else if (level >= 5 && roll < 0.045) row[c] = SPECIAL.BOMB;
          else if (level >= 4 && roll < 0.07) row[c] = SPECIAL.ICE;
          else if (level >= 2 && roll < 0.09) row[c] = SPECIAL.RAINBOW;
        });
      });
    }
    Logic.floating(g).forEach(([r, c]) => (g.rows[r][c] = -1)); // no floaters at start
    Logic.trim(g);
    return g;
  },
};
if (typeof module !== "undefined") module.exports = { Logic, CFG };

/* ---------- Everything below needs a browser ---------- */
if (typeof document !== "undefined")
  (function () {
    const $ = (id) => document.getElementById(id);
    const { W, H, R } = CFG;
    const cv = $("c"),
      ctx = cv.getContext("2d");

    /* ----- Audio: generated Web Audio music and effects ----- */
    const AUDIO_PREFS_KEY = "bubbleshoot_audio_preferences";
    const audioPrefs = (() => {
      try {
        const saved = JSON.parse(localStorage.getItem(AUDIO_PREFS_KEY));
        return {
          musicEnabled: typeof saved?.musicEnabled === "boolean" ? saved.musicEnabled : true,
          effectsEnabled: typeof saved?.effectsEnabled === "boolean" ? saved.effectsEnabled : true,
          musicVolume: Number.isFinite(saved?.musicVolume) ? Math.max(0, Math.min(1, saved.musicVolume)) : 0.28,
          effectsVolume: Number.isFinite(saved?.effectsVolume) ? Math.max(0, Math.min(1, saved.effectsVolume)) : 0.65,
        };
      } catch (e) {
        return { musicEnabled: true, effectsEnabled: true, musicVolume: 0.28, effectsVolume: 0.65 };
      }
    })();
    const Sound = {
      ctx: null,
      musicGain: null,
      effectsGain: null,
      musicEnabled: audioPrefs.musicEnabled,
      effectsEnabled: audioPrefs.effectsEnabled,
      musicVolume: audioPrefs.musicVolume,
      effectsVolume: audioPrefs.effectsVolume,
      musicTimer: null,
      musicStep: 0,
      nextNoteTime: 0,
      init() {
        if (!this.ctx) {
          try {
            this.ctx = new (window.AudioContext || window.webkitAudioContext)();
            this.musicGain = this.ctx.createGain();
            this.effectsGain = this.ctx.createGain();
            this.musicGain.gain.value = 0;
            this.effectsGain.gain.value = this.effectsVolume;
            this.musicGain.connect(this.ctx.destination);
            this.effectsGain.connect(this.ctx.destination);
          } catch (e) {
            console.warn("Web Audio is unavailable; game audio is disabled.", e);
            return false;
          }
        }
        if (this.ctx.state === "suspended") {
          this.ctx.resume().catch((e) => console.warn("Audio could not resume.", e));
        }
        return true;
      },
      tone(f, d, type = "sine", slide = 0, vol = 0.15, delay = 0) {
        if (!this.ctx || !this.effectsEnabled) return;
        const t = this.ctx.currentTime + delay,
          o = this.ctx.createOscillator(),
          g = this.ctx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(f, t);
        if (slide)
          o.frequency.exponentialRampToValueAtTime(
            Math.max(30, f + slide),
            t + d,
          );
        g.gain.setValueAtTime(vol, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + d);
        o.connect(g);
        g.connect(this.effectsGain);
        o.start(t);
        o.stop(t + d);
      },
      scheduleMusicNote(frequency, start, duration, waveform = "sine", volume = 0.1) {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = waveform;
        osc.frequency.setValueAtTime(frequency, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(volume, start + 0.025);
        gain.gain.setTargetAtTime(0.0001, start + duration * 0.6, duration * 0.16);
        osc.connect(gain);
        gain.connect(this.musicGain);
        osc.start(start);
        osc.stop(start + duration);
      },
      musicTick() {
        if (!this.ctx || !this.musicEnabled) return;
        const notes = [72, 79, 76, 79, 74, 81, 78, 81, 69, 76, 72, 76, 71, 78, 74, 78];
        const bass = [48, 45, 41, 43];
        const beatLength = 0.27;
        while (this.nextNoteTime < this.ctx.currentTime + 0.12) {
          const step = this.musicStep;
          const time = this.nextNoteTime;
          const melodyHz = 440 * Math.pow(2, (notes[step] - 69) / 12);
          this.scheduleMusicNote(melodyHz, time, 0.22, "triangle", 0.12);
          if (step % 4 === 0) {
            const bassHz = 440 * Math.pow(2, (bass[step / 4] - 69) / 12);
            this.scheduleMusicNote(bassHz, time, 0.86, "sine", 0.1);
          }
          if (step % 4 === 2) {
            const harmonyHz = 440 * Math.pow(2, (notes[step] - 57) / 12);
            this.scheduleMusicNote(harmonyHz, time, 0.34, "sine", 0.035);
          }
          this.musicStep = (step + 1) % notes.length;
          this.nextNoteTime += beatLength;
        }
      },
      savePreferences() {
        try {
          localStorage.setItem(AUDIO_PREFS_KEY, JSON.stringify({
            musicEnabled: this.musicEnabled,
            effectsEnabled: this.effectsEnabled,
            musicVolume: this.musicVolume,
            effectsVolume: this.effectsVolume,
          }));
        } catch (e) {
          console.warn("Audio preferences could not be saved.", e);
        }
      },
      setMusicEnabled(enabled) {
        this.musicEnabled = enabled;
        this.savePreferences();
        if (!enabled) this.pauseMusic();
        else if (typeof G !== "undefined" && G.state === "play") this.playMusic();
      },
      setEffectsEnabled(enabled) {
        this.effectsEnabled = enabled;
        this.savePreferences();
      },
      setVolume(channel, value) {
        const volume = Math.max(0, Math.min(1, value));
        if (channel === "music") {
          this.musicVolume = volume;
          if (this.musicGain && this.musicEnabled && this.musicTimer !== null) {
            this.musicGain.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.04);
          }
        } else {
          this.effectsVolume = volume;
          if (this.effectsGain) this.effectsGain.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.04);
        }
        this.savePreferences();
      },
      playMusic() {
        if (!this.musicEnabled || !this.init() || this.musicTimer !== null) return;
        this.nextNoteTime = this.ctx.currentTime + 0.05;
        this.musicGain.gain.cancelScheduledValues(this.ctx.currentTime);
        this.musicGain.gain.setTargetAtTime(this.musicVolume, this.ctx.currentTime, 0.08);
        this.musicTimer = setInterval(() => this.musicTick(), 25);
        this.musicTick();
      },
      pauseMusic() {
        if (this.musicTimer !== null) {
          clearInterval(this.musicTimer);
          this.musicTimer = null;
        }
        if (this.ctx && this.musicGain) {
          this.musicGain.gain.cancelScheduledValues(this.ctx.currentTime);
          this.musicGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.035);
        }
      },
      stopMusic() {
        this.pauseMusic();
        this.musicStep = 0;
      },
      shoot() {
        this.tone(500, 0.12, "triangle", 300);
      },
      collision() {
        this.tone(190, 0.09, "sine", -70, 0.12);
      },
      match(n = 3) {
        this.tone(640, 0.14, "triangle", 230, 0.12);
        if (n >= 5) this.tone(960, 0.18, "sine", 180, 0.08, 0.04);
      },
      pop(n = 3) {
        this.tone(300 + Math.min(n, 12) * 40, 0.16, "sine", 500);
        if (n >= 6) this.tone(760, 0.2, "triangle", -210, 0.07, 0.035);
      },
      bomb() {
        this.tone(115, 0.36, "sawtooth", -75, 0.2);
        this.tone(65, 0.42, "sine", -30, 0.17, 0.015);
      },
      rainbow() {
        [523, 659, 784, 1047].forEach((f, i) =>
          this.tone(f, 0.2, "sine", 0, 0.09, i * 0.045),
        );
      },
      fireball() {
        this.tone(260, 0.22, "sawtooth", 560, 0.12);
        this.tone(390, 0.18, "triangle", 430, 0.07, 0.025);
      },
      bonus() {
        [784, 988, 1175].forEach((f, i) =>
          this.tone(f, 0.22, "triangle", 90, 0.1, i * 0.055),
        );
      },
      win() {
        [523, 659, 784, 1047].forEach((f, i) =>
          this.tone(f, 0.25, "triangle", 0, 0.15, i * 0.12),
        );
      },
      lose() {
        [400, 330, 260, 180].forEach((f, i) =>
          this.tone(f, 0.3, "sawtooth", 0, 0.1, i * 0.15),
        );
      },
    };

    /* ----- Pre-rendered glossy bubble sprites ----- */
    const PAD = 4,
      SZ = R * 2 + PAD * 2;
    function starPath(x, outer, inner) {
      x.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 5;
        const r = i % 2 ? inner : outer;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        i ? x.lineTo(px, py) : x.moveTo(px, py);
      }
      x.closePath();
    }
    function makeBubbleSprite(col, pattern) {
      const s = document.createElement("canvas");
      s.width = s.height = SZ * 2;
      const x = s.getContext("2d");
      x.scale(2, 2);
      x.translate(SZ / 2, SZ / 2);
      x.save();
      x.shadowColor =
        col === "#ffd700" ? "rgba(255,212,59,.8)" :
        col === "#d946ef" ? "rgba(217,70,239,.75)" :
        "rgba(77,171,247,.5)";
      x.shadowBlur = 8;
      x.shadowOffsetY = 3;
      const g = x.createRadialGradient(-R * 0.38, -R * 0.45, 1, 0, 0, R);
      if (pattern === 4) {
        ["#ff4d6d", "#ffd43b", "#51cf66", "#4dabf7", "#b197fc"].forEach((color, i) => {
          g.addColorStop(i / 5, color);
        });
      } else {
        g.addColorStop(0, "#ffffff");
        g.addColorStop(0.14, col);
        g.addColorStop(0.72, shade(col, -38));
        g.addColorStop(1, shade(col, -85));
      }
      x.fillStyle = g;
      x.beginPath();
      x.arc(0, 0, R - 1, 0, 7);
      x.fill();
      x.restore();
      x.save();
      x.beginPath();
      x.arc(0, 0, R - 2, 0, 7);
      x.clip();
      x.globalAlpha = 0.62;
      x.strokeStyle = "#fff";
      x.fillStyle = "rgba(255,255,255,.8)";
      if (pattern === 0) {
        starPath(x, 8, 3.8);
        x.fill();
      } else if (pattern === 1) {
        x.lineWidth = 3;
        x.beginPath();
        x.moveTo(-13, 10);
        x.quadraticCurveTo(0, -16, 13, 10);
        x.stroke();
        x.beginPath();
        x.moveTo(-10, 14);
        x.quadraticCurveTo(0, -10, 10, 14);
        x.stroke();
      } else if (pattern === 2) {
        x.beginPath();
        x.moveTo(0, -11);
        x.lineTo(11, 0);
        x.lineTo(0, 11);
        x.lineTo(-11, 0);
        x.closePath();
        x.stroke();
        x.beginPath();
        x.moveTo(0, -6);
        x.lineTo(6, 0);
        x.lineTo(0, 6);
        x.lineTo(-6, 0);
        x.closePath();
        x.stroke();
      } else if (pattern === 3) {
        x.fillStyle = "rgba(255,255,255,.95)";
        [[-8,-7],[-1,-12],[9,-5],[4,8],[-9,7],[10,12]].forEach(([px,py]) => {
          x.beginPath();
          x.arc(px, py, 1.4, 0, 7);
          x.fill();
        });
        x.strokeStyle = "#e7ddff";
        x.beginPath();
        x.moveTo(-10, 8);
        x.lineTo(-3, 1);
        x.lineTo(3, 4);
        x.lineTo(10, -9);
        x.stroke();
      } else if (pattern === 4) {
        x.fillStyle = "#fff";
        x.beginPath();
        x.moveTo(9, -13);
        x.lineTo(-2, -2);
        x.lineTo(5, -1);
        x.lineTo(-8, 14);
        x.lineTo(3, 3);
        x.lineTo(-5, 2);
        x.closePath();
        x.fill();
      }
      x.restore();
      x.fillStyle = "rgba(255,255,255,.72)";
      x.beginPath();
      x.ellipse(-R * 0.38, -R * 0.48, R * 0.24, R * 0.13, -0.55, 0, 7);
      x.fill();
      x.strokeStyle = "rgba(255,255,255,.38)";
      x.lineWidth = 1.2;
      x.beginPath();
      x.arc(0, 0, R - 1.5, 0, 7);
      x.stroke();
      return s;
    }
    const sprites = CFG.COLORS.map((col, c) => {
      if (c === SPECIAL.ICE) return makeBubbleSprite("#dff7ff", 3);
      if (c === SPECIAL.GOLD) return makeBubbleSprite("#ffd700", 2);
      if (c === SPECIAL.BOMB) return makeBubbleSprite("#ff3158", 4);
      if (c === SPECIAL.RAINBOW) return makeBubbleSprite("#d946ef", 4);
      return makeBubbleSprite(col, c % 5);
    });
    function shade(hex, amt) {
      const n = parseInt(hex.slice(1), 16);
      const f = (v) => Math.max(0, Math.min(255, v + amt));
      return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
    }
    function sprite(c, x, y, scale = 1, alpha = 1) {
      ctx.globalAlpha = alpha;
      const s = SZ * scale;
      const floatY = G && G.state === "play"
        ? Math.sin(performance.now() * 0.003 + x * 0.04 + y * 0.02) * 1.15
        : 0;
      ctx.save();
      ctx.shadowColor =
        c === SPECIAL.GOLD ? "rgba(255,215,0,.8)" :
        c === SPECIAL.RAINBOW ? "rgba(217,70,239,.65)" :
        "rgba(77,171,247,.28)";
      ctx.shadowBlur = c >= 7 ? 12 : 5;
      ctx.drawImage(sprites[c], x - s / 2, y - s / 2 + floatY, s, s);
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    /* ----- Game state ----- */
    const store = {
      get: (k) => {
        try {
          return localStorage.getItem(k);
        } catch (e) {
          return null;
        }
      },
      set: (k, v) => {
        try {
          localStorage.setItem(k, v);
        } catch (e) {}
      },
    };
    const LEVEL_COUNT = 15;
    const progressStore = {
      key: "bubbleshoot_level_progress",
      load() {
        try {
          const value = JSON.parse(store.get(this.key));
          const completed = Array.isArray(value?.completed)
            ? value.completed
                .map((level) => Number(level))
                .filter(
                  (level) =>
                    Number.isInteger(level) &&
                    level >= 1 &&
                    level <= LEVEL_COUNT,
                )
            : [];
          const unlocked = Math.max(
            1,
            Math.min(
              LEVEL_COUNT,
              Number.isInteger(value?.unlocked) ? value.unlocked : 1,
            ),
          );
          const completedLevels = [...new Set(completed)];
          const unlockedByCompletion = completedLevels.length
            ? Math.min(
                LEVEL_COUNT,
                Math.max(...completedLevels) + 1,
              )
            : 1;
          const highestUnlocked = Math.max(unlocked, unlockedByCompletion);
          const saved = value?.savedGame;
          const validRows =
            Array.isArray(saved?.rows) &&
            saved.rows.length > 0 &&
            saved.rows.length <= 40 &&
            saved.rows.every(
              (row) =>
                Array.isArray(row) &&
                row.length <= CFG.COLS &&
                row.every(
                  (bubble) =>
                    Number.isInteger(bubble) &&
                    bubble >= -1 &&
                    bubble < CFG.COLORS.length,
                ),
            );
          const savedGame =
            saved &&
            Number.isInteger(saved.level) &&
            saved.level >= 1 &&
            saved.level <= highestUnlocked &&
            (saved.off === 0 || saved.off === 1) &&
            validRows &&
            Number.isFinite(saved.score) &&
            saved.score >= 0 &&
            Number.isInteger(saved.shots) &&
            saved.shots >= 0 &&
            Number.isFinite(saved.angle) &&
            saved.angle >= -Math.PI &&
            saved.angle <= 0 &&
            Number.isInteger(saved.next) &&
            saved.next >= 0 &&
            saved.next < CFG.COLORS.length &&
            Number.isInteger(saved.cur) &&
            saved.cur >= 0 &&
            saved.cur < CFG.COLORS.length
              ? saved
              : null;
          const storedBest = Number(store.get("bubbleshoot_best")) || 0;
          const highestScore =
            Number.isFinite(value?.highestScore) && value.highestScore >= 0
              ? Math.max(value.highestScore, storedBest)
              : storedBest;
          return {
            completed: completedLevels,
            unlocked: highestUnlocked,
            currentLevel: Number.isInteger(value?.currentLevel)
              ? Math.max(1, Math.min(highestUnlocked, value.currentLevel))
              : highestUnlocked,
            highestScore,
            gamesPlayed:
              Number.isInteger(value?.gamesPlayed) && value.gamesPlayed >= 0
                ? value.gamesPlayed
                : 0,
            savedGame,
          };
        } catch (e) {
          return {
            completed: [],
            unlocked: 1,
            currentLevel: 1,
            highestScore: Number(store.get("bubbleshoot_best")) || 0,
            gamesPlayed: 0,
            savedGame: null,
          };
        }
      },
      save(progress) {
        store.set(this.key, JSON.stringify(progress));
      },
    };
    const Progress = progressStore.load();
    const leaderboardStore = {
      key: "bubbleshoot_leaderboard",
      load() {
        try {
          const value = JSON.parse(store.get(this.key));
          if (!Array.isArray(value)) return [];
          const unique = new Map();
          value.forEach((entry) => {
            if (
              !entry ||
              typeof entry.id !== "string" ||
              typeof entry.name !== "string" ||
              !Number.isFinite(entry.score) ||
              entry.score < 0
            ) return;
            const name = entry.name.trim().slice(0, 18);
            if (!name) return;
            const current = unique.get(entry.id);
            if (!current || entry.score > current.score) {
              unique.set(entry.id, { id: entry.id, name, score: entry.score });
            }
          });
          return [...unique.values()];
        } catch (e) {
          return [];
        }
      },
      save(entries) {
        store.set(this.key, JSON.stringify(entries));
      },
    };
    const createPlayerId = () =>
      `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const playerId = store.get("bubbleshoot_player_id") || createPlayerId();
    store.set("bubbleshoot_player_id", playerId);
    let playerName = (store.get("bubbleshoot_player_name") || "Player")
      .trim()
      .slice(0, 18) || "Player";
    let leaderboardEntries = leaderboardStore.load();
    let leaderboardReturnState = "menu";
    let leaderboardReturnOverlay = "start";
    let toastTimer = 0;
    const G = {
      state: "menu",
      level: 1,
      score: 0,
      levelScore: 0,
      best: Progress.highestScore,
      grid: null,
      cur: null,
      next: 0,
      proj: null,
      shots: 0,
      left: 0,
      shift: 0,
      pops: [],
      falls: [],
      parts: [],
      angle: -Math.PI / 2,
      recordNotified: false,
    };

    function sortedLeaderboard() {
      return [...leaderboardEntries].sort(
        (a, b) => b.score - a.score || a.name.localeCompare(b.name),
      );
    }

    function renderLeaderboard() {
      const sorted = sortedLeaderboard();
      const list = $("leaderboardList");
      list.replaceChildren();
      const ownEntry = leaderboardEntries.find((entry) => entry.id === playerId);
      const rank = sorted.findIndex((entry) => entry.id === playerId);
      $("myRank").textContent =
        rank < 0 ? "Play a round to get ranked" : `#${rank + 1} of ${sorted.length}`;
      $("myBest").textContent =
        `Personal best: ${(ownEntry ? ownEntry.score : 0).toLocaleString()}`;
      const topTen = sorted.slice(0, 10);
      if (!topTen.length) {
        const empty = document.createElement("div");
        empty.className = "leader-empty";
        empty.textContent = "No scores yet. Play a round to claim the first spot!";
        list.appendChild(empty);
        return;
      }
      const medals = ["🥇", "🥈", "🥉"];
      topTen.forEach((entry, index) => {
        const row = document.createElement("div");
        row.className = "leader-row";
        if (index < 3) row.classList.add(["medal-gold", "medal-silver", "medal-bronze"][index]);
        if (entry.id === playerId) row.classList.add("current-player");
        row.style.setProperty("--row-index", index);

        const rankCell = document.createElement("span");
        rankCell.className = "leader-rank";
        rankCell.textContent = medals[index] || `${index + 1}`;
        const nameCell = document.createElement("span");
        nameCell.className = "leader-name";
        nameCell.textContent = entry.name;
        if (entry.id === playerId) nameCell.textContent += " (you)";
        const scoreCell = document.createElement("b");
        scoreCell.className = "leader-score";
        scoreCell.textContent = entry.score.toLocaleString();
        row.append(rankCell, nameCell, scoreCell);
        list.appendChild(row);
      });
    }

    function showScoreToast(message) {
      const toast = $("scoreToast");
      toast.textContent = message;
      toast.classList.add("show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.remove("show"), 2400);
    }

    function saveLeaderboardScore() {
      if (G.score <= 0) return;
      const index = leaderboardEntries.findIndex((entry) => entry.id === playerId);
      const previousBest = index >= 0 ? leaderboardEntries[index].score : 0;
      if (G.score <= previousBest) return;
      const entry = { id: playerId, name: playerName, score: G.score };
      if (index >= 0) leaderboardEntries[index] = entry;
      else leaderboardEntries.push(entry);
      leaderboardStore.save(leaderboardEntries);
      if (!G.recordNotified) {
        showScoreToast("🎉 New personal high score!");
        G.recordNotified = true;
      }
      renderLeaderboard();
    }

    function updateHomeProgress() {
      const hasHistory =
        Progress.gamesPlayed > 0 ||
        Progress.completed.length > 0 ||
        Progress.currentLevel > 1;
      $("welcomeMessage").textContent = hasHistory
        ? `Welcome back, ${playerName}!`
        : `Welcome, ${playerName}!`;
      $("continueSummary").textContent =
        `Level ${Progress.currentLevel} · ${Progress.completed.length} of ${LEVEL_COUNT} cleared · ${Progress.gamesPlayed} games played`;
      $("bContinue").textContent = Progress.savedGame
        ? `Continue Level ${Progress.savedGame.level}`
        : "Continue Game";
    }

    function saveGameProgress(saveSnapshot = true, currentLevel = G.level) {
      Progress.currentLevel = Math.max(
        1,
        Math.min(Progress.unlocked, currentLevel),
      );
      Progress.highestScore = Math.max(Progress.highestScore, G.best, G.score);
      if (saveSnapshot && G.grid && !G.proj) {
        Progress.savedGame = {
          level: G.level,
          off: G.grid.off,
          rows: G.grid.rows.map((row) => row.slice()),
          score: G.score,
          shots: G.shots,
          cur: G.cur,
          next: G.next,
          angle: G.angle,
          recordNotified: G.recordNotified,
        };
      } else if (!saveSnapshot) {
        Progress.savedGame = null;
      }
      progressStore.save(Progress);
      updateHomeProgress();
    }

    const pick = () => {
      const p = Logic.present(G.grid);
      return p.length ? p[Math.floor(Math.random() * p.length)] : 0;
    };

    function startLevel(level, keepScore, countGame = true) {
      if (level < 1 || level > LEVEL_COUNT || level > Progress.unlocked) return;
      $("bNext").textContent = "Next level";
      $("bNext").disabled = false;
      Progress.savedGame = null;
      Progress.currentLevel = level;
      if (countGame) Progress.gamesPlayed++;
      G.level = level;
      G.grid = Logic.build(level);
      G.shots = 0;
      G.proj = null;
      G.shift = 0;
      G.pops = [];
      G.falls = [];
      G.parts = [];
      G.cur = null;
      G.next = 0;
      if (!keepScore) {
        G.score = 0;
        G.levelScore = 0;
        G.recordNotified = false;
      } else {
        G.levelScore = G.score;
      }
      G.left = Logic.count(G.grid);
      G.cur = pick();
      G.next = pick();
      G.state = "play";
      showOverlay(null);
      saveGameProgress(true, level);
      Sound.init();
      Sound.playMusic();
    }

    function continueGame() {
      const saved = Progress.savedGame;
      if (!saved) {
        startLevel(Progress.currentLevel || Progress.unlocked, false, true);
        return;
      }
      G.level = saved.level;
      G.grid = {
        off: saved.off,
        rows: saved.rows.map((row) => row.slice()),
      };
      G.score = saved.score;
      G.levelScore = saved.score;
      G.shots = saved.shots;
      G.cur = saved.cur;
      G.next = saved.next;
      G.proj = null;
      G.left = Logic.count(G.grid);
      G.shift = 0;
      G.pops = [];
      G.falls = [];
      G.parts = [];
      G.angle = Number.isFinite(saved.angle) ? saved.angle : -Math.PI / 2;
      G.recordNotified = Boolean(saved.recordNotified);
      G.state = "play";
      saveGameProgress(true, G.level);
      Sound.init();
      Sound.playMusic();
      showOverlay(null);
    }

    function fire() {
      if (G.state !== "play" || G.proj || G.cur === null) return;
      const S = Logic.speedFor(G.level);
      G.proj = {
        x: CFG.CANNON.x,
        y: CFG.CANNON.y,
        vx: Math.cos(G.angle) * S,
        vy: Math.sin(G.angle) * S,
        c: G.cur,
      };
      G.cur = null;
      if (G.proj.c === SPECIAL.BOMB) Sound.fireball();
      else if (G.proj.c === SPECIAL.RAINBOW) Sound.rainbow();
      else Sound.shoot();
    }

    /** Projectile movement in small sub-steps so fast bubbles can't tunnel through others. */
    function stepProj(dt) {
      const p = G.proj,
        n = Math.max(1, Math.ceil((Math.hypot(p.vx, p.vy) * dt) / 6));
      for (let i = 0; i < n; i++) {
        p.x += (p.vx * dt) / n;
        p.y += (p.vy * dt) / n;
        if (p.x < R) {
          p.x = R;
          p.vx = -p.vx;
        } else if (p.x > W - R) {
          p.x = W - R;
          p.vx = -p.vx;
        }
        if (p.y <= R || Logic.hits(G.grid, p.x, p.y)) return land();
      }
    }

    function land() {
      const p = G.proj,
        g = G.grid;
      G.proj = null;
      const { r, c } = Logic.snap(g, p.x, p.y);
      Logic.place(g, r, c, p.c);
      Sound.collision();
      const m = Logic.match(g, r, c);
      if (p.c === SPECIAL.BOMB) {
        const blast = new Set([r + "," + c]);
        for (const [a, b] of Logic.neighbors(g, r, c)) blast.add(a + "," + b);
        for (const key of blast) {
          const [a, b] = key.split(",").map(Number);
          if (g.rows[a][b] >= 0) {
            const q = Logic.pos(g, a, b);
            G.pops.push({ x: q.x, y: q.y, c: g.rows[a][b], t: 0, bomb: true });
            burst(q.x, q.y, SPECIAL.BOMB);
            g.rows[a][b] = -1;
          }
        }
        const fl = Logic.floating(g);
        fl.forEach(([a, b]) => {
          const q = Logic.pos(g, a, b);
          G.falls.push({
            x: q.x,
            y: q.y,
            c: g.rows[a][b],
            vx: (Math.random() - 0.5) * 4,
            vy: -2 - Math.random() * 3,
          });
          g.rows[a][b] = -1;
        });
        G.score += blast.size * 40;
        G.score += fl.length * 25;
        Sound.bomb();
      }
      if (p.c !== SPECIAL.BOMB && m.length >= 3) {
        const goldenCount = m.filter(([a, b]) => g.rows[a][b] === SPECIAL.GOLD).length;
        m.forEach(([a, b]) => {
          const q = Logic.pos(g, a, b);
          G.pops.push({ x: q.x, y: q.y, c: p.c, t: 0 });
          burst(q.x, q.y, p.c);
          g.rows[a][b] = -1;
        });
        const fl = Logic.floating(g);
        fl.forEach(([a, b]) => {
          const q = Logic.pos(g, a, b);
          G.falls.push({
            x: q.x,
            y: q.y,
            c: g.rows[a][b],
            vx: (Math.random() - 0.5) * 3,
            vy: -2 - Math.random() * 2,
          });
          g.rows[a][b] = -1;
        });
        G.score += m.length * 10 + fl.length * 25; // dropping clusters is worth more
        if (goldenCount) {
          G.score += goldenCount * 100;
          Sound.bonus();
        }
        Sound.match(m.length);
        Sound.pop(m.length + fl.length);
      } else if (p.c !== SPECIAL.BOMB) {
        G.shots++;
        const de = Logic.dropEvery(G.level);
        if (de && G.shots % de === 0) addRow();
      }
      Logic.trim(g);
      G.left = Logic.count(g);
      if (G.score > G.best) {
        G.best = G.score;
        store.set("bubbleshoot_best", G.best);
      }
      Progress.highestScore = Math.max(
        Progress.highestScore,
        G.best,
        G.score,
      );
      saveLeaderboardScore();
      if (G.left === 0) return end("win");
      if (Logic.lost(g)) return end("over");
      G.cur = G.next;
      G.next = pick();
      saveGameProgress(true, G.level);
    }

    /** Push a fresh row in at the top (parity offset flips so the hex lattice stays consistent). */
    function addRow() {
      const g = G.grid,
        p = Logic.present(g);
      g.off ^= 1;
      g.rows.unshift(
        Logic.emptyRow(g, 0).map(
          () => p[Math.floor(Math.random() * p.length)] ?? 0,
        ),
      );
      G.shift = -CFG.RH; // slides down visually
    }

    function end(kind) {
      G.state = kind;
      G.cur = null;
      Sound.stopMusic();
      if (kind === "win") {
        if (!Progress.completed.includes(G.level)) {
          Progress.completed.push(G.level);
        }
        if (G.level < LEVEL_COUNT) {
          Progress.unlocked = Math.max(
            Progress.unlocked,
            G.level + 1,
          );
        }
        Progress.currentLevel =
          G.level < LEVEL_COUNT ? G.level + 1 : G.level;
        Progress.savedGame = null;
        renderLevelGrid();
      } else {
        Progress.currentLevel = G.level;
        Progress.savedGame = null;
      }
      saveGameProgress(false, Progress.currentLevel);
      updateHomeProgress();
      kind === "win" ? Sound.win() : Sound.lose();
      $(kind === "win" ? "wScore" : "oScore").textContent = G.score;
      if (kind === "win") {
        const nextButton = $("bNext");
        if (G.level >= LEVEL_COUNT) {
          nextButton.textContent = "Campaign Complete";
          nextButton.disabled = true;
        } else {
          nextButton.textContent = "Next level";
          nextButton.disabled = false;
        }
      }
      setTimeout(() => {
        if (G.state === kind) showOverlay(kind);
      }, 700);
    }

    function burst(x, y, c) {
      if (G.parts.length > 300) return;
      const count = c === SPECIAL.BOMB ? 32 : c === SPECIAL.GOLD ? 18 : 14;
      for (let i = 0; i < count; i++) {
        const a = Math.random() * 6.283,
          s = (c === SPECIAL.BOMB ? 3 : 1.5) + Math.random() * (c === SPECIAL.BOMB ? 7 : 4);
        G.parts.push({
          x,
          y,
          vx: Math.cos(a) * s,
          vy: Math.sin(a) * s - 1,
          life: 1,
          c: CFG.COLORS[c],
        });
      }
    }

    /* ----- Update (dt in 60fps frames) ----- */
    function update(dt) {
      if (G.proj) stepProj(dt);
      G.shift = Math.abs(G.shift) < 0.3 ? 0 : G.shift * Math.pow(0.85, dt);
      for (let i = G.pops.length; i--; ) {
        G.pops[i].t += dt / 16;
        if (G.pops[i].t >= 1) G.pops.splice(i, 1);
      }
      for (let i = G.falls.length; i--; ) {
        const f = G.falls[i];
        f.vy += 0.55 * dt;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        if (f.y > H + 30) G.falls.splice(i, 1);
      }
      for (let i = G.parts.length; i--; ) {
        const q = G.parts[i];
        q.x += q.vx * dt;
        q.y += q.vy * dt;
        q.vy += 0.15 * dt;
        q.life -= dt / 35;
        if (q.life <= 0) G.parts.splice(i, 1);
      }
    }

    /** Trajectory preview: follows wall bounces and stops at the first bubble. */
    function guide() {
      let x = CFG.CANNON.x,
        y = CFG.CANNON.y,
        vx = Math.cos(G.angle) * 6,
        vy = Math.sin(G.angle) * 6,
        k = 0;
      ctx.fillStyle = "rgba(255,255,255,.75)";
      for (let i = 0; i < 260; i++) {
        x += vx;
        y += vy;
        if (x < R) {
          x = R;
          vx = -vx;
        } else if (x > W - R) {
          x = W - R;
          vx = -vx;
        }
        if (y <= R || Logic.hits(G.grid, x, y)) break;
        if (++k % 3 === 0) {
          ctx.globalAlpha = 1 - i / 300;
          ctx.beginPath();
          ctx.arc(x, y, 2.6, 0, 7);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "rgba(255,255,255,.6)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, R - 2, 0, 7);
      ctx.stroke();
    }

    /* ----- Render ----- */
    function draw() {
      ctx.clearRect(0, 0, W, H);
      // lose line
      ctx.setLineDash([10, 8]);
      ctx.strokeStyle = "rgba(255,90,110,.65)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, CFG.LOSE_Y);
      ctx.lineTo(W, CFG.LOSE_Y);
      ctx.stroke();
      ctx.setLineDash([]);
      // grid
      const g = G.grid;
      if (g)
        g.rows.forEach((row, r) =>
          row.forEach((v, c) => {
            if (v >= 0) {
              const p = Logic.pos(g, r, c);
              sprite(v, p.x, p.y + G.shift);
            }
          }),
        );
      G.pops.forEach((p) => {
        // expanding + fading ring/bubble
        sprite(p.c, p.x, p.y, 1 + p.t * 0.5, 1 - p.t);
        ctx.strokeStyle = p.bomb
          ? `rgba(255,149,79,${1 - p.t})`
          : `rgba(255,255,255,${1 - p.t})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(p.x, p.y, R * (0.8 + p.t * 1.6), 0, 7);
        ctx.stroke();
      });
      G.falls.forEach((f) => sprite(f.c, f.x, f.y));
      G.parts.forEach((q) => {
        ctx.globalAlpha = q.life;
        ctx.fillStyle = q.c;
        ctx.beginPath();
        ctx.arc(q.x, q.y, 3 * q.life + 1, 0, 7);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
      if (G.state === "play" && !G.proj && G.cur !== null) guide();
      // cannon
      const cx = CFG.CANNON.x,
        cy = CFG.CANNON.y;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(G.angle + Math.PI / 2);
      ctx.fillStyle = "#cfd8ff";
      ctx.shadowColor = "rgba(0,0,0,.4)";
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.roundRect(-9, -46, 18, 50, 6);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = "rgba(255,255,255,.18)";
      ctx.strokeStyle = "rgba(255,255,255,.4)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy + 6, 34, Math.PI, 0);
      ctx.fill();
      ctx.stroke();
      if (G.cur !== null) sprite(G.cur, cx, cy);
      if (G.proj) sprite(G.proj.c, G.proj.x, G.proj.y);
      // next preview + drop countdown
      ctx.fillStyle = "rgba(255,255,255,.7)";
      ctx.font = "600 11px system-ui";
      ctx.textAlign = "center";
      ctx.fillText("NEXT", 60, 650);
      if (G.state !== "menu") sprite(G.next, 60, 682, 0.85);
      const de = Logic.dropEvery(G.level);
      if (de && G.grid) {
        ctx.textAlign = "right";
        ctx.fillText(`New row in ${de - (G.shots % de)}`, W - 12, 650);
      }
    }

    /* ----- HUD (DOM touched only when a value changes) ----- */
    const hud = { Level: 0, Score: 0, Best: 0, Left: 0 },
      hudEl = {};
    Object.keys(hud).forEach((k) => (hudEl[k] = $("h" + k)));
    function updateHud() {
      const v = { Level: G.level, Score: G.score, Best: G.best, Left: G.left };
      for (const k in v)
        if (hud[k] !== v[k]) {
          hud[k] = v[k];
          hudEl[k].textContent = v[k];
        }
    }

    /* ----- UI / input ----- */
    function showOverlay(id) {
      document
        .querySelectorAll(".overlay")
        .forEach((o) => o.classList.toggle("show", o.id === id));
    }
    function togglePause() {
      if (G.state === "play") {
        G.state = "pause";
        Sound.pauseMusic();
        showOverlay("pause");
      } else if (G.state === "pause") {
        G.state = "play";
        Sound.playMusic();
        showOverlay(null);
      }
    }

    function menu() {
      if (G.grid && !G.proj && (G.state === "play" || G.state === "pause")) {
        saveGameProgress(true, G.level);
      }
      G.state = "menu";
      Sound.stopMusic();
      showOverlay("start");
    }

    function updateAudioControls() {
      const musicButton = $("bMusic");
      const effectsButton = $("bMute");
      musicButton.textContent = Sound.musicEnabled ? "♫" : "♪";
      musicButton.title = `Music ${Sound.musicEnabled ? "on" : "off"}`;
      musicButton.setAttribute("aria-pressed", String(Sound.musicEnabled));
      musicButton.classList.toggle("audio-off", !Sound.musicEnabled);
      effectsButton.textContent = Sound.effectsEnabled ? "🔊" : "🔇";
      effectsButton.title = `Sound effects ${Sound.effectsEnabled ? "on" : "off"}`;
      effectsButton.setAttribute("aria-pressed", String(Sound.effectsEnabled));
      effectsButton.classList.toggle("audio-off", !Sound.effectsEnabled);
      $("musicVolume").value = Math.round(Sound.musicVolume * 100);
      $("effectsVolume").value = Math.round(Sound.effectsVolume * 100);
      $("musicVolumeText").textContent = `${Math.round(Sound.musicVolume * 100)}%`;
      $("effectsVolumeText").textContent = `${Math.round(Sound.effectsVolume * 100)}%`;
    }

    function openLeaderboard() {
      if (G.state === "leaderboard") return;
      leaderboardReturnState = G.state;
      leaderboardReturnOverlay =
        document.querySelector(".overlay.show")?.id || null;
      $("playerName").value = playerName;
      $("playerSaved").textContent = "";
      renderLeaderboard();
      if (G.state === "play") Sound.pauseMusic();
      G.state = "leaderboard";
      showOverlay("leaderboard");
    }

    function closeLeaderboard() {
      G.state = leaderboardReturnState;
      showOverlay(leaderboardReturnOverlay);
      if (G.state === "play") Sound.playMusic();
    }

    function showLevelSelection() {
      if (G.grid && !G.proj && (G.state === "play" || G.state === "pause")) {
        saveGameProgress(true, G.level);
      }
      G.state = "menu";
      Sound.pauseMusic();
      G.proj = null;
      G.cur = null;
      G.next = 0;
      renderLevelGrid();
      showOverlay("levels");
    }

    function renderLevelGrid() {
      const grid = $("levelGrid");
      if (!grid) return;
      grid.innerHTML = "";
      for (let level = 1; level <= LEVEL_COUNT; level++) {
        const button = document.createElement("button");
        const completed = Progress.completed.includes(level);
        const unlocked = level <= Progress.unlocked;
        button.type = "button";
        button.className =
          "level-btn" +
          (completed ? " completed" : "") +
          (!unlocked ? " locked" : "");
        button.disabled = !unlocked;
        button.setAttribute(
          "aria-label",
          unlocked
            ? `Level ${level}${completed ? ", completed" : ", unlocked"}`
            : `Level ${level}, locked`,
        );
        button.innerHTML = unlocked
          ? `<span class="level-number">${level}</span><span class="level-status">${completed ? "✓ Cleared" : "Unlocked"}</span>`
          : `<span class="level-lock" aria-hidden="true">🔒</span><span class="level-number">${level}</span><span class="level-status">Locked</span>`;
        if (unlocked) {
          button.addEventListener("click", () => {
            G.score = 0;
            G.levelScore = 0;
            startLevel(level, false);
          });
        }
        grid.appendChild(button);
      }
      const completedCount = Progress.completed.length;
      $("levelProgressText").textContent =
        `${completedCount} / ${LEVEL_COUNT}`;
      $("levelProgressBar").style.width =
        `${(completedCount / LEVEL_COUNT) * 100}%`;
    }

    function resetProgress() {
      const confirmed = window.confirm(
        "Reset your current level, unlocked levels, completed levels, high score, and games played? Your player name and audio settings will be kept.",
      );
      if (!confirmed) return;
      Progress.completed = [];
      Progress.unlocked = 1;
      Progress.currentLevel = 1;
      Progress.highestScore = 0;
      Progress.gamesPlayed = 0;
      Progress.savedGame = null;
      G.level = 1;
      G.score = 0;
      G.levelScore = 0;
      G.best = 0;
      G.grid = null;
      G.cur = null;
      G.next = 0;
      G.proj = null;
      G.left = 0;
      G.shots = 0;
      G.pops = [];
      G.falls = [];
      G.parts = [];
      G.recordNotified = false;
      G.state = "menu";
      leaderboardEntries = leaderboardEntries.filter(
        (entry) => entry.id !== playerId,
      );
      leaderboardStore.save(leaderboardEntries);
      store.set("bubbleshoot_best", "0");
      saveGameProgress(false, 1);
      Sound.stopMusic();
      renderLevelGrid();
      renderLeaderboard();
      showOverlay("start");
    }

    document.querySelectorAll("[data-lvl]").forEach((b) =>
      b.addEventListener("click", () => {
        Sound.init();
        G.score = G.levelScore = 0;
        startLevel(+b.dataset.lvl, true);
      }),
    );
    document
      .querySelectorAll("[data-act]")
      .forEach((b) =>
        b.addEventListener("click", () =>
          b.dataset.act === "menu"
            ? showLevelSelection()
            : startLevel(G.level, false),
        ),
      );
    $("playerForm").addEventListener("submit", (event) => {
      event.preventDefault();
      const input = $("playerName");
      const name = input.value.trim().slice(0, 18);
      if (!name) {
        $("playerSaved").textContent = "Please enter a name to save.";
        input.focus();
        return;
      }
      playerName = name;
      store.set("bubbleshoot_player_name", playerName);
      const ownEntry = leaderboardEntries.find((entry) => entry.id === playerId);
      if (ownEntry) {
        ownEntry.name = playerName;
        leaderboardStore.save(leaderboardEntries);
      }
      $("playerSaved").textContent = `Name saved as ${playerName}.`;
      renderLeaderboard();
      updateHomeProgress();
    });
    $("bContinue").onclick = continueGame;
    $("bResetProgress").onclick = resetProgress;
    $("bLeaderboardHud").onclick = openLeaderboard;
    $("bLeaderboardBack").onclick = closeLeaderboard;
    $("bLevels").onclick = showLevelSelection;
    $("bLevelClose").onclick = menu;
    $("bHome").onclick = menu;
    $("bMenu").onclick = showLevelSelection;
    $("bResume").onclick = togglePause;
    $("bPause").onclick = togglePause;
    $("bRestart").onclick = () => G.grid && startLevel(G.level, false);
    $("bNext").onclick = () => startLevel(G.level + 1, true, false);
    $("bMusic").onclick = () => {
      Sound.init();
      Sound.setMusicEnabled(!Sound.musicEnabled);
      updateAudioControls();
    };
    $("bMute").onclick = () => {
      Sound.setEffectsEnabled(!Sound.effectsEnabled);
      updateAudioControls();
    };
    $("bAudioSettings").onclick = () => {
      const panel = $("audioPanel");
      panel.hidden = !panel.hidden;
      $("bAudioSettings").setAttribute("aria-expanded", String(!panel.hidden));
    };
    $("bAudioClose").onclick = () => {
      $("audioPanel").hidden = true;
      $("bAudioSettings").setAttribute("aria-expanded", "false");
    };
    $("musicVolume").oninput = (event) => {
      Sound.setVolume("music", Number(event.target.value) / 100);
      updateAudioControls();
    };
    $("effectsVolume").oninput = (event) => {
      Sound.setVolume("effects", Number(event.target.value) / 100);
      updateAudioControls();
    };
    updateAudioControls();
    updateHomeProgress();
    addEventListener("keydown", (e) => {
      if (e.key === "p" || e.key === "P" || e.key === "Escape") togglePause();
    });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden && G.state === "play") {
          if (G.grid && !G.proj) saveGameProgress(true, G.level);
          togglePause();
        }
      },
    );
    addEventListener("beforeunload", () => {
      if (G.grid && !G.proj && (G.state === "play" || G.state === "pause")) {
        saveGameProgress(true, G.level);
      }
    });

    function aim(e) {
      const r = cv.getBoundingClientRect(),
        lim = 0.17;
      const x = ((e.clientX - r.left) * W) / r.width,
        y = ((e.clientY - r.top) * H) / r.height;
      let a = Math.atan2(y - CFG.CANNON.y, x - CFG.CANNON.x);
      if (a > 0) a = x < CFG.CANNON.x ? -Math.PI + lim : -lim; // pointer below cannon: clamp to nearest side
      G.angle = Math.max(-Math.PI + lim, Math.min(-lim, a));
    }
    cv.addEventListener("pointerdown", (e) => {
      Sound.init();
      aim(e);
    });
    cv.addEventListener("pointermove", aim);
    cv.addEventListener("pointerup", (e) => {
      aim(e);
      fire();
    });

    function resize() {
      // keep 480x720 aspect, scale to fit, crisp on hi-dpi
      const hh = $("hud").offsetHeight,
        s = Math.min((innerWidth - 16) / W, (innerHeight - hh - 32) / H);
      const st = $("stage");
      st.style.width = W * s + "px";
      st.style.height = H * s + "px";
      const dpr = Math.min(devicePixelRatio || 1, 2);
      cv.width = W * s * dpr;
      cv.height = H * s * dpr;
      ctx.setTransform(cv.width / W, 0, 0, cv.height / H, 0, 0);
    }
    addEventListener("resize", resize);
    resize();

    /* ----- Main loop ----- */
    let last = performance.now();
    (function loop(t) {
      const dt = Math.min(2.5, (t - last) / 16.667);
      last = t;
      if (G.state === "play" || G.state === "win" || G.state === "over")
        update(dt);
      draw();
      updateHud();
      requestAnimationFrame(loop);
    })(last);

    window.__game = G; // handy for debugging in the console
  })();
