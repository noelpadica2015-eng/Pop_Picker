// Game 3: Turbo Sprint Race (Crowd-Ready High-DPI Open Pack Track + Live Top-3 Leaderboard)
// Classic lanes for <= 12 students; seamless 60fps Open Pack Track for 13–120+ students
// with floating name tags strictly on the Top 5 Front-Runners + Top 3 Leaderboard overlay!

import { audioEngine } from "../audio.js";
import { syncEngine } from "../sync.js";

const LANE_ACCENTS = ["#4db3f0", "#ff6b5e", "#5fd8a8", "#ffd23f", "#b891f2", "#ff9f5a"];
const OPEN_PACK_THRESHOLD = 12;

export class SprintRaceGame {
  constructor() {
    this.container = null;
    this.callbacks = {};
    this.students = [];
    this.totalStudentsCount = 0;

    this.canvas = null;
    this.ctx = null;
    this.rafId = null;
    this.resizeObs = null;

    this.state = "idle"; // 'idle' | 'countdown' | 'racing' | 'finished'
    this.racers = [];
    this.isPackMode = false;
    this.countdownStart = 0;
    this.lastCountdownNum = 4;
    this.raceStartTime = 0;
    this.lastFrameTime = 0;
    this.winner = null;
    this.winTimer = null;
    this.trails = [];
    this.top3Signature = "";

    this._loop = this._loop.bind(this);
  }

