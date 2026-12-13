// Game 1: Dart Wheel (Hero Mode — Offscreen-Cached 60fps Canvas + Live Aiming Pill + Physics-Stuck Dart)
// Scales smoothly from 1 to 120+ students at 60fps via offscreen bitmap caching.

import { audioEngine } from "../audio.js";

// High-contrast alternating classroom palette (balanced natural saturation)
const WHEEL_COLORS = [
  "#4db3f0", // sky-deep
  "#ffd23f", // sun
  "#ff6b5e", // coral
  "#5fd8a8", // mint
  "#b891f2", // lavender
  "#ff9f5a", // peach
];

const TAU = Math.PI * 2;
const TARGET_ANGLE = -Math.PI / 2; // 12 o'clock aiming reticle

function normalizeAngle(a) {
  let r = a % TAU;
  if (r < 0) r += TAU;
  return r;
}

function getSliceColors(n) {
  if (n <= 0) return [];
  const colors = [];
  for (let i = 0; i < n; i++) {
    colors.push(WHEEL_COLORS[i % WHEEL_COLORS.length]);
  }
  // Guarantee last wedge never blends into first wedge
  if (n > 1 && colors[n - 1] === colors[0]) {
    colors[n - 1] = WHEEL_COLORS[(n + 2) % WHEEL_COLORS.length];
    if (n > 2 && colors[n - 1] === colors[n - 2]) {
      colors[n - 1] = WHEEL_COLORS[(n + 3) % WHEEL_COLORS.length];
    }
  }
  return colors;
}

function textColorForBg(hex) {
  const lightBgs = new Set(["#ffd23f", "#5fd8a8", "#4db3f0", "#ff9f5a"]);
  return lightBgs.has(hex.toLowerCase()) ? "#1d3557" : "#ffffff";
}

function shortWheelName(name, sliceCount) {
  const clean = String(name || "").trim();
  const maxChars = sliceCount >= 40 ? 11 : sliceCount >= 20 ? 13 : 16;
  if (clean.length <= maxChars) return clean;
  return clean.slice(0, maxChars - 1).trimEnd() + "…";
}

export class DartWheelGame {
  constructor() {
    this.container = null;
    this.callbacks = {};
    this.students = [];
    this.totalStudentsCount = 0;
    this.canvas = null;
    this.ctx = null;
    this.rafId = null;
    this.resizeObs = null;

    // Offscreen cached wheel bitmap (rebuilt ONLY on roster or radius change!)
    this.wheelCache = document.createElement("canvas");
    this.wheelCacheCtx = this.wheelCache.getContext("2d");
    this.cacheDirty = true;
    this.cachedRadius = 0;
    this.cachedDpr = 1;

    // Wheel & Dart state
    this.state = "idle"; // 'idle' | 'spinning' | 'flying' | 'stuck' | 'won'
    this.autoDart = false;
    this.fastSpeed = false;
    this.wheelAngle = 0;
    this.angularVelocity = 0;
    this.lastFrameTime = 0;
    this.lastPegIndex = -1;
    this.lastAimedIndex = -1;

    this.autoFireAt = 0;
    this.flyStartTime = 0;
    this.flyDuration = 175;

    this.stuckDart = null; // { localAngle, radiusRatio }
    this.winnerIndex = -1;
    this.winTriggerTimeout = null;

    this.shakeAmount = 0;
    this.sparks = [];

    this._onKeyDown = this._onKeyDown.bind(this);
    this._loop = this._loop.bind(this);
  }

