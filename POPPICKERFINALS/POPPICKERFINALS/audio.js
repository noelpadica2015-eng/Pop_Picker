// Pop Picker — Procedural Web Audio Engine
// Zero external audio files. Safe AudioContext.resume() on user gesture.
// Classroom Audio Rule: Student devices NEVER play BGM or main host game SFX;
// they only play a short celebratory chime on their own turn (when unmuted).

const VOL_KEY = "pp_hub_vol_v2";

const ROOTS = [110, 110, 87.31, 98]; // A, A, F, G
const CHORDS = [
  [440, 523.25, 659.25],
  [440, 523.25, 659.25],
  [349.23, 440, 523.25],
  [392, 493.88, 587.33],
];

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.sfxBus = null;
    this.role = "landing"; // 'landing' | 'host' | 'student'
    this.soundOn = true;
    this.vol = this._loadVol();
    this._lastJoinSfxAt = 0;
    this._lastWheelTickAt = 0;
    this.bgm = {
      timer: null,
      gain: null,
      step: 0,
      nextTime: 0,
      hatBuf: null,
      intensityFn: () => 0,
    };
  }

  _loadVol() {
    try {
      const parsed = JSON.parse(localStorage.getItem(VOL_KEY));
      return {
        music: typeof parsed?.music === "number" ? parsed.music : 0.45,
        sfx: typeof parsed?.sfx === "number" ? parsed.sfx : 0.8,
      };
    } catch {
      return { music: 0.45, sfx: 0.8 };
    }
  }

  _saveVol() {
    try {
      localStorage.setItem(VOL_KEY, JSON.stringify(this.vol));
    } catch {}
  }

  setRole(role) {
    this.role = role;
    if (role === "student") {
      this.musicStop();
    }
  }

  setSoundOn(on) {
    this.soundOn = Boolean(on);
    if (!this.soundOn) {
      this.musicStop();
    }
  }

  setMusicVolume(v) {
    this.vol.music = Math.max(0, Math.min(1, v));
    if (this.bgm.gain && this.ctx) {
      this.bgm.gain.gain.setTargetAtTime(0.55 * this.vol.music, this.ctx.currentTime, 0.05);
    }
    this._saveVol();
  }

  setSfxVolume(v) {
    this.vol.sfx = Math.max(0, Math.min(1, v));
    if (this.sfxBus && this.ctx) {
      this.sfxBus.gain.setTargetAtTime(this.vol.sfx, this.ctx.currentTime, 0.02);
    }
    this._saveVol();
  }

  _ensureCtx() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    if (!this.sfxBus && this.ctx) {
      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = this.vol.sfx;
      this.sfxBus.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  unlock() {
    this._ensureCtx();
  }

  _canPlayHostSfx() {
    return this.soundOn && this.role !== "student";
  }

  _tone(freq, start, dur, type = "sine", gainVal = 0.15, slideTo = null, bypassStudentGate = false) {
    if (!this.soundOn) return;
    if (!bypassStudentGate && this.role === "student") return;
    const a = this._ensureCtx();
    if (!a) return;
    const t = a.currentTime + start;
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(20, freq), t);
    if (slideTo) {
      o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + Math.max(0.01, dur));
    }
    g.gain.setValueAtTime(Math.max(0.001, gainVal), t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + Math.max(0.015, dur));
    o.connect(g).connect(this.sfxBus);
    o.onended = () => {
      try { o.disconnect(); g.disconnect(); } catch {}
    };
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  _noise(dur, gainVal = 0.25, filterFreq = null, filterType = "bandpass", filterEnd = null) {
    if (!this._canPlayHostSfx()) return;
    const a = this._ensureCtx();
    if (!a) return;
    const len = Math.max(1, Math.floor(a.sampleRate * dur));
    const buf = a.createBuffer(1, len, a.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = a.createBufferSource();
    src.buffer = buf;
    const g = a.createGain();
    g.gain.setValueAtTime(gainVal, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);

    if (filterFreq) {
      const f = a.createBiquadFilter();
      f.type = filterType;
      f.frequency.setValueAtTime(filterFreq, a.currentTime);
      if (filterEnd) {
        f.frequency.exponentialRampToValueAtTime(Math.max(40, filterEnd), a.currentTime + dur);
      }
      f.Q.value = 1.6;
      src.connect(f).connect(g).connect(this.sfxBus);
      src.onended = () => {
        try { src.disconnect(); f.disconnect(); g.disconnect(); } catch {}
      };
    } else {
      src.connect(g).connect(this.sfxBus);
      src.onended = () => {
        try { src.disconnect(); g.disconnect(); } catch {}
      };
    }
    src.start();
  }

  // ---- SFX Library ----
  click() {
    this._tone(680, 0, 0.045, "triangle", 0.08, 480);
  }

  lobbyJoin() {
    // 150ms cooldown prevents audio clipping during 30–100 student join storms
    const now = performance.now();
    if (now - this._lastJoinSfxAt < 150) return;
    this._lastJoinSfxAt = now;
    this._tone(523.25, 0, 0.09, "sine", 0.14, 659.25);
    this._tone(783.99, 0.075, 0.14, "triangle", 0.14, 1046.5);
  }

  balloonInflate() {
    this._tone(190, 0, 0.45, "sawtooth", 0.05, 620);
  }

  balloonPop() {
    this._noise(0.11, 0.36, 1200, "bandpass");
    this._tone(310, 0, 0.08, "square", 0.11, 75);
  }

  wheelTick(speedNorm = 0.5) {
    // Rate-limit ticks to ~24/sec so 100-slice wheels sound crisp instead of buzzing
    const now = performance.now();
    if (now - this._lastWheelTickAt < 42) return;
    this._lastWheelTickAt = now;
    // Crisp wooden peg click; pitch slightly brighter when spinning fast
    const base = 760 + Math.min(1, Math.max(0, speedNorm)) * 340;
    this._tone(base, 0, 0.028, "triangle", 0.12, base * 0.45);
    this._noise(0.018, 0.09, 2600, "highpass");
  }

  dartWhoosh() {
    this._noise(0.19, 0.28, 2600, "bandpass", 420);
    this._tone(520, 0, 0.16, "sine", 0.06, 210);
  }

  dartThud() {
    // Sharp wooden dartboard impact
    this._tone(155, 0, 0.11, "sine", 0.36, 48);
    this._tone(340, 0, 0.055, "triangle", 0.22, 110);
    this._noise(0.06, 0.32, 900, "lowpass");
  }

  countdownBeep(finalGo = false) {
    if (finalGo) {
      this._tone(880, 0, 0.22, "triangle", 0.22);
      this._tone(1174.66, 0.06, 0.32, "sine", 0.18);
    } else {
      this._tone(523.25, 0, 0.13, "triangle", 0.18);
    }
  }

  raceBoost() {
    this._tone(420, 0, 0.14, "sine", 0.09, 980);
  }

  cardChime() {
    this._tone(659.25, 0, 0.25, "sine", 0.14);
    this._tone(880, 0.09, 0.3, "triangle", 0.14);
    this._tone(1318.5, 0.18, 0.45, "sine", 0.15);
  }

  timerTick(urgent = false) {
    this._tone(urgent ? 980 : 660, 0, 0.055, "triangle", urgent ? 0.18 : 0.1, urgent ? 740 : 520);
  }

  timerEnd() {
    this._tone(440, 0, 0.18, "sawtooth", 0.14, 380);
    this._tone(349.23, 0.2, 0.35, "sawtooth", 0.14, 293.66);
  }

  winFanfare() {
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
      this._tone(f, i * 0.095, 0.32, "triangle", 0.17);
    });
    this._tone(1567.98, 0.52, 0.75, "sine", 0.14);
    this._tone(1046.5, 0.52, 0.75, "sine", 0.11);
  }

  // Allowed on Student devices ONLY when it's specifically their turn!
  studentTurnChime() {
    if (!this.soundOn) return;
    this._tone(659.25, 0, 0.18, "sine", 0.18, null, true);
    this._tone(880, 0.11, 0.22, "triangle", 0.18, null, true);
    this._tone(1046.5, 0.22, 0.42, "sine", 0.2, null, true);
  }

  // ---- Background Music (Host-only, live synthesized upbeat groove) ----
  _musicBpm() {
    const p = Math.max(0, Math.min(1, Number(this.bgm.intensityFn?.() || 0)));
    return 118 + p * 46;
  }

  _mtone(freq, t, dur, type, vol) {
    const a = this.ctx;
    if (!a || !this.bgm.gain) return;
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.bgm.gain);
    o.onended = () => {
      try { o.disconnect(); g.disconnect(); } catch {}
    };
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  _mkick(t) {
    const a = this.ctx;
    if (!a || !this.bgm.gain) return;
    const o = a.createOscillator();
    const g = a.createGain();
    o.frequency.setValueAtTime(145, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.13);
    g.gain.setValueAtTime(0.45, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    o.connect(g).connect(this.bgm.gain);
    o.onended = () => {
      try { o.disconnect(); g.disconnect(); } catch {}
    };
    o.start(t);
    o.stop(t + 0.17);
  }

  _mhat(t) {
    const a = this.ctx;
    if (!a || !this.bgm.gain) return;
    if (!this.bgm.hatBuf) {
      this.bgm.hatBuf = a.createBuffer(1, Math.floor(a.sampleRate * 0.04), a.sampleRate);
      const d = this.bgm.hatBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    }
    const s = a.createBufferSource();
    const f = a.createBiquadFilter();
    const g = a.createGain();
    s.buffer = this.bgm.hatBuf;
    f.type = "highpass";
    f.frequency.value = 7000;
    g.gain.value = 0.1;
    s.connect(f).connect(g).connect(this.bgm.gain);
    s.onended = () => {
      try { s.disconnect(); f.disconnect(); g.disconnect(); } catch {}
    };
    s.start(t);
  }

  _playStep(s, t) {
    const bar = Math.floor(s / 16);
    const i = s % 16;
    const root = ROOTS[bar];
    const chord = CHORDS[bar];
    if (i % 4 === 0) this._mkick(t);
    if (i % 2 === 1) this._mhat(t);
    if (i % 2 === 0) this._mtone(root * (i % 8 === 6 ? 2 : 1), t, 0.13, "sawtooth", 0.06);
    this._mtone(chord[[0, 1, 2, 1][i % 4]] * (i >= 8 ? 2 : 1), t, 0.08, "square", 0.03);
    if (Number(this.bgm.intensityFn?.() || 0) >= 0.85 && i % 4 === 2) {
      this._mtone(1568, t, 0.07, "triangle", 0.06);
    }
  }

  musicStart(intensityFn = () => 0) {
    if (!this._canPlayHostSfx() || this.vol.music <= 0.01) return;
    this.bgm.intensityFn = intensityFn;
    if (this.bgm.timer) return;
    const a = this._ensureCtx();
    if (!a) return;
    this.bgm.gain = a.createGain();
    this.bgm.gain.gain.value = 0.55 * this.vol.music;
    this.bgm.gain.connect(a.destination);
    this.bgm.step = 0;
    this.bgm.nextTime = a.currentTime + 0.08;
    this.bgm.timer = setInterval(() => {
      if (!this.ctx || !this.bgm.gain) return;
      while (this.bgm.nextTime < this.ctx.currentTime + 0.12) {
        this._playStep(this.bgm.step, this.bgm.nextTime);
        this.bgm.nextTime += 60 / this._musicBpm() / 4;
        this.bgm.step = (this.bgm.step + 1) % 64;
      }
    }, 25);
  }

  musicStop() {
    if (!this.bgm.timer) return;
    clearInterval(this.bgm.timer);
    this.bgm.timer = null;
    const g = this.bgm.gain;
    this.bgm.gain = null;
    if (g && this.ctx) {
      try {
        g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
        setTimeout(() => {
          try { g.disconnect(); } catch {}
        }, 450);
      } catch {}
    }
  }
}

export const audioEngine = new AudioEngine();