  mount(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    container.innerHTML = `
      <div class="sr-wrap">
        <div class="sr-top">
          <span id="srModeBadge" class="sr-badge">🏁 6–8 Second Photo-Finish Sprint</span>
          <span id="srStatus" class="sr-status">Line up on the track and hit START RACE!</span>
        </div>

        <div class="sr-track-shell" id="srTrackShell">
          <div class="sr-scroll" id="srScroll">
            <canvas id="srCanvas" class="sr-canvas" aria-label="Turbo Sprint Race Track"></canvas>
          </div>

          <!-- Live Top 3 Leaderboard Overlay (top-right corner during sprint) -->
          <aside id="srLeaderboard" class="sr-leaderboard hidden" aria-label="Top 3 Leaders">
            <div class="sr-lb-title">🏆 LIVE TOP 3</div>
            <ol id="srLeaderboardList" class="sr-lb-list"></ol>
          </aside>

          <div id="srCountdown" class="sr-countdown hidden" aria-live="assertive">3</div>
          <div id="srEmpty" class="game-empty hidden">
            <div class="game-empty-icon">🏁</div>
            <h3>No racers on the track!</h3>
            <p id="srEmptySub">Waiting for students to join—or reset the picked pool to race again.</p>
            <button type="button" id="srEmptyReset" class="btn coral small">🔄 Reset Picked Pool</button>
          </div>
        </div>

        <div class="sr-actions game-dock-bar">
          <button type="button" id="srStartBtn" class="btn coral dw-cta">🏁 START RACE!</button>
          <button type="button" id="srResetBtn" class="btn ghost small">↺ Line Up</button>
        </div>
      </div>
    `;

    this.shellEl = container.querySelector("#srTrackShell");
    this.scrollEl = container.querySelector("#srScroll");
    this.canvas = container.querySelector("#srCanvas");
    this.ctx = this.canvas.getContext("2d");
    this.modeBadgeEl = container.querySelector("#srModeBadge");
    this.leaderboardEl = container.querySelector("#srLeaderboard");
    this.leaderboardListEl = container.querySelector("#srLeaderboardList");
    this.countdownEl = container.querySelector("#srCountdown");
    this.emptyEl = container.querySelector("#srEmpty");
    this.emptySubEl = container.querySelector("#srEmptySub");
    this.emptyResetBtn = container.querySelector("#srEmptyReset");
    this.statusEl = container.querySelector("#srStatus");
    this.startBtn = container.querySelector("#srStartBtn");
    this.resetBtn = container.querySelector("#srResetBtn");

    this.startBtn.addEventListener("click", () => {
      audioEngine.unlock();
      this.startRace();
    });

    this.resetBtn.addEventListener("click", () => this.reset());
    this.emptyResetBtn.addEventListener("click", () => this.callbacks.onRequestResetPool?.());

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObs = new ResizeObserver(() => this.resize());
      this.resizeObs.observe(this.shellEl);
    }

    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame(this._loop);
    this._syncUI();
  }

  updateRoster(unpickedStudents, totalStudentsCount = unpickedStudents.length) {
    this.students = [...unpickedStudents];
    this.totalStudentsCount = totalStudentsCount;
    if (this.state === "idle" || this.state === "finished" || this.students.length === 0) {
      this.reset();
    }
  }

  _buildRacers() {
    const n = this.students.length;
    this.isPackMode = n > OPEN_PACK_THRESHOLD;

    this.racers = this.students.map((student, idx) => {
      // Spread racers evenly across the vertical track in Open Pack mode with slight jitter
      const yFrac = n === 1 ? 0.5 : (idx + 0.5) / n;
      const jitter = this.isPackMode ? (Math.random() - 0.5) * (0.6 / Math.max(8, n)) : 0;
      return {
        student,
        color: LANE_ACCENTS[idx % LANE_ACCENTS.length],
        yFrac: Math.max(0.06, Math.min(0.94, yFrac + jitter)),
        progress: 0,
        speed: 0.125,
        targetSpeed: 0.13,
        boostLeft: 0,
        nextBurstAt: 0.35 + Math.random() * 1.0,
        bobPhase: Math.random() * Math.PI * 2,
        wobbleAmp: this.isPackMode ? 2.5 + Math.random() * 3.5 : 2.2,
        finalKick: 0.115 + Math.random() * 0.088,
      };
    });
  }

  reset() {
    clearTimeout(this.winTimer);
    audioEngine.musicStop();
    this.state = "idle";
    this.winner = null;
    this.trails = [];
    this.top3Signature = "";
    this.countdownEl?.classList.add("hidden");
    this.leaderboardEl?.classList.add("hidden");
    this._buildRacers();

    const hasNone = this.students.length === 0;
    this.emptyEl?.classList.toggle("hidden", !hasNone);
    this.scrollEl?.classList.toggle("hidden", hasNone);

    if (hasNone) {
      if (this.totalStudentsCount === 0) {
        this.emptySubEl.textContent = "Share the Class Code or QR code—racers line up automatically as students join!";
        this.emptyResetBtn.classList.add("hidden");
      } else {
        this.emptySubEl.textContent = "Everyone has raced! Reset the picked pool for another heat.";
        this.emptyResetBtn.classList.remove("hidden");
      }
    }

    this.resize();
    this._syncUI();
  }

  startRace() {
    if (this.state !== "idle" || this.students.length === 0) return;
    this._buildRacers();
    this.trails = [];
    this.winner = null;
    this.top3Signature = "";
    this.state = "countdown";
    this.countdownDurationMs = 1950;
    this.startsAt = syncEngine.getSyncedNow() + this.countdownDurationMs;
    this.lastCountdownNum = 4;
    this.countdownEl.classList.remove("hidden");
    this.leaderboardEl.classList.add("hidden");
    this.callbacks.onStatus?.("🏁 Turbo Sprint Race starting! 3... 2... 1...", "round_started", {
      startsAt: this.startsAt,
    });
    this._syncUI();
  }

  resize() {
    if (!this.canvas || !this.shellEl) return;
    const shellRect = this.shellEl.getBoundingClientRect();
    const w = Math.max(320, Math.floor(shellRect.width) - 4);
    const minH = Math.max(280, Math.floor(shellRect.height) - 4);

    let h = minH;
    const n = Math.max(1, this.racers.length);
    if (!this.isPackMode) {
      const laneH = Math.max(36, Math.min(64, Math.floor((minH - 40) / n)));
      h = Math.max(minH, 40 + n * laneH);
      this.laneH = (h - 40) / n;
    } else {
      // Open Pack Track fits 100% cleanly inside the viewport with zero vertical squishing!
      h = minH;
      this.laneH = 0;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cssW = w;
    this.cssH = h;
  }

  _syncUI() {
    if (!this.startBtn) return;
    const hasNone = this.students.length === 0;
    this.startBtn.disabled = hasNone || this.state !== "idle";
    this.resetBtn.disabled = hasNone || this.state === "countdown";

    this.modeBadgeEl.textContent = this.isPackMode
      ? `🏁 Open Pack Track (${this.students.length} Racers)`
      : "🏁 6–8 Second Photo-Finish Sprint";

    if (hasNone) {
      this.statusEl.textContent = "Waiting for racers to join...";
    } else if (this.state === "idle") {
      this.statusEl.textContent = `${this.students.length} racer${this.students.length === 1 ? "" : "s"} lined up — ready to sprint!`;
    } else if (this.state === "countdown") {
      this.statusEl.textContent = "On your marks... get set...";
    } else if (this.state === "racing") {
      this.statusEl.textContent = "🔥 They're off! Top 5 front-runners highlighted!";
    } else if (this.state === "finished" && this.winner) {
      this.statusEl.textContent = `🏆 ${this.winner.avatar || "🏁"} ${this.winner.display_name} crosses FIRST!`;
    }
  }

  _loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    this._update(now, dt);
    this._draw(now);
    this.rafId = requestAnimationFrame(this._loop);
  }

  _update(now, dt) {
    // Cap trail count for silky 60fps with 100+ racers
    for (let i = this.trails.length - 1; i >= 0; i--) {
      const t = this.trails[i];
      t.x -= 95 * dt;
      t.life -= dt * 3.0;
      if (t.life <= 0) this.trails.splice(i, 1);
    }

    if (this.state === "countdown") {
      const remainingMs = Math.max(0, (this.startsAt || syncEngine.getSyncedNow()) - syncEngine.getSyncedNow());
      const num = remainingMs > 0 ? Math.min(3, Math.ceil(remainingMs / 650)) : 0;
      if (num !== this.lastCountdownNum) {
        this.lastCountdownNum = num;
        if (num >= 1) {
          this.countdownEl.textContent = String(num);
          this.countdownEl.classList.remove("go");
          audioEngine.countdownBeep(false);
        } else {
          this.countdownEl.textContent = "GO!";
          this.countdownEl.classList.add("go");
          audioEngine.countdownBeep(true);
          this.state = "racing";
          this.raceStartTime = now;
          this.leaderboardEl.classList.remove("hidden");
          audioEngine.musicStart(() => {
            let maxP = 0;
            for (let i = 0; i < this.racers.length; i++) {
              if (this.racers[i].progress > maxP) maxP = this.racers[i].progress;
            }
            return Math.min(1, maxP);
          });
          this._syncUI();
          setTimeout(() => this.countdownEl?.classList.add("hidden"), 440);
        }
      }
      return;
    }

    if (this.state !== "racing") return;

    const elapsed = (now - this.raceStartTime) / 1000;
    const count = this.racers.length;
    let sumP = 0;
    let leaderProgress = 0;
    for (let i = 0; i < count; i++) {
      const p = this.racers[i].progress;
      sumP += p;
      if (p > leaderProgress) leaderProgress = p;
    }
    const avgProgress = sumP / Math.max(1, count);

    let firstFinisher = null;

    for (let i = 0; i < count; i++) {
      const r = this.racers[i];
      r.bobPhase += dt * (9 + r.speed * 38);

      if (elapsed >= r.nextBurstAt) {
        r.nextBurstAt = elapsed + 0.55 + Math.random() * 1.05;
        if (Math.random() < 0.34) {
          r.boostLeft = 0.42 + Math.random() * 0.32;
          r.targetSpeed = 0.18 + Math.random() * 0.085;
          if (Math.random() < (count > 20 ? 0.05 : 0.3)) audioEngine.raceBoost();
        } else {
          r.targetSpeed = 0.095 + Math.random() * 0.092;
        }
      }

      if (r.boostLeft > 0) {
        r.boostLeft -= dt;
        if (this.trails.length < 90 && Math.random() < (count > 30 ? 0.12 : 0.45)) {
          const pos = this._racerXY(i, r);
          this.trails.push({
            x: pos.x - 14,
            y: pos.y + (Math.random() - 0.5) * 10,
            color: r.color,
            size: 2.5 + Math.random() * 3.5,
            life: 1,
          });
        }
      }

      let rubberBand = 0;
      if (leaderProgress < 0.76 && count > 1) {
        rubberBand = (avgProgress - r.progress) * 0.38;
      } else if (leaderProgress >= 0.76) {
        rubberBand = (r.finalKick - 0.145) * 0.72;
      }

      const desired = Math.max(0.065, Math.min(0.28, r.targetSpeed + rubberBand));
      r.speed += (desired - r.speed) * Math.min(1, dt * 4.5);
      r.progress += r.speed * dt;

      if (r.progress >= 1.0 && (!firstFinisher || r.progress > firstFinisher.progress)) {
        firstFinisher = r;
      }
    }

    if (firstFinisher) {
      for (let i = 0; i < count; i++) {
        if (this.racers[i] !== firstFinisher && this.racers[i].progress >= 1.0) {
          this.racers[i].progress = 0.996;
        }
      }
      firstFinisher.progress = 1.01;
      this.state = "finished";
      this.winner = firstFinisher.student;
      this._updateLeaderboard();
      audioEngine.musicStop();
      audioEngine.winFanfare();
      this._syncUI();
      this.winTimer = setTimeout(() => {
        if (this.state === "finished" && this.winner) {
          this.callbacks.onWinner?.(this.winner);
        }
      }, 650);
    } else {
      this._updateLeaderboard();
    }
  }

  _getRankedRacers() {
    // Returns top racers sorted by progress descending
    const indexed = this.racers.map((r, i) => ({ r, i }));
    indexed.sort((a, b) => b.r.progress - a.r.progress);
    return indexed;
  }

  _updateLeaderboard() {
    if (!this.leaderboardListEl || this.racers.length === 0) return;
    const ranked = this._getRankedRacers().slice(0, 3);
    const sig = ranked.map((x) => x.r.student.id).join("|");
    if (sig === this.top3Signature) return;
    this.top3Signature = sig;

    const medals = ["🥇", "🥈", "🥉"];
    const frag = document.createDocumentFragment();
    ranked.forEach((item, idx) => {
      const li = document.createElement("li");
      const m = document.createElement("span");
      m.className = "sr-medal";
      m.textContent = medals[idx] || "";
      const av = document.createElement("span");
      av.className = "sr-lb-av";
      av.textContent = item.r.student.avatar || "🏁";
      const nm = document.createElement("span");
      nm.className = "sr-lb-name";
      nm.textContent = item.r.student.display_name;
      li.append(m, av, nm);
      frag.append(li);
    });
    this.leaderboardListEl.innerHTML = "";
    this.leaderboardListEl.append(frag);
  }

  _escape(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  _trackMetrics() {
    const w = this.cssW || 560;
    const startX = this.isPackMode ? 48 : 76;
    const finishX = Math.max(startX + 140, w - 58);
    return { startX, finishX, trackW: finishX - startX };
  }

  _racerXY(idx, racer) {
    const { startX, trackW } = this._trackMetrics();
    const x = startX + Math.min(1.01, Math.max(0, racer.progress)) * trackW;
    if (!this.isPackMode) {
      const laneH = this.laneH || 48;
      return { x, y: 26 + idx * laneH + laneH / 2 };
    }
    const topPad = 32;
    const usableH = Math.max(120, (this.cssH || 320) - topPad - 18);
    return { x, y: topPad + racer.yFrac * usableH };
  }

  _draw() {
    const ctx = this.ctx;
    if (!ctx) return;
    const w = this.cssW || 560;
    const h = this.cssH || 300;
    ctx.clearRect(0, 0, w, h);

    const n = this.racers.length;
    if (n === 0) return;

    const { startX, finishX, trackW } = this._trackMetrics();

    // Sunny track background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, "#f2fbff");
    bgGrad.addColorStop(1, "#e2f5ff");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle track bands in Open Pack Mode vs explicit lanes in Classic Mode
    if (this.isPackMode) {
      const bands = 6;
      const bandH = (h - 36) / bands;
      for (let b = 0; b < bands; b++) {
        ctx.fillStyle = b % 2 === 0 ? "rgba(255, 255, 255, 0.55)" : "rgba(143, 211, 255, 0.16)";
        ctx.fillRect(8, 26 + b * bandH, w - 16, bandH);
      }
    } else {
      const laneH = this.laneH || 48;
      for (let i = 0; i < n; i++) {
        const top = 26 + i * laneH;
        ctx.fillStyle = i % 2 === 0 ? "rgba(255, 255, 255, 0.65)" : "rgba(143, 211, 255, 0.16)";
        ctx.fillRect(8, top + 2, w - 16, laneH - 4);
        ctx.fillStyle = "rgba(29, 53, 87, 0.45)";
        ctx.font = '700 12px "Fredoka", sans-serif';
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(`#${i + 1}`, 16, top + laneH / 2);
      }
    }

    // Distance guide lines (25%, 50%, 75%)
    ctx.save();
    ctx.strokeStyle = "rgba(29, 53, 87, 0.1)";
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.5;
    ctx.fillStyle = "rgba(29, 53, 87, 0.45)";
    ctx.font = '700 11px "Fredoka", sans-serif';
    ctx.textAlign = "center";
    for (const mark of [0.25, 0.5, 0.75]) {
      const mx = startX + mark * trackW;
      ctx.beginPath();
      ctx.moveTo(mx, 22);
      ctx.lineTo(mx, h - 10);
      ctx.stroke();
      ctx.fillText(`${Math.round(mark * 100)}%`, mx, 15);
    }
    ctx.restore();

    // Start line
    ctx.save();
    ctx.strokeStyle = "#4db3f0";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(startX, 22);
    ctx.lineTo(startX, h - 10);
    ctx.stroke();
    ctx.fillStyle = "#1d3557";
    ctx.font = '700 11px "Fredoka", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("START", startX, 15);
    ctx.restore();

    // Checkered Finish Line
    const checkSize = 8;
    const rows = Math.ceil((h - 32) / checkSize);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < 2; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? "#1d3557" : "#ffffff";
        ctx.fillRect(finishX + c * checkSize, 22 + r * checkSize, checkSize, checkSize);
      }
    }
    ctx.fillStyle = "#ff6b5e";
    ctx.font = '700 11px "Fredoka", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("FINISH", finishX + checkSize, 15);

    // Boost trails
    for (const t of this.trails) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, t.life * 0.72);
      ctx.fillStyle = t.color;
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Determine Top 5 front-runners (drawn on top with crisp name tags!)
    const ranked = this._getRankedRacers();
    const top5Set = new Set(ranked.slice(0, 5).map((item) => item.i));

    const badgeRad = this.isPackMode ? (n > 80 ? 11 : 13) : Math.max(13, Math.min(18, (this.laneH || 44) / 2 - 4));

    // Pass 1: Draw all non-Top-5 pack racers cleanly (no overlapping text soup!)
    for (let i = 0; i < n; i++) {
      if (this.isPackMode && top5Set.has(i)) continue;
      this._drawRacer(ctx, i, this.racers[i], badgeRad, !this.isPackMode, null);
    }

    // Pass 2: In Open Pack Mode, draw Top 5 front-runners on top with anti-overlap floating name tags!
    if (this.isPackMode) {
      const top5 = ranked.slice(0, 5);
      const placedTagYs = [];
      // Draw from #5 up to #1 so #1 is always frontmost
      for (let rankIdx = top5.length - 1; rankIdx >= 0; rankIdx--) {
        const { r, i } = top5[rankIdx];
        const pos = this._racerXY(i, r);
        let tagY = pos.y;
        // Anti-overlap nudge for floating tags
        for (const usedY of placedTagYs) {
          if (Math.abs(tagY - usedY) < 23) {
            tagY = tagY >= usedY ? usedY + 23 : usedY - 23;
          }
        }
        tagY = Math.max(36, Math.min(h - 18, tagY));
        placedTagYs.push(tagY);

        const rankNum = rankIdx + 1;
        this._drawRacer(ctx, i, r, badgeRad + 2, true, { rankNum, tagY });
      }
    }
  }

  _drawRacer(ctx, idx, r, rad, drawLabel, packMeta) {
    const pos = this._racerXY(idx, r);
    const bob = this.state === "racing" ? Math.sin(r.bobPhase) * r.wobbleAmp : 0;
    const ry = pos.y + bob;
    const isWinner = this.state === "finished" && this.winner?.id === r.student.id;
    const isFrontRunner = Boolean(packMeta);

    ctx.save();

    // Boost wind streaks
    if (r.boostLeft > 0 && this.state === "racing") {
      ctx.strokeStyle = "#ffd23f";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(pos.x - rad - 3, ry - 4); ctx.lineTo(pos.x - rad - 18, ry - 4);
      ctx.moveTo(pos.x - rad - 2, ry + 4); ctx.lineTo(pos.x - rad - 14, ry + 4);
      ctx.stroke();
    }

    // Racer circular badge
    ctx.beginPath();
    ctx.arc(pos.x, ry, rad, 0, Math.PI * 2);
    ctx.fillStyle = isWinner ? "#ffd23f" : r.color;
    ctx.fill();
    ctx.lineWidth = isWinner || (packMeta?.rankNum === 1) ? 3 : 2;
    ctx.strokeStyle = isWinner || (packMeta?.rankNum === 1) ? "#1d3557" : "rgba(29, 53, 87, 0.78)";
    ctx.stroke();

    // Emoji avatar
    ctx.font = `${Math.round(rad * 1.15)}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(r.student.avatar || "🦊", pos.x, ry + 1);

    // Floating crisp name tag (all racers in Classic mode <=12, or Top 5 only in Open Pack mode!)
    if (drawLabel && (this.state !== "idle" || !this.isPackMode)) {
      const prefix = packMeta ? `#${packMeta.rankNum} ` : "";
      const rawName = r.student.display_name;
      const shortName = rawName.length > 11 ? rawName.slice(0, 10) + "…" : rawName;
      const label = prefix + shortName;

      ctx.font = '700 12px "Fredoka", sans-serif';
      const tw = ctx.measureText(label).width;
      const tagW = tw + 14;
      const tagX = Math.max(12, pos.x - rad - tagW - 7);
      const tagCenterY = packMeta ? packMeta.tagY : ry;
      const tagY = tagCenterY - 11;

      ctx.fillStyle = isWinner || packMeta?.rankNum === 1 ? "#ffd23f" : "rgba(255, 255, 255, 0.94)";
      ctx.beginPath();
      ctx.roundRect(tagX, tagY, tagW, 22, 11);
      ctx.fill();
      ctx.strokeStyle = isFrontRunner ? "#1d3557" : "rgba(29, 53, 87, 0.22)";
      ctx.lineWidth = isFrontRunner ? 1.8 : 1.3;
      ctx.stroke();

      ctx.fillStyle = "#1d3557";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, tagX + 7, tagCenterY);
    }

    if (isWinner) {
      ctx.font = "16px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("👑", pos.x, ry - rad - 8);
    }

    ctx.restore();
  }

  destroy() {
    clearTimeout(this.winTimer);
    cancelAnimationFrame(this.rafId);
    this.resizeObs?.disconnect();
    audioEngine.musicStop();
  }
}