  mount(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    container.innerHTML = `
      <div class="dw-wrap">
        <div class="dw-top-controls">
          <div class="dw-pill-group" role="group" aria-label="Dart mode">
            <button type="button" class="dw-pill active" data-dw-mode="manual" aria-pressed="true">🎯 Manual Shoot</button>
            <button type="button" class="dw-pill" data-dw-mode="auto" aria-pressed="false">⚡ Quick Auto-Dart</button>
          </div>
          <div id="dwAimPill" class="dw-aim-pill" aria-live="off">
            <span class="dw-aim-label">AIMING AT:</span>
            <strong id="dwAimName">—</strong>
          </div>
          <div class="dw-pill-group" role="group" aria-label="Wheel speed">
            <button type="button" class="dw-pill active" data-dw-speed="normal" aria-pressed="true">Normal</button>
            <button type="button" class="dw-pill" data-dw-speed="fast" aria-pressed="false">Turbo</button>
          </div>
        </div>

        <div class="dw-stage" id="dwStage">
          <canvas id="dwCanvas" class="dw-canvas" aria-label="Dart Wheel"></canvas>
          <div id="dwEmpty" class="game-empty hidden">
            <div class="game-empty-icon">🎯</div>
            <h3>No unpicked students left!</h3>
            <p id="dwEmptySub">Waiting for students to join—or reset the picked pool for a fresh round.</p>
            <button type="button" id="dwEmptyReset" class="btn coral small">🔄 Reset Picked Pool</button>
          </div>
        </div>

        <div class="dw-actions game-dock-bar">
          <button type="button" id="dwMainBtn" class="btn coral dw-cta">🎡 SPIN WHEEL</button>
          <span id="dwHint" class="dw-hint">Press Spacebar or click the wheel to throw the dart while spinning!</span>
        </div>
      </div>
    `;

    this.canvas = container.querySelector("#dwCanvas");
    this.ctx = this.canvas.getContext("2d");
    this.stageEl = container.querySelector("#dwStage");
    this.emptyEl = container.querySelector("#dwEmpty");
    this.emptySubEl = container.querySelector("#dwEmptySub");
    this.emptyResetBtn = container.querySelector("#dwEmptyReset");
    this.mainBtn = container.querySelector("#dwMainBtn");
    this.hintEl = container.querySelector("#dwHint");
    this.aimPillEl = container.querySelector("#dwAimPill");
    this.aimNameEl = container.querySelector("#dwAimName");

    container.querySelectorAll("[data-dw-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (this.state !== "idle") return;
        this.autoDart = btn.dataset.dwMode === "auto";
        container.querySelectorAll("[data-dw-mode]").forEach((b) => {
          const active = (b.dataset.dwMode === "auto") === this.autoDart;
          b.classList.toggle("active", active);
          b.setAttribute("aria-pressed", String(active));
        });
        this._syncUI();
      });
    });

    container.querySelectorAll("[data-dw-speed]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.fastSpeed = btn.dataset.dwSpeed === "fast";
        container.querySelectorAll("[data-dw-speed]").forEach((b) => {
          const active = (b.dataset.dwSpeed === "fast") === this.fastSpeed;
          b.classList.toggle("active", active);
          b.setAttribute("aria-pressed", String(active));
        });
      });
    });

    this.mainBtn.addEventListener("click", () => {
      audioEngine.unlock();
      if (this.state === "idle") {
        this.startSpin();
      } else if (this.state === "spinning" && !this.autoDart) {
        this.shootDart();
      }
    });

    this.canvas.addEventListener("click", () => {
      audioEngine.unlock();
      if (this.state === "spinning" && !this.autoDart) {
        this.shootDart();
      } else if (this.state === "idle" && this.students.length > 0) {
        this.startSpin();
      }
    });

    this.emptyResetBtn.addEventListener("click", () => {
      this.callbacks.onRequestResetPool?.();
    });

    window.addEventListener("keydown", this._onKeyDown);

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObs = new ResizeObserver(() => this.resize());
      this.resizeObs.observe(this.stageEl);
    }

    this.resize();
    this._syncUI();
    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame(this._loop);
  }

  _onKeyDown(e) {
    if (e.code !== "Space") return;
    const tag = (document.activeElement?.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (this.callbacks.isModalOpen?.()) return;

    if (this.state === "spinning" && !this.autoDart) {
      e.preventDefault();
      audioEngine.unlock();
      this.shootDart();
    } else if (this.state === "idle" && this.students.length > 0) {
      e.preventDefault();
      audioEngine.unlock();
      this.startSpin();
    }
  }

  updateRoster(unpickedStudents, totalStudentsCount = unpickedStudents.length) {
    this.students = [...unpickedStudents];
    this.totalStudentsCount = totalStudentsCount;
    this.cacheDirty = true;
    this.lastAimedIndex = -1;

    if (this.students.length === 0 || this.state === "won") {
      this.reset();
    }

    const hasNone = this.students.length === 0;
    this.emptyEl?.classList.toggle("hidden", !hasNone);
    this.canvas?.classList.toggle("hidden", hasNone);

    if (hasNone) {
      this.aimNameEl.textContent = "—";
      if (totalStudentsCount === 0) {
        this.emptySubEl.textContent = "Share the Class Code or QR code—students will appear on the wheel live!";
        this.emptyResetBtn.classList.add("hidden");
      } else {
        this.emptySubEl.textContent = "Everyone has had a turn! Reset the picked pool to spin again.";
        this.emptyResetBtn.classList.remove("hidden");
      }
    } else {
      this._updateAimPill(true);
    }

    this._syncUI();
  }

  reset() {
    clearTimeout(this.winTriggerTimeout);
    this.winTriggerTimeout = null;
    this.state = "idle";
    this.angularVelocity = 0;
    this.stuckDart = null;
    this.winnerIndex = -1;
    this.shakeAmount = 0;
    this.sparks = [];
    this.autoFireAt = 0;
    this.lastAimedIndex = -1;
    audioEngine.musicStop();
    this.aimPillEl?.classList.remove("locked-hit");
    this._updateAimPill(true);
    this._syncUI();
  }

  startSpin() {
    if (this.students.length === 0 || this.state !== "idle") return;
    clearTimeout(this.winTriggerTimeout);
    this.state = "spinning";
    this.stuckDart = null;
    this.winnerIndex = -1;
    this.sparks = [];
    this.aimPillEl?.classList.remove("locked-hit");

    const baseVel = this.fastSpeed ? 9.2 : 6.0;
    this.angularVelocity = baseVel + Math.random() * 1.4;
    this.lastPegIndex = this._currentTargetIndex();

    this.autoFireAt = this.autoDart ? performance.now() + 2100 + Math.random() * 900 : 0;

    audioEngine.musicStart(() => (this.state === "spinning" ? 0.55 : 0.25));
    this.callbacks.onStatus?.("🎯 Teacher is spinning the Dart Wheel!", "round_started");
    this._syncUI();
  }

  shootDart() {
    if (this.state !== "spinning") return;
    this.state = "flying";
    this.flyStartTime = performance.now();
    this.autoFireAt = 0;
    audioEngine.dartWhoosh();
    this._syncUI();
  }

  _impactDart() {
    const n = this.students.length;
    if (n === 0) {
      this.reset();
      return;
    }

    // Exact deterministic physics: local angle currently under the reticle!
    const localAngle = normalizeAngle(TARGET_ANGLE - this.wheelAngle);
    const sliceAngle = TAU / n;
    const hitIndex = Math.floor(localAngle / sliceAngle) % n;

    this.stuckDart = { localAngle, radiusRatio: 0.62 };
    this.winnerIndex = hitIndex;
    this.state = "stuck";
    this.shakeAmount = 7;

    audioEngine.dartThud();

    const hitStudent = this.students[hitIndex];
    if (hitStudent && this.aimPillEl) {
      this.aimPillEl.classList.add("locked-hit");
      this.aimPillEl.querySelector(".dw-aim-label").textContent = "🎯 HIT:";
      this.aimNameEl.textContent = `${hitStudent.avatar ? hitStudent.avatar + " " : ""}${hitStudent.display_name}`;
    }

    const { cx, cy, radius } = this._geometry();
    const ix = cx + Math.cos(TARGET_ANGLE) * (radius * 0.62);
    const iy = cy + Math.sin(TARGET_ANGLE) * (radius * 0.62);
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * TAU;
      const spd = 70 + Math.random() * 185;
      this.sparks.push({
        x: ix,
        y: iy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        color: WHEEL_COLORS[i % WHEEL_COLORS.length],
        size: 3 + Math.random() * 4.5,
        life: 1,
      });
    }

    this.angularVelocity = Math.max(this.angularVelocity * 0.72, 2.7);
    this._syncUI();
  }

  _currentTargetIndex() {
    const n = this.students.length;
    if (n <= 1) return 0;
    const local = normalizeAngle(TARGET_ANGLE - this.wheelAngle);
    return Math.floor(local / (TAU / n)) % n;
  }

  _updateAimPill(force = false) {
    if (!this.aimPillEl || !this.aimNameEl) return;
    if (this.state === "stuck" || this.state === "won") return; // Keep locked HIT name!
    const n = this.students.length;
    if (n === 0) {
      this.aimNameEl.textContent = "—";
      return;
    }
    const idx = this._currentTargetIndex();
    if (!force && idx === this.lastAimedIndex) return;
    this.lastAimedIndex = idx;
    const s = this.students[idx];
    this.aimPillEl.querySelector(".dw-aim-label").textContent = "AIMING AT:";
    this.aimNameEl.textContent = s ? `${s.avatar ? s.avatar + " " : ""}${s.display_name}` : "—";
  }

  _syncUI() {
    if (!this.mainBtn) return;
    const n = this.students.length;
    this.container?.querySelectorAll("[data-dw-mode]").forEach((b) => {
      b.disabled = this.state !== "idle";
    });

    if (n === 0) {
      this.mainBtn.disabled = true;
      this.mainBtn.textContent = "🎡 SPIN WHEEL";
      this.mainBtn.className = "btn coral dw-cta";
      this.hintEl.textContent = "Add or wait for students to join before spinning.";
      return;
    }

    if (this.state === "idle") {
      this.mainBtn.disabled = false;
      this.mainBtn.textContent = this.autoDart ? "🎯 SPIN & AUTO-DART" : "🎡 SPIN WHEEL";
      this.mainBtn.className = "btn mint dw-cta";
      this.hintEl.textContent = this.autoDart
        ? `Quick Auto-Dart (${n} on wheel) — fires automatically after 2–3s.`
        : `${n} on wheel • Click SPIN WHEEL (or Spacebar), then SHOOT DART!`;
    } else if (this.state === "spinning") {
      if (this.autoDart) {
        this.mainBtn.disabled = true;
        this.mainBtn.textContent = "🎯 Aiming Auto-Dart...";
        this.mainBtn.className = "btn coral dw-cta pulse";
        this.hintEl.textContent = "Auto-Dart will fire any second now...";
      } else {
        this.mainBtn.disabled = false;
        this.mainBtn.textContent = "🎯 SHOOT DART! (Space)";
        this.mainBtn.className = "btn coral dw-cta pulse";
        this.hintEl.textContent = "Click SHOOT DART, press Spacebar, or tap directly on the wheel!";
      }
    } else if (this.state === "flying" || this.state === "stuck") {
      this.mainBtn.disabled = true;
      this.mainBtn.textContent = "🎯 Dart Stuck! Slowing Down...";
      this.mainBtn.className = "btn ghost dw-cta";
      this.hintEl.textContent = "Watch the stuck dart decelerate with the wheel!";
    } else if (this.state === "won") {
      this.mainBtn.disabled = true;
      this.mainBtn.textContent = "🎉 Winner Selected!";
      this.mainBtn.className = "btn mint dw-cta";
    }
  }

  resize() {
    if (!this.canvas || !this.stageEl) return;
    const rect = this.stageEl.getBoundingClientRect();
    const w = Math.max(280, Math.floor(rect.width));
    const h = Math.max(260, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cssWidth = w;
    this.cssHeight = h;
    this.dpr = dpr;
    this.cacheDirty = true;
  }

  _geometry() {
    const w = this.cssWidth || 500;
    const h = this.cssHeight || 400;
    const radius = Math.max(95, Math.min(w, h) * 0.435);
    return { cx: w / 2, cy: h / 2 + 6, radius };
  }

  // ---- Offscreen Bitmap Cache (Rebuilt ONLY when roster or size changes!) ----
  _rebuildWheelCache(radius) {
    const n = this.students.length;
    if (n === 0) return;

    const dpr = this.dpr || Math.min(window.devicePixelRatio || 1, 2);
    const pad = 20;
    const size = Math.ceil((radius + pad) * 2);

    this.wheelCache.width = Math.ceil(size * dpr);
    this.wheelCache.height = Math.ceil(size * dpr);
    const c = this.wheelCacheCtx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, size, size);

    const half = size / 2;
    c.save();
    c.translate(half, half);

    // Outer white rim + crisp ink outline
    c.beginPath();
    c.arc(0, 0, radius + 11, 0, TAU);
    c.fillStyle = "#ffffff";
    c.fill();
    c.lineWidth = 4;
    c.strokeStyle = "#1d3557";
    c.stroke();

    const colors = getSliceColors(n);
    const sliceAngle = TAU / n;

    if (n === 1) {
      const s = this.students[0];
      c.beginPath();
      c.arc(0, 0, radius, 0, TAU);
      c.fillStyle = colors[0];
      c.fill();
      c.fillStyle = textColorForBg(colors[0]);
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.font = `700 ${Math.round(Math.min(32, radius * 0.22))}px "Fredoka", sans-serif`;
      c.fillText(`${s.avatar || "🦊"} ${s.display_name}`, 0, -radius * 0.42);
    } else {
      // Dynamic radial font sizing: smoothly clamps down to 8px–10px at 60–120 slices
      const arcHeight = radius * 0.68 * sliceAngle;
      const fontSize = Math.max(8, Math.min(21, Math.floor(arcHeight * 0.54), Math.floor(radius * 0.12)));
      const showEmojiOnSlice = n <= 36;
      const dividerWidth = n >= 60 ? 0.9 : n >= 30 ? 1.3 : 2;
      const maxTextWidth = radius * (n >= 50 ? 0.66 : 0.68);
      const labelPad = n >= 50 ? 10 : 15;

      c.font = `700 ${fontSize}px "Fredoka", sans-serif`;
      c.textAlign = "right";
      c.textBaseline = "middle";

      for (let i = 0; i < n; i++) {
        const start = i * sliceAngle;
        const end = start + sliceAngle;
        const bg = colors[i];

        c.beginPath();
        c.moveTo(0, 0);
        c.arc(0, 0, radius, start, end);
        c.closePath();
        c.fillStyle = bg;
        c.fill();

        c.lineWidth = dividerWidth;
        c.strokeStyle = "rgba(29, 53, 87, 0.24)";
        c.stroke();

        const student = this.students[i];
        const shortName = shortWheelName(student.display_name, n);
        const rawLabel = showEmojiOnSlice && student.avatar ? `${student.avatar} ${shortName}` : shortName;

        c.save();
        c.rotate(start + sliceAngle / 2);
        c.fillStyle = textColorForBg(bg);
        const label = this._fitText(c, rawLabel, maxTextWidth);
        c.fillText(label, radius - labelPad, 0);
        c.restore();
      }

      // Outer pegs (thin out gracefully at 60+ slices so rim stays crisp)
      const pegStep = n > 60 ? 2 : 1;
      const pegR = n > 40 ? 3 : 4.2;
      for (let i = 0; i < n; i += pegStep) {
        const ang = i * sliceAngle;
        const px = Math.cos(ang) * (radius - 2);
        const py = Math.sin(ang) * (radius - 2);
        c.beginPath();
        c.arc(px, py, pegR, 0, TAU);
        c.fillStyle = "#ffffff";
        c.fill();
        c.lineWidth = 1.5;
        c.strokeStyle = "#1d3557";
        c.stroke();
      }
    }

    // Center hub
    c.beginPath();
    c.arc(0, 0, Math.max(20, radius * 0.14), 0, TAU);
    c.fillStyle = "#ffffff";
    c.fill();
    c.lineWidth = 4;
    c.strokeStyle = "#1d3557";
    c.stroke();

    c.beginPath();
    c.arc(0, 0, Math.max(9, radius * 0.06), 0, TAU);
    c.fillStyle = "#ff6b5e";
    c.fill();

    c.restore();

    this.cachedRadius = radius;
    this.cachedDpr = dpr;
    this.cacheCssSize = size;
    this.cacheDirty = false;
  }

  _loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    this._update(now, dt);
    this._draw(now);
    this.rafId = requestAnimationFrame(this._loop);
  }

  _update(now, dt) {
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 320 * dt;
      p.life -= dt * 1.9;
      if (p.life <= 0) this.sparks.splice(i, 1);
    }

    if (this.shakeAmount > 0.1) {
      this.shakeAmount *= Math.pow(0.0005, dt);
    } else {
      this.shakeAmount = 0;
    }

    if (this.students.length === 0) return;

    if (this.state === "idle") {
      this.wheelAngle = normalizeAngle(this.wheelAngle + 0.12 * dt);
      this._updateAimPill();
      return;
    }

    if (this.state === "spinning") {
      this.wheelAngle = normalizeAngle(this.wheelAngle + this.angularVelocity * dt);
      this._checkPegTick();
      this._updateAimPill();
      if (this.autoDart && this.autoFireAt > 0 && now >= this.autoFireAt) {
        this.shootDart();
      }
      return;
    }

    if (this.state === "flying") {
      this.wheelAngle = normalizeAngle(this.wheelAngle + this.angularVelocity * dt);
      this._checkPegTick();
      this._updateAimPill();
      if (now - this.flyStartTime >= this.flyDuration) {
        this._impactDart();
      }
      return;
    }

    if (this.state === "stuck") {
      this.wheelAngle = normalizeAngle(this.wheelAngle + this.angularVelocity * dt);
      this._checkPegTick();

      const friction = Math.pow(0.26, dt);
      this.angularVelocity = Math.max(0, this.angularVelocity * friction - 0.18 * dt);

      if (this.angularVelocity <= 0.03) {
        this.angularVelocity = 0;
        this.state = "won";
        audioEngine.musicStop();
        this._syncUI();
        const winner = this.students[this.winnerIndex];
        if (winner) {
          this.winTriggerTimeout = setTimeout(() => {
            if (this.state === "won") {
              this.callbacks.onWinner?.(winner);
            }
          }, 460);
        }
      }
    }
  }

  _checkPegTick() {
    const n = this.students.length;
    if (n <= 1) return;
    const peg = this._currentTargetIndex();
    if (peg !== this.lastPegIndex) {
      this.lastPegIndex = peg;
      audioEngine.wheelTick(Math.min(1, this.angularVelocity / 9));
    }
  }

  _draw(now) {
    const ctx = this.ctx;
    if (!ctx) return;
    const w = this.cssWidth || 500;
    const h = this.cssHeight || 400;
    ctx.clearRect(0, 0, w, h);

    const n = this.students.length;
    if (n === 0) return;

    const { cx, cy, radius } = this._geometry();
    if (this.cacheDirty || Math.abs(radius - this.cachedRadius) > 1) {
      this._rebuildWheelCache(radius);
    }

    ctx.save();
    if (this.shakeAmount > 0.2) {
      ctx.translate(
        (Math.random() - 0.5) * this.shakeAmount * 2,
        (Math.random() - 0.5) * this.shakeAmount * 2
      );
    }

    // Soft drop shadow beneath wheel
    ctx.beginPath();
    ctx.arc(cx, cy + 9, radius + 11, 0, TAU);
    ctx.fillStyle = "rgba(29, 53, 87, 0.14)";
    ctx.fill();

    // Rotate cached offscreen wheel bitmap in a single silky-smooth drawImage call!
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.wheelAngle);
    const half = this.cacheCssSize / 2;
    ctx.drawImage(this.wheelCache, -half, -half, this.cacheCssSize, this.cacheCssSize);

    // Highlight winning wedge cleanly once stopped
    if (this.state === "won" && this.winnerIndex >= 0 && n > 0) {
      const sliceAngle = TAU / n;
      const start = this.winnerIndex * sliceAngle;
      const end = start + sliceAngle;
      ctx.beginPath();
      if (n === 1) {
        ctx.arc(0, 0, radius, 0, TAU);
      } else {
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, radius, start, end);
        ctx.closePath();
      }
      ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#ffd23f";
      ctx.stroke();
    }

    // Physics-stuck dart rotates WITH the wheel!
    if (this.stuckDart) {
      const dx = Math.cos(this.stuckDart.localAngle) * (radius * this.stuckDart.radiusRatio);
      const dy = Math.sin(this.stuckDart.localAngle) * (radius * this.stuckDart.radiusRatio);
      this._drawStuckDart(ctx, dx, dy, this.stuckDart.localAngle);
    }
    ctx.restore();

    // Top pointer triangle at 12 o'clock
    ctx.save();
    ctx.translate(cx, cy - radius - 11);
    ctx.beginPath();
    ctx.moveTo(0, 17);
    ctx.lineTo(-11, -7);
    ctx.lineTo(11, -7);
    ctx.closePath();
    ctx.fillStyle = "#ff6b5e";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#1d3557";
    ctx.stroke();
    ctx.restore();

    // Aiming reticle
    if (this.state === "idle" || this.state === "spinning" || this.state === "flying") {
      const rx = cx + Math.cos(TARGET_ANGLE) * (radius * 0.62);
      const ry = cy + Math.sin(TARGET_ANGLE) * (radius * 0.62);
      const pulse = this.state === "spinning" ? 1 + Math.sin(now * 0.015) * 0.12 : 1;
      this._drawReticle(ctx, rx, ry, 19 * pulse, this.state === "spinning");
    }

    // Flying dart animation
    if (this.state === "flying") {
      const t = Math.min(1, (now - this.flyStartTime) / this.flyDuration);
      const ease = 1 - Math.pow(1 - t, 2.2);
      const tx = cx + Math.cos(TARGET_ANGLE) * (radius * 0.62);
      const ty = cy + Math.sin(TARGET_ANGLE) * (radius * 0.62);
      const startX = cx + 36;
      const startY = h + 40;
      const curX = startX + (tx - startX) * ease;
      const curY = startY + (ty - startY) * ease - Math.sin(t * Math.PI) * 32;
      this._drawFlyingDart(ctx, curX, curY, 2.1 - ease * 1.1);
    }

    // Impact sparks
    for (const p of this.sparks) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  _drawReticle(ctx, x, y, r, active) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fillStyle = active ? "rgba(255, 107, 94, 0.18)" : "rgba(255, 255, 255, 0.25)";
    ctx.fill();
    ctx.lineWidth = active ? 3.5 : 2.5;
    ctx.strokeStyle = active ? "#ff6b5e" : "#1d3557";
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-r - 6, 0); ctx.lineTo(-r * 0.45, 0);
    ctx.moveTo(r * 0.45, 0); ctx.lineTo(r + 6, 0);
    ctx.moveTo(0, -r - 6); ctx.lineTo(0, -r * 0.45);
    ctx.moveTo(0, r * 0.45); ctx.lineTo(0, r + 6);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 3.5, 0, TAU);
    ctx.fillStyle = "#ff6b5e";
    ctx.fill();
    ctx.restore();
  }

  _drawFlyingDart(ctx, x, y, scale) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.rotate(-Math.PI / 2 - 0.15);

    ctx.fillStyle = "rgba(29, 53, 87, 0.22)";
    ctx.beginPath();
    ctx.ellipse(8, 12, 18, 5, 0, 0, TAU);
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(22, 0); ctx.lineTo(8, -3); ctx.lineTo(8, 3); ctx.closePath();
    ctx.fillStyle = "#d1dde8";
    ctx.fill();
    ctx.strokeStyle = "#1d3557";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#ffd23f";
    ctx.fillRect(-10, -4, 18, 8);
    ctx.strokeRect(-10, -4, 18, 8);

    ctx.fillStyle = "#ff6b5e";
    ctx.beginPath();
    ctx.moveTo(-10, -4); ctx.lineTo(-26, -12); ctx.lineTo(-22, 0); ctx.lineTo(-26, 12); ctx.lineTo(-10, 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  _drawStuckDart(ctx, x, y, localAngle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(localAngle + 0.55);

    ctx.beginPath();
    ctx.arc(0, 0, 6.5, 0, TAU);
    ctx.fillStyle = "rgba(29, 53, 87, 0.35)";
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(24, 10);
    ctx.strokeStyle = "rgba(29, 53, 87, 0.26)";
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(26, -8);
    ctx.strokeStyle = "#1d3557";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(2, -1); ctx.lineTo(18, -5.5);
    ctx.strokeStyle = "#ffd23f";
    ctx.lineWidth = 3.5;
    ctx.stroke();

    ctx.save();
    ctx.translate(26, -8);
    ctx.rotate(-0.3);
    ctx.fillStyle = "#ff6b5e";
    ctx.strokeStyle = "#1d3557";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-4, 0); ctx.lineTo(12, -11); ctx.lineTo(9, 0); ctx.lineTo(12, 11); ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(0, 0, 3.5, 0, TAU);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#1d3557";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  _fitText(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    let t = text;
    while (t.length > 2 && ctx.measureText(t + "…").width > maxW) {
      t = t.slice(0, -1);
    }
    return t + "…";
  }

  destroy() {
    clearTimeout(this.winTriggerTimeout);
    cancelAnimationFrame(this.rafId);
    window.removeEventListener("keydown", this._onKeyDown);
    this.resizeObs?.disconnect();
    audioEngine.musicStop();
  }
}
