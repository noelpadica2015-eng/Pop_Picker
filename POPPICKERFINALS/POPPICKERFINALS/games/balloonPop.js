// Game 2: Pop Picker (Classic Balloon Pop — Crowd-Scaled Wave Engine + Uniform Fair Pop Random)
// Features:
//   * Caps active on-screen balloons to a clean, well-spaced wave of up to 24 balloons.
//   * Shows "Showing 24 of XX remaining" pill when unpicked students exceed 24.
//   * "Pop Random" picks with 100% uniform fairness across ALL unpicked students;
//     if the picked student is off-stage in the waiting queue, flies their labeled spotlight
//     balloon into center stage and pops it!
//   * Auto-refills popped slots from the waiting queue while preserving existing balloon
//     positions & colors on window.resize. Never plays inflate/pop SFX when 0 remain.

import { audioEngine } from "../audio.js";

const BALLOON_COLORS = ["#4db3f0", "#ffd23f", "#ff6b5e", "#5fd8a8", "#b891f2", "#ff9f5a"];
const MAX_VISIBLE_BALLOONS = 24;

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class BalloonPopGame {
  constructor() {
    this.container = null;
    this.callbacks = {};
    this.students = [];
    this.totalStudentsCount = 0;

    // All unpicked students remaining in this round
    this.remaining = [];
    // Up to 24 visible balloon slots (each holds a student or null)
    this.visibleSlots = [];
    // Overflow queue for students > 24
    this.waitingQueue = [];

    this.roundTotal = 0;
    this.mode = "manual"; // 'manual' | 'auto'
    this.phase = "ready"; // 'ready' | 'playing' | 'paused' | 'done' | 'spotlight'
    this.autoTimer = null;
    this.revealTimer = null;

    // Stable metadata keyed by student.id so resize never alters color/order/drift
    this.balloonMeta = new Map();
    this.resizeObs = null;
  }

  mount(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    container.innerHTML = `
      <div class="bp-wrap">
        <div class="bp-top">
          <div class="dw-pill-group" role="group" aria-label="Balloon Pop mode">
            <button type="button" class="dw-pill active" data-bp-mode="manual" aria-pressed="true">👆 Manual Pop</button>
            <button type="button" class="dw-pill" data-bp-mode="auto" aria-pressed="false">⚡ Auto Pop</button>
          </div>
          <span id="bpWaveBadge" class="bp-wave-pill hidden">Showing 24 of 60 remaining</span>
          <div class="bp-stats">
            <span class="bp-stat">Total: <b id="bpTotal">0</b></span>
            <span class="bp-stat">Popped: <b id="bpPopped">0</b></span>
            <span class="bp-stat">Left: <b id="bpLeft">0</b></span>
          </div>
        </div>

        <div class="bar-track bp-track" role="progressbar" aria-label="Balloons remaining">
          <div id="bpBarFill" class="bar-fill"></div>
        </div>
        <p id="bpHint" class="bp-hint">Press Start Round to pop balloons—or hit Pop Random for an instant fair pick!</p>

        <div id="bpSky" class="sky bp-sky locked"></div>

        <div id="bpEmpty" class="game-empty hidden">
          <div class="game-empty-icon">🎈</div>
          <h3>No unpicked balloons left!</h3>
          <p id="bpEmptySub">Waiting for students to join—or reset the picked pool for a fresh round.</p>
          <button type="button" id="bpEmptyReset" class="btn coral small">🔄 Reset Picked Pool</button>
        </div>

        <div class="bp-foot game-dock-bar">
          <button type="button" id="bpPopRandomBtn" class="btn coral small">🎲 Pop Random</button>
          <button type="button" id="bpStartBtn" class="btn mint small">🎈 Start Round</button>
          <button type="button" id="bpPauseBtn" class="btn ghost small" disabled>⏸ Pause</button>
          <button type="button" id="bpRestartBtn" class="btn ghost small">🔄 Re-inflate</button>
        </div>
      </div>
    `;

    this.skyEl = container.querySelector("#bpSky");
    this.emptyEl = container.querySelector("#bpEmpty");
    this.emptySubEl = container.querySelector("#bpEmptySub");
    this.emptyResetBtn = container.querySelector("#bpEmptyReset");
    this.waveBadgeEl = container.querySelector("#bpWaveBadge");
    this.totalEl = container.querySelector("#bpTotal");
    this.poppedEl = container.querySelector("#bpPopped");
    this.leftEl = container.querySelector("#bpLeft");
    this.barFillEl = container.querySelector("#bpBarFill");
    this.hintEl = container.querySelector("#bpHint");
    this.popRandomBtn = container.querySelector("#bpPopRandomBtn");
    this.startBtn = container.querySelector("#bpStartBtn");
    this.pauseBtn = container.querySelector("#bpPauseBtn");
    this.restartBtn = container.querySelector("#bpRestartBtn");

    container.querySelectorAll("[data-bp-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (this.phase !== "ready") return;
        this.mode = btn.dataset.bpMode;
        container.querySelectorAll("[data-bp-mode]").forEach((b) => {
          const active = b.dataset.bpMode === this.mode;
          b.classList.toggle("active", active);
          b.setAttribute("aria-pressed", String(active));
        });
        this._syncUI();
      });
    });

    this.popRandomBtn.addEventListener("click", () => {
      audioEngine.unlock();
      this.popRandomFair();
    });

    this.startBtn.addEventListener("click", () => {
      audioEngine.unlock();
      this.startRound();
    });

    this.pauseBtn.addEventListener("click", () => {
      this.togglePause();
    });

    this.restartBtn.addEventListener("click", () => {
      audioEngine.unlock();
      this.reset(true);
    });

    this.emptyResetBtn.addEventListener("click", () => {
      this.callbacks.onRequestResetPool?.();
    });

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObs = new ResizeObserver(() => this.resize());
      this.resizeObs.observe(this.skyEl);
    }

    this._syncUI();
  }

  updateRoster(unpickedStudents, totalStudentsCount = unpickedStudents.length) {
    this.totalStudentsCount = totalStudentsCount;
    const prevIds = new Set(this.students.map((s) => s.id));
    this.students = [...unpickedStudents];

    if (this.phase === "ready" || this.phase === "done" || this.phase === "spotlight") {
      this.reset(false);
    } else {
      const currentIds = new Set(this.students.map((s) => s.id));
      this.remaining = this.remaining.filter((s) => currentIds.has(s.id));
      this.waitingQueue = this.waitingQueue.filter((s) => currentIds.has(s.id));
      this.visibleSlots = this.visibleSlots.filter((s) => s && currentIds.has(s.id));

      for (const s of this.students) {
        if (!prevIds.has(s.id)) {
          this.remaining.push(s);
          this.roundTotal++;
          this._ensureMeta(s.id, this.balloonMeta.size);
          if (this.visibleSlots.length < MAX_VISIBLE_BALLOONS) {
            this.visibleSlots.push(s);
          } else {
            this.waitingQueue.push(s);
          }
        }
      }
      this._renderVisibleWave();
      this._syncUI();
    }
  }

  _ensureMeta(studentId, idxHint = 0) {
    if (!this.balloonMeta.has(studentId)) {
      this.balloonMeta.set(studentId, {
        color: BALLOON_COLORS[idxHint % BALLOON_COLORS.length],
        dur: 4 + Math.random() * 2.8,
        delay: -Math.random() * 4,
        dx: Math.random() * 14 - 7,
        dy: -10 - Math.random() * 12,
        jitterX: Math.random() - 0.5,
        jitterY: Math.random() - 0.5,
      });
    }
    return this.balloonMeta.get(studentId);
  }

  _initFreshMeta(students) {
    this.balloonMeta.clear();
    students.forEach((s, i) => {
      this.balloonMeta.set(s.id, {
        color: BALLOON_COLORS[i % BALLOON_COLORS.length],
        dur: 4 + Math.random() * 2.8,
        delay: -Math.random() * 4,
        dx: Math.random() * 14 - 7,
        dy: -10 - Math.random() * 12,
        jitterX: Math.random() - 0.5,
        jitterY: Math.random() - 0.5,
      });
    });
  }

  reset(withInflateSound = false) {
    clearTimeout(this.autoTimer);
    clearTimeout(this.revealTimer);
    audioEngine.musicStop();

    const shuffled = shuffle(this.students);
    this.remaining = [...shuffled];
    this.visibleSlots = shuffled.slice(0, MAX_VISIBLE_BALLOONS);
    this.waitingQueue = shuffled.slice(MAX_VISIBLE_BALLOONS);
    this.roundTotal = this.remaining.length;
    this.phase = "ready";

    this._initFreshMeta(shuffled);
    this._renderVisibleWave();
    this._syncUI();

    // Never play inflate sound when 0 balloons remain
    if (withInflateSound && this.remaining.length > 0) {
      audioEngine.balloonInflate();
    }
  }

  _createBalloonEl(student, slotIndex) {
    const meta = this._ensureMeta(student.id, slotIndex);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "balloon";
    b.dataset.id = student.id;
    b.dataset.slot = String(slotIndex);
    b.setAttribute("aria-label", `Mystery balloon ${slotIndex + 1}`);
    b.style.setProperty("--c", meta.color);
    b.style.setProperty("--dur", `${meta.dur}s`);
    b.style.setProperty("--delay", `${meta.delay}s`);
    b.style.setProperty("--dx", `${meta.dx}px`);
    b.style.setProperty("--dy", `${meta.dy}px`);
    b.innerHTML = '<span class="body"></span><span class="knot"></span><span class="string"></span>';
    if (this.remaining.length === 1) b.classList.add("final");
    b.addEventListener("click", () => {
      if (this.mode === "manual" && this.phase === "playing") {
        this._popVisibleBalloon(b);
      }
    });
    return b;
  }

  _renderVisibleWave() {
    if (!this.skyEl) return;
    this.skyEl.innerHTML = "";

    const hasNone = this.students.length === 0;
    this.emptyEl.classList.toggle("hidden", !hasNone);
    this.skyEl.classList.toggle("hidden", hasNone);

    if (hasNone) {
      if (this.totalStudentsCount === 0) {
        this.emptySubEl.textContent = "Share the Class Code or QR code—balloons will inflate as students join!";
        this.emptyResetBtn.classList.add("hidden");
      } else {
        this.emptySubEl.textContent = "Everyone has had a turn! Reset the picked pool to re-inflate all balloons.";
        this.emptyResetBtn.classList.remove("hidden");
      }
      this._updateStats();
      return;
    }

    const frag = document.createDocumentFragment();
    this.visibleSlots.forEach((student, slotIdx) => {
      if (!student) return;
      frag.append(this._createBalloonEl(student, slotIdx));
    });
    this.skyEl.append(frag);

    this.layoutBalloons();
    this._updateStats();
  }

  // Strictly recalculates coordinates on resize without reshuffling or changing colors!
  layoutBalloons() {
    if (!this.skyEl) return;
    const balloons = [...this.skyEl.querySelectorAll(".balloon:not(.popping):not(.spotlight-fly)")];
    const n = balloons.length;
    if (n === 0) return;

    const w = this.skyEl.clientWidth || 520;
    const h = this.skyEl.clientHeight || 300;
    const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * (w / Math.max(h, 1))))));
    const rows = Math.ceil(n / cols);
    const cellW = w / cols;
    const cellH = h / rows;
    const size = Math.max(40, Math.min(106, cellW * 0.78, cellH * 0.7));

    balloons.forEach((b, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const meta = this.balloonMeta.get(b.dataset.id) || { jitterX: 0, jitterY: 0 };
      const x = col * cellW + (cellW - size) / 2 + meta.jitterX * cellW * 0.09;
      const y = row * cellH + (cellH - size * 1.2) / 2 + 6 + meta.jitterY * cellH * 0.08;
      b.style.setProperty("--size", `${size}px`);
      b.style.left = `${Math.max(4, Math.min(w - size - 4, x))}px`;
      b.style.top = `${Math.max(4, Math.min(h - size * 1.2 - 4, y))}px`;
    });
  }

  resize() {
    this.layoutBalloons();
  }

  // ---- 100% Uniformly Fair "Pop Random" across ALL remaining unpicked students ----
  popRandomFair() {
    if (this.remaining.length === 0) return;
    if (this.phase === "done" || this.phase === "spotlight") return;

    clearTimeout(this.autoTimer);
    clearTimeout(this.revealTimer);
    audioEngine.musicStop();

    // Uniform random selection across the ENTIRE remaining unpicked pool (not just the 24 visible!)
    const pickedIdx = Math.floor(Math.random() * this.remaining.length);
    const chosenStudent = this.remaining[pickedIdx];
    this.phase = "spotlight";
    this._syncUI();
    this.callbacks.onStatus?.("🎈 Popping a mystery balloon!", "round_started");

    const onStageEl = this.skyEl.querySelector(`.balloon[data-id="${CSS.escape(chosenStudent.id)}"]:not(.popping)`);

    if (onStageEl) {
      // Highlight their visible balloon briefly, then pop it as the winner!
      onStageEl.classList.add("final");
      setTimeout(() => {
        if (this.phase !== "spotlight") return;
        this._burstAtElement(onStageEl, 42);
        onStageEl.classList.add("popping");
        audioEngine.balloonPop();
        setTimeout(() => onStageEl.remove(), 200);
        this.phase = "done";
        this._syncUI();
        this.revealTimer = setTimeout(() => {
          this.callbacks.onWinner?.(chosenStudent);
        }, 520);
      }, 360);
    } else {
      // Picked student is in the waiting queue (>24): safely create DOM nodes (zero innerHTML XSS!)
      const meta = this._ensureMeta(chosenStudent.id, pickedIdx);
      const flyer = document.createElement("div");
      flyer.className = "balloon spotlight-fly";
      flyer.style.setProperty("--c", meta.color);
      flyer.style.setProperty("--size", "124px");

      const bodySpan = document.createElement("span");
      bodySpan.className = "body";
      const labelSpan = document.createElement("span");
      labelSpan.className = "spotlight-label";
      labelSpan.textContent = `${chosenStudent.avatar || "🎈"} ${chosenStudent.display_name}`;
      const knotSpan = document.createElement("span");
      knotSpan.className = "knot";
      const stringSpan = document.createElement("span");
      stringSpan.className = "string";

      flyer.append(bodySpan, labelSpan, knotSpan, stringSpan);
      this.skyEl.append(flyer);
      audioEngine.balloonInflate();

      // Trigger smooth rise into center stage
      requestAnimationFrame(() => {
        flyer.classList.add("arrived");
      });

      this.revealTimer = setTimeout(() => {
        if (this.phase !== "spotlight") return;
        this._burstAtElement(flyer, 46);
        flyer.classList.add("popping");
        audioEngine.balloonPop();
        setTimeout(() => flyer.remove(), 220);
        this.phase = "done";
        this._syncUI();
        this.revealTimer = setTimeout(() => {
          this.callbacks.onWinner?.(chosenStudent);
        }, 480);
      }, 880);
    }
  }

  _escape(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  startRound() {
    if (this.phase !== "ready" || this.remaining.length === 0) return;
    this.phase = "playing";
    this._syncUI();
    audioEngine.musicStart(() => 1 - this.remaining.length / Math.max(this.roundTotal, 1));
    this.callbacks.onStatus?.("🎈 Pop Picker round is live! Watch the balloons!", "round_started");
    if (this.mode === "auto") {
      this._scheduleAuto(700);
    }
  }

  togglePause() {
    if (this.phase === "playing") {
      clearTimeout(this.autoTimer);
      audioEngine.musicStop();
      this.phase = "paused";
      this._syncUI();
    } else if (this.phase === "paused") {
      this.phase = "playing";
      this._syncUI();
      audioEngine.musicStart(() => 1 - this.remaining.length / Math.max(this.roundTotal, 1));
      if (this.mode === "auto") this._scheduleAuto(480);
    }
  }

  _scheduleAuto(delay) {
    clearTimeout(this.autoTimer);
    this.autoTimer = setTimeout(() => {
      if (this.phase !== "playing") return;
      const live = [...this.skyEl.querySelectorAll(".balloon:not(.popping):not(.spotlight-fly)")];
      if (!live.length) return;
      this._popVisibleBalloon(live[Math.floor(Math.random() * live.length)]);
      if (this.phase === "playing") {
        // Faster auto pace for large classes so it stays snappy!
        const nextDelay = this.remaining.length === 1 ? 1300 : this.remaining.length > 15 ? 240 : 480;
        this._scheduleAuto(nextDelay);
      }
    }, delay);
  }

  _burstAtElement(el, burstCount = 16) {
    const color = getComputedStyle(el).getPropertyValue("--c") || "#4db3f0";
    const r = el.getBoundingClientRect();
    const s = this.skyEl.getBoundingClientRect();
    const cx = r.left - s.left + r.width / 2;
    const cy = r.top - s.top + r.height * 0.4;

    for (let i = 0; i < burstCount; i++) {
      const p = document.createElement("span");
      p.className = "particle";
      const ang = (Math.PI * 2 * i) / burstCount + Math.random() * 0.4;
      const dist = 42 + Math.random() * 72;
      p.style.background = burstCount > 16 ? BALLOON_COLORS[i % BALLOON_COLORS.length] : color;
      p.style.left = `${cx}px`;
      p.style.top = `${cy}px`;
      p.style.setProperty("--px", `${Math.cos(ang) * dist}px`);
      p.style.setProperty("--py", `${Math.sin(ang) * dist}px`);
      this.skyEl.append(p);
      setTimeout(() => p.remove(), 750);
    }
  }

  _popVisibleBalloon(balloonEl) {
    if (this.phase !== "playing" || balloonEl.classList.contains("popping")) return;
    if (this.remaining.length === 0) return;

    const studentId = balloonEl.dataset.id;
    const remIdx = this.remaining.findIndex((s) => s.id === studentId);
    if (remIdx === -1) return;
    const student = this.remaining[remIdx];

    const slotIdx = this.visibleSlots.findIndex((s) => s && s.id === studentId);
    const savedLeft = balloonEl.style.left;
    const savedTop = balloonEl.style.top;
    const savedSize = balloonEl.style.getPropertyValue("--size");

    balloonEl.classList.add("popping");
    audioEngine.balloonPop();
    this._burstAtElement(balloonEl, this.remaining.length === 1 ? 40 : 16);

    this.remaining.splice(remIdx, 1);

    // Auto-refill popped slot cleanly from the waiting queue without reshuffling others!
    if (slotIdx !== -1) {
      if (this.waitingQueue.length > 0) {
        const replacement = this.waitingQueue.shift();
        this.visibleSlots[slotIdx] = replacement;
        const repEl = this._createBalloonEl(replacement, slotIdx);
        repEl.style.left = savedLeft;
        repEl.style.top = savedTop;
        if (savedSize) repEl.style.setProperty("--size", savedSize);
        repEl.classList.add("refill-in");
        this.skyEl.append(repEl);
      } else {
        this.visibleSlots.splice(slotIdx, 1);
      }
    }

    this._updateStats();
    setTimeout(() => balloonEl.remove(), 200);

    if (this.remaining.length === 0) {
      clearTimeout(this.autoTimer);
      audioEngine.musicStop();
      this.phase = "done";
      this._syncUI();
      this.revealTimer = setTimeout(() => {
        if (this.phase === "done") {
          this.callbacks.onWinner?.(student);
        }
      }, 540);
    } else {
      if (this.remaining.length === 1) {
        const last = this.skyEl.querySelector(".balloon:not(.popping)");
        if (last) last.classList.add("final");
      }
      this._syncUI();
    }
  }

  _updateStats() {
    if (!this.totalEl) return;
    const total = this.roundTotal;
    const left = this.remaining.length;
    const visibleCount = Math.min(MAX_VISIBLE_BALLOONS, left);

    this.totalEl.textContent = String(total);
    this.poppedEl.textContent = String(Math.max(0, total - left));
    this.leftEl.textContent = String(left);
    this.barFillEl.style.width = `${total ? (left / total) * 100 : 0}%`;

    if (left > MAX_VISIBLE_BALLOONS) {
      this.waveBadgeEl.textContent = `Showing ${visibleCount} of ${left} remaining`;
      this.waveBadgeEl.classList.remove("hidden");
    } else {
      this.waveBadgeEl.classList.add("hidden");
    }
  }

  _syncUI() {
    if (!this.startBtn) return;
    const hasStudents = this.students.length > 0;
    const busy = this.phase === "spotlight" || this.phase === "done";

    this.popRandomBtn.disabled = !hasStudents || busy;
    this.startBtn.disabled = !hasStudents || this.phase !== "ready";
    this.pauseBtn.disabled = this.phase !== "playing" && this.phase !== "paused";
    this.pauseBtn.textContent = this.phase === "paused" ? "▶ Resume" : "⏸ Pause";
    this.restartBtn.disabled = !hasStudents || this.phase === "spotlight";

    this.container?.querySelectorAll("[data-bp-mode]").forEach((b) => {
      b.disabled = this.phase !== "ready";
    });

    this.skyEl?.classList.toggle("locked", this.phase !== "playing" || this.mode === "auto");

    if (!hasStudents) {
      this.hintEl.textContent = "Waiting for unpicked students...";
    } else if (this.phase === "spotlight") {
      this.hintEl.textContent = "🎯 Fair Random Pick soaring into center stage...";
    } else if (this.phase === "ready") {
      this.hintEl.textContent =
        this.remaining.length > MAX_VISIBLE_BALLOONS
          ? `Wave of 24 active (${this.remaining.length} total) — hit Pop Random for an instant fair pick across everyone!`
          : "Hit Pop Random for an instant pick, or Start Round to pop until the final balloon!";
    } else if (this.phase === "paused") {
      this.hintEl.textContent = "Paused — press Resume to keep popping.";
    } else if (this.phase === "done") {
      this.hintEl.textContent = "🎉 Winner balloon popped!";
    } else if (this.remaining.length === 1) {
      this.hintEl.textContent = "✨ Final glowing balloon! Pop it to reveal who's picked!";
    } else {
      this.hintEl.textContent =
        this.mode === "auto"
          ? "Auto Pop running — popped slots refill automatically from the queue!"
          : "Click balloons to pop them — popped slots refill until the final balloon decides!";
    }
  }

  destroy() {
    clearTimeout(this.autoTimer);
    clearTimeout(this.revealTimer);
    this.resizeObs?.disconnect();
    audioEngine.musicStop();
  }
}
