// Pop Picker — High-Scale Classroom Game Hub Orchestrator
// Hardened for 50–120+ concurrent students on Supabase Free Tier:
//   * Asymmetric Realtime (Host-only postgres_changes + 250ms join batching; Student-only room Broadcast)
//   * Compact searchable student wall at 25+ players
//   * Built-in "+ Simulate 60 Students" & "Clear Test Bots" QA tools

import { audioEngine } from "./audio.js";
import { QuestionBank } from "./questions.js";
import {
  syncEngine,
  AVATARS,
  randomAvatar,
  cleanClassCode,
  buildJoinUrl,
} from "./sync.js";
import { DartWheelGame } from "./games/dartWheel.js";
import { BalloonPopGame } from "./games/balloonPop.js";
import { SprintRaceGame } from "./games/sprintRace.js";

const $ = (id) => document.getElementById(id);

const CHIP_COLORS = [
  "#dff3ff", "#fff2c2", "#ffe3df", "#dcf7ec", "#efe5ff", "#ffe9d6",
];
const CONFETTI_COLORS = ["#4db3f0", "#ffd23f", "#ff6b5e", "#5fd8a8", "#b891f2", "#ff9f5a"];
const GAME_LABELS = {
  "dart-wheel": "🎯 Dart Wheel",
  "balloon-pop": "🎈 Pop Picker",
  "sprint-race": "🏁 Turbo Sprint Race",
};

const HOST_PREFS_KEY = "pp_host_prefs_v2";
const COMPACT_WALL_THRESHOLD = 25;

// 60 unique, realistic classroom names for QA Stress-Test Mode
const BOT_NAMES = [
  "Alex B.", "Brianna C.", "Carlos D.", "Diana E.", "Ethan F.", "Fiona G.",
  "Gabe H.", "Hannah I.", "Ivan J.", "Jasmine K.", "Kevin L.", "Luna M.",
  "Marcus N.", "Nadia O.", "Omar P.", "Priya Q.", "Quinn R.", "Riley S.",
  "Sofia T.", "Tariq U.", "Uma V.", "Victor W.", "Wendy X.", "Xavier Y.",
  "Yara Z.", "Zane A.", "Amara B.", "Ben C.", "Chloe D.", "Devon E.",
  "Elena F.", "Felix G.", "Grace H.", "Hector I.", "Iris J.", "Jude K.",
  "Kira L.", "Mateo M.", "Nina N.", "Owen O.", "Paige P.", "Rafael Q.",
  "Sienna R.", "Toby S.", "Valerie T.", "Wyatt U.", "Ximena V.", "Yusuf W.",
  "Zoe X.", "Aiden Y.", "Bella Z.", "Caleb A.", "Daisy B.", "Eli C.",
  "Freya D.", "Gavin E.", "Hazel F.", "Isaac G.", "Jada H.", "Kieran I.",
];

const questionBank = new QuestionBank();

const state = {
  role: "landing", // 'landing' | 'host' | 'student'
  transportMode: "local",
  classData: null,
  hostToken: null,
  students: [], // Real students + optional QA bots (is_bot: true)
  rosterFilter: "",
  me: null,
  roomSub: null,

  activeGameId: "dart-wheel",
  activeGameInstance: null,
  removeAfterPick: true,
  revealMode: "cards",
  timerSeconds: 30,

  currentWinner: null,
  pendingCards: [],
  chosenCardIndex: null,
  activeQuestion: null,
  hostTimerId: null,
  studentTimerId: null,
  lastTurnWinnerKey: null,

  selectedAvatar: randomAvatar(),
};

// ---- Helpers ----
function showScreen(name) {
  ["landing", "join", "student", "host"].forEach((s) => {
    $("screen-" + s).classList.toggle("active", s === name);
  });
  window.scrollTo(0, 0);
}

let toastTimer = null;
function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
}

function showDemoBannerIfNeeded(mode, reason = "") {
  const banner = $("demoBanner");
  if (mode === "local") {
    const text =
      reason === "schema_missing"
        ? `<strong>Local Demo Mode</strong> — Open a 2nd tab to test Student Join right now! Run <code>supabase_schema.sql</code> in Supabase SQL Editor to enable multi-device phones.`
        : `<strong>Local Demo Mode</strong> — Open a 2nd tab to test Student Join, or add Supabase keys in <code>config.js</code> for phones.`;
    $("demoBannerText").innerHTML = text;
    banner.classList.remove("hidden");
  } else {
    banner.classList.add("hidden");
  }
}

function updateSyncBadges(mode, status = "") {
  const isLive = mode === "supabase";
  const hostBadge = $("hostSyncBadge");
  if (hostBadge) {
    if (status === "reconnecting") {
      hostBadge.textContent = "● Reconnecting...";
      hostBadge.className = "conn-pill local";
    } else {
      hostBadge.textContent = isLive ? "● Live Cloud" : "● Local Demo";
      hostBadge.className = "conn-pill " + (isLive ? "live" : "local");
    }
  }
  const stuBadge = $("stuConnPill");
  if (stuBadge) {
    if (status === "reconnecting") {
      stuBadge.textContent = "● Reconnecting...";
      stuBadge.className = "conn-pill local";
    } else {
      stuBadge.textContent = isLive ? "● Connected" : "● Local Tab";
      stuBadge.className = "conn-pill " + (isLive ? "live" : "local");
    }
  }
}

function launchConfetti(containerEl, count = 72) {
  if (!containerEl) return;
  containerEl.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (let i = 0; i < count; i++) {
    const piece = document.createElement("i");
    piece.style.left = Math.random() * 100 + "%";
    piece.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
    piece.style.setProperty("--dx", (Math.random() * 160 - 80) + "px");
    piece.style.setProperty("--spin", (Math.random() * 720 - 360) + "deg");
    piece.style.animationDuration = (2.1 + Math.random() * 1.9) + "s";
    piece.style.animationDelay = (Math.random() * 0.6) + "s";
    frag.append(piece);
  }
  containerEl.append(frag);
}

function renderQrCode(targetEl, url, cellSize = 4) {
  if (!targetEl) return;
  targetEl.innerHTML = "";
  if (typeof window.qrcode === "function") {
    try {
      const qr = window.qrcode(0, "M");
      qr.addData(url);
      qr.make();
      targetEl.innerHTML = qr.createSvgTag({ cellSize, margin: 2, scalable: true });
      return;
    } catch {}
  }
  targetEl.innerHTML = `<span style="font-size:0.75rem;font-weight:700;text-align:center;">QR Ready<br>${state.classData?.code || ""}</span>`;
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    showToast(successMsg);
  }
}

function saveHostPrefs() {
  try {
    localStorage.setItem(
      HOST_PREFS_KEY,
      JSON.stringify({
        removeAfterPick: state.removeAfterPick,
        revealMode: state.revealMode,
        timerSeconds: state.timerSeconds,
        activeGameId: state.activeGameId,
      })
    );
  } catch {}
}

function loadHostPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(HOST_PREFS_KEY));
    if (p && typeof p === "object") {
      if (typeof p.removeAfterPick === "boolean") state.removeAfterPick = p.removeAfterPick;
      if (["cards", "instant", "none"].includes(p.revealMode)) state.revealMode = p.revealMode;
      if ([0, 15, 30, 60].includes(Number(p.timerSeconds))) state.timerSeconds = Number(p.timerSeconds);
      if (["dart-wheel", "balloon-pop", "sprint-race"].includes(p.activeGameId)) {
        state.activeGameId = p.activeGameId;
      }
    }
  } catch {}
}

function saveHostUsedQuestions() {
  if (!state.classData?.code) return;
  try {
    sessionStorage.setItem("pp_used_q_" + state.classData.code, JSON.stringify(questionBank.getUsedIds()));
  } catch {}
}

function loadHostUsedQuestions(code) {
  try {
    const ids = JSON.parse(sessionStorage.getItem("pp_used_q_" + code));
    questionBank.setUsedIds(Array.isArray(ids) ? ids : []);
  } catch {
    questionBank.setUsedIds([]);
  }
}

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, "&#39;");
}

// =========================================================================
// HOST FLOW (Asymmetric Realtime + 250ms Join-Storm Batching)
// =========================================================================
async function enterHostMode({ classData, hostToken, students = [], mode }) {
  state.role = "host";
  state.classData = classData;
  state.hostToken = hostToken;
  state.students = [...students];
  state.rosterFilter = "";
  state.transportMode = mode;
  state.activeGameId = classData.active_game || state.activeGameId || "dart-wheel";

  audioEngine.setRole("host");
  loadHostUsedQuestions(classData.code);
  showDemoBannerIfNeeded(mode, syncEngine.fallbackReason);
  updateSyncBadges(mode);

  const code = classData.code;
  const joinUrl = buildJoinUrl(code);
  $("hostCodeTop").textContent = code;
  $("hostCodeSide").textContent = code;
  $("qrLargeCode").textContent = code;
  $("qrLargeUrl").textContent = joinUrl;
  $("rosterSearchInput").value = "";
  renderQrCode($("qrThumbBox"), joinUrl, 3);
  renderQrCode($("qrLargeBox"), joinUrl, 6);

  $("removeAfterPickToggle").checked = state.removeAfterPick;
  $("revealModeSelect").value = state.revealMode;
  $("timerSelect").value = String(state.timerSeconds);
  updateLockButtonUI();
  updateDeckCounters();
  renderStudentWall();

  // Strict Asymmetric Host Subscription:
  // Only Host listens to class_students postgres_changes, buffered into 250ms batches!
  state.roomSub?.unsubscribe();
  state.roomSub = syncEngine.subscribeRoom(code, classData.id, {
    role: "host",
    onStudentDeltas: (batch) => applyHostStudentDeltas(batch),
    onBroadcast: (type, data) => {
      if (type === "card_picked" || type === "student_pick_card") {
        handleHostCardPick(Number(data.cardIndex), data.client_id);
      }
    },
    onConnectionStatus: (st) => updateSyncBadges(state.transportMode, st),
  });

  showScreen("host");
  mountGame(state.activeGameId, false);
}

// Batched 250ms delta application — zero per-join DOM/canvas thrashing!
function applyHostStudentDeltas(batch) {
  let newlyAdded = [];
  let changed = false;

  for (const delta of batch) {
    if (delta.op === "replace_real" && Array.isArray(delta.students)) {
      const bots = state.students.filter((s) => s.is_bot);
      const prevRealIds = new Set(state.students.filter((s) => !s.is_bot).map((s) => s.client_id));
      for (const s of delta.students) {
        if (!prevRealIds.has(s.client_id)) newlyAdded.push(s);
      }
      state.students = [...delta.students, ...bots];
      changed = true;
    } else if (delta.op === "upsert" && delta.student) {
      const s = delta.student;
      const idx = state.students.findIndex((x) => x.id === s.id || x.client_id === s.client_id);
      if (idx === -1) {
        state.students.push(s);
        newlyAdded.push(s);
      } else {
        state.students[idx] = { ...state.students[idx], ...s };
      }
      changed = true;
    } else if (delta.op === "delete") {
      const before = state.students.length;
      state.students = state.students.filter(
        (x) => (delta.id ? x.id !== delta.id : true) && (delta.client_id ? x.client_id !== delta.client_id : true)
      );
      if (state.students.length !== before) changed = true;
    }
  }

  if (!changed) return;

  if (newlyAdded.length > 0) {
    audioEngine.lobbyJoin();
    if (newlyAdded.length === 1) {
      showToast(`${newlyAdded[0].avatar || "🎉"} ${newlyAdded[0].display_name} joined!`);
    } else {
      showToast(`🎉 +${newlyAdded.length} students joined!`);
    }
  }

  renderStudentWall();
  syncRosterToActiveGame();
}

function getUnpickedStudents() {
  return state.students.filter((s) => !s.is_picked);
}

function renderStudentWall() {
  const wall = $("studentWall");
  const total = state.students.length;
  const activeCount = getUnpickedStudents().length;
  const pickedCount = total - activeCount;

  $("joinedCounter").textContent = `Joined: ${total} | Active: ${activeCount} | Picked: ${pickedCount}`;
  $("resetPoolBtn").disabled = pickedCount === 0;

  // Auto-switch to compact high-density scrollable grid at 25+ students!
  wall.classList.toggle("compact", total >= COMPACT_WALL_THRESHOLD);

  if (total === 0) {
    wall.innerHTML = `<p class="wall-empty">Waiting for students to join...<br>Share code <strong>${state.classData?.code || ""}</strong> or add names below!</p>`;
    return;
  }

  const query = state.rosterFilter.trim().toLowerCase();
  const visible = query
    ? state.students.filter((s) => s.display_name.toLowerCase().includes(query))
    : state.students;

  if (visible.length === 0) {
    wall.innerHTML = `<p class="wall-empty">No students matching "${escapeHtml(state.rosterFilter)}".</p>`;
    return;
  }

  const frag = document.createDocumentFragment();
  visible.forEach((student, idx) => {
    const chip = document.createElement("div");
    chip.className = "stu-chip" + (student.is_picked ? " picked" : "") + (student.is_bot ? " is-bot" : "");
    chip.style.setProperty("--chip-bg", CHIP_COLORS[idx % CHIP_COLORS.length]);

    const av = document.createElement("span");
    av.textContent = student.avatar || "🦊";

    const nm = document.createElement("span");
    nm.className = "stu-chip-name";
    nm.textContent = student.display_name;
    nm.title = student.display_name;

    const kick = document.createElement("button");
    kick.type = "button";
    kick.className = "stu-kick";
    kick.textContent = "✕";
    kick.title = `Remove ${student.display_name}`;
    kick.setAttribute("aria-label", `Remove ${student.display_name}`);
    kick.addEventListener("click", () => handleKickStudent(student));

    chip.append(av, nm, kick);
    frag.append(chip);
  });

  wall.innerHTML = "";
  wall.append(frag);
}

async function handleKickStudent(student) {
  if (!state.classData || !state.hostToken) return;
  try {
    if (!student.is_bot) {
      await syncEngine.hostKickStudent({
        classId: state.classData.id,
        code: state.classData.code,
        hostToken: state.hostToken,
        studentId: student.id,
      });
      state.roomSub?.broadcast("player_kicked", {
        client_id: student.client_id,
        student_id: student.id,
      });
    }
    state.students = state.students.filter((s) => s.id !== student.id);
    renderStudentWall();
    syncRosterToActiveGame();
    showToast(`Removed ${student.display_name}`);
  } catch (err) {
    showToast(err.message || "Could not remove student.");
  }
}

function updateLockButtonUI() {
  const locked = Boolean(state.classData?.is_locked);
  const btn = $("lockRoomBtn");
  btn.textContent = locked ? "🔒 Locked" : "🔓 Open";
  btn.setAttribute("aria-pressed", String(locked));
  btn.classList.toggle("danger-soft", locked);
  btn.classList.toggle("ghost", !locked);
}

async function toggleRoomLock() {
  if (!state.classData || !state.hostToken) return;
  const nextLocked = !state.classData.is_locked;
  try {
    const updated = await syncEngine.hostUpdateClass({
      classId: state.classData.id,
      code: state.classData.code,
      hostToken: state.hostToken,
      is_locked: nextLocked,
    });
    state.classData = { ...state.classData, ...updated, is_locked: nextLocked };
    updateLockButtonUI();
    showToast(nextLocked ? "🔒 Room locked — no new joins allowed" : "🔓 Room unlocked");
  } catch (err) {
    showToast(err.message || "Could not toggle lock.");
  }
}

async function handleResetPickedPool() {
  if (!state.classData || !state.hostToken) return;
  try {
    await syncEngine.hostResetPool({
      classId: state.classData.id,
      code: state.classData.code,
      hostToken: state.hostToken,
    });
    state.students.forEach((s) => { s.is_picked = false; });
    renderStudentWall();
    syncRosterToActiveGame();
    state.roomSub?.broadcast("pool_reset", {
      activeGame: state.activeGameId,
      statusText: "🔄 Picked pool reset! Everyone is back in the game!",
    });
    showToast("🔄 Everyone is back in the pool!");
  } catch (err) {
    showToast(err.message || "Could not reset pool.");
  }
}

// ---- Built-In Crowd Stress-Test QA Helpers ----
function simulate60Students() {
  if (!state.classData) return;
  const existingBotCount = state.students.filter((s) => s.is_bot).length;
  const batchId = Date.now().toString(36);
  const bots = BOT_NAMES.map((baseName, i) => {
    const suffix = existingBotCount > 0 ? ` ${Math.floor(existingBotCount / 60) + 2}` : "";
    return {
      id: `bot_row_${batchId}_${i}`,
      class_id: state.classData.id,
      client_id: `bot_${batchId}_${i}`,
      display_name: `${baseName}${suffix}`,
      avatar: randomAvatar(i),
      is_picked: false,
      is_bot: true,
      joined_at: new Date().toISOString(),
    };
  });

  state.students.push(...bots);
  audioEngine.lobbyJoin();
  renderStudentWall();
  syncRosterToActiveGame();
  showToast(`🧪 Added 60 simulated students (${state.students.length} total)`);
}

function clearTestBots() {
  const before = state.students.length;
  state.students = state.students.filter((s) => !s.is_bot);
  const removed = before - state.students.length;
  renderStudentWall();
  syncRosterToActiveGame();
  showToast(removed > 0 ? `🧹 Cleared ${removed} test bots (real students kept)` : "No test bots to clear.");
}

async function handleEndClass() {
  if (!state.classData || !state.hostToken) return;
  if (!confirm("End this live class session for all connected students?")) return;
  try {
    await syncEngine.hostUpdateClass({
      classId: state.classData.id,
      code: state.classData.code,
      hostToken: state.hostToken,
      status: "ended",
    });
    state.roomSub?.broadcast("class_ended", {});
  } catch {}
  teardownHost();
  showScreen("landing");
  showToast("Class ended.");
}

function teardownHost() {
  clearInterval(state.hostTimerId);
  audioEngine.musicStop();
  state.activeGameInstance?.destroy();
  state.activeGameInstance = null;
  state.roomSub?.unsubscribe();
  state.roomSub = null;
  syncEngine.clearHostSession();
  state.classData = null;
  state.hostToken = null;
  state.students = [];
  state.role = "landing";
  audioEngine.setRole("landing");
  $("revealModal").classList.add("hidden");
  $("questionModal").classList.add("hidden");
  $("qrModal").classList.add("hidden");
  $("settingsModal").classList.add("hidden");
}

// ---- Game Mode Switcher (Preserves Live Roster & Picked State!) ----
function mountGame(gameId, persist = true) {
  state.activeGameId = gameId;
  saveHostPrefs();

  document.querySelectorAll(".game-tab").forEach((tab) => {
    const active = tab.dataset.game === gameId;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });

  state.activeGameInstance?.destroy();
  const stage = $("gameStage");
  stage.innerHTML = "";

  let game;
  if (gameId === "balloon-pop") {
    game = new BalloonPopGame();
  } else if (gameId === "sprint-race") {
    game = new SprintRaceGame();
  } else {
    game = new DartWheelGame();
  }

  state.activeGameInstance = game;
  game.mount(stage, {
    onWinner: (winnerStudent) => handleWinnerSelected(winnerStudent),
    onRequestResetPool: () => handleResetPickedPool(),
    onStatus: (text, eventType = "round_started") => {
      // Coarse broadcast ONLY (throttled ~1–2/sec; zero per-frame data!)
      state.roomSub?.broadcast(eventType, {
        statusText: text,
        activeGame: state.activeGameId,
      });
    },
    isModalOpen: () =>
      !$("revealModal").classList.contains("hidden") ||
      !$("questionModal").classList.contains("hidden") ||
      !$("qrModal").classList.contains("hidden") ||
      !$("settingsModal").classList.contains("hidden"),
  });

  syncRosterToActiveGame();

  if (persist && state.classData && state.hostToken) {
    const newState = {
      phase: "ready",
      activeGame: gameId,
      statusText: `Switched to ${GAME_LABELS[gameId]}! Watch the main screen...`,
    };
    state.classData.active_game = gameId;
    state.classData.current_state = newState;
    syncEngine
      .hostUpdateClass({
        classId: state.classData.id,
        code: state.classData.code,
        hostToken: state.hostToken,
        active_game: gameId,
        current_state: newState,
      })
      .catch(() => {});
    state.roomSub?.broadcast("game_switched", {
      activeGame: gameId,
      statusText: newState.statusText,
    });
  }
}

function syncRosterToActiveGame() {
  state.activeGameInstance?.updateRoster(getUnpickedStudents(), state.students.length);
}

// =========================================================================
// WINNER & QUESTION REVEAL (Coarse Broadcasts, Minimal Payloads)
// =========================================================================
async function handleWinnerSelected(student) {
  if (!student) return;
  state.currentWinner = student;
  state.chosenCardIndex = null;
  state.activeQuestion = null;
  state.pendingCards = [];
  clearInterval(state.hostTimerId);

  audioEngine.musicStop();
  audioEngine.winFanfare();

  $("revealWinnerAvatar").textContent = student.avatar || "🦊";
  $("revealWinnerName").textContent = student.display_name;
  $("hostAnswerBox").classList.add("hidden");
  $("toggleAnswerBtn").classList.add("hidden");
  $("hostTimerWrap").classList.add("hidden");
  $("revealCardsStage").classList.add("hidden");
  $("revealQuestionStage").classList.add("hidden");
  $("revealDeckEmptyStage").classList.add("hidden");

  const winnerPayload = {
    id: student.id,
    client_id: student.client_id,
    display_name: student.display_name,
    avatar: student.avatar || "🦊",
  };

  if (state.revealMode === "none") {
    await publishCoarseRoundEvent("winner_picked", {
      phase: "name_only",
      winner: winnerPayload,
      activeGame: state.activeGameId,
      statusText: `🎉 ${student.display_name} was picked!`,
    });
  } else if (state.revealMode === "cards") {
    const fresh = questionBank.drawFresh(3);
    if (fresh.length === 0) {
      $("revealDeckEmptyStage").classList.remove("hidden");
      await publishCoarseRoundEvent("winner_picked", {
        phase: "name_only",
        winner: winnerPayload,
        activeGame: state.activeGameId,
        statusText: `🎉 ${student.display_name} was picked!`,
      });
    } else {
      state.pendingCards = fresh;
      $("revealCardsStage").classList.remove("hidden");
      $("revealCardsPrompt").textContent =
        `Tap a card here—or let ${student.display_name} tap a mystery card on their phone!`;

      document.querySelectorAll(".host-num-card").forEach((b, i) => {
        b.classList.toggle("hidden", i >= fresh.length);
        b.disabled = false;
        b.classList.remove("chosen", "dim");
      });

      await publishCoarseRoundEvent("winner_picked", {
        phase: "choosing_card",
        winner: winnerPayload,
        cardCount: fresh.length,
        activeGame: state.activeGameId,
        statusText: `🎉 ${student.display_name} was picked! Choosing a mystery card...`,
      });
    }
  } else if (state.revealMode === "instant") {
    const fresh = questionBank.drawFresh(1);
    if (fresh.length === 0) {
      $("revealDeckEmptyStage").classList.remove("hidden");
      await publishCoarseRoundEvent("winner_picked", {
        phase: "name_only",
        winner: winnerPayload,
        activeGame: state.activeGameId,
        statusText: `🎉 ${student.display_name} was picked!`,
      });
    } else {
      const q = fresh[0];
      questionBank.markUsed(q.id);
      saveHostUsedQuestions();
      updateDeckCounters();
      showRevealedQuestionOnHost(q, null);
      const timerStartedAt = state.timerSeconds > 0 ? Date.now() : null;
      await publishCoarseRoundEvent("question_revealed", {
        phase: "question_revealed",
        winner: winnerPayload,
        chosenCardIndex: null,
        question: { id: q.id, category: q.category, text: q.text },
        timerSeconds: state.timerSeconds,
        timerStartedAt,
        activeGame: state.activeGameId,
        statusText: `🎉 ${student.display_name} was picked!`,
      });
    }
  }

  $("revealModal").classList.remove("hidden");
  launchConfetti($("hostConfetti"), 80);
}

async function handleHostCardPick(cardIndex, fromClientId = null) {
  if (state.chosenCardIndex !== null) return;
  if (!state.pendingCards.length) return;
  if (fromClientId && state.currentWinner && fromClientId !== state.currentWinner.client_id) {
    return;
  }
  const idx = Math.max(0, Math.min(state.pendingCards.length - 1, cardIndex));
  const chosen = state.pendingCards[idx];
  if (!chosen) return;

  state.chosenCardIndex = idx;
  questionBank.markUsed(chosen.id);
  saveHostUsedQuestions();
  updateDeckCounters();

  audioEngine.cardChime();

  document.querySelectorAll(".host-num-card").forEach((b, i) => {
    b.disabled = true;
    b.classList.toggle("chosen", i === idx);
    b.classList.toggle("dim", i !== idx);
  });

  const winnerPayload = {
    id: state.currentWinner.id,
    client_id: state.currentWinner.client_id,
    display_name: state.currentWinner.display_name,
    avatar: state.currentWinner.avatar || "🦊",
  };

  setTimeout(async () => {
    if (!state.currentWinner) return;
    $("revealCardsStage").classList.add("hidden");
    showRevealedQuestionOnHost(chosen, idx);
    const timerStartedAt = state.timerSeconds > 0 ? Date.now() : null;
    await publishCoarseRoundEvent("question_revealed", {
      phase: "question_revealed",
      winner: winnerPayload,
      chosenCardIndex: idx,
      question: { id: chosen.id, category: chosen.category, text: chosen.text },
      timerSeconds: state.timerSeconds,
      timerStartedAt,
      activeGame: state.activeGameId,
      statusText: `🎉 ${winnerPayload.display_name} picked Card #${idx + 1}!`,
    });
  }, 600);
}

function showRevealedQuestionOnHost(question, cardIndex) {
  state.activeQuestion = question;
  $("revealQuestionStage").classList.remove("hidden");

  if (cardIndex !== null && cardIndex !== undefined) {
    $("revealCardNumBadge").textContent = `Card #${cardIndex + 1}`;
    $("revealCardNumBadge").classList.remove("hidden");
  } else {
    $("revealCardNumBadge").classList.add("hidden");
  }

  const stats = questionBank.getStats();
  $("revealCategoryBadge").textContent = question.category || "General";
  $("revealDeckLeftBadge").textContent = `Unused: ${stats.unused} / ${stats.total}`;
  $("revealQText").textContent = question.text;

  const hasAnswer = Boolean(question.answer && question.answer.trim());
  $("hostAnswerText").textContent = question.answer || "";
  $("hostAnswerBox").classList.add("hidden");
  $("toggleAnswerBtn").classList.toggle("hidden", !hasAnswer);
  $("toggleAnswerBtn").textContent = "👁 Reveal Answer";

  startHostAnswerTimer(state.timerSeconds);
}

function startHostAnswerTimer(seconds) {
  clearInterval(state.hostTimerId);
  const wrap = $("hostTimerWrap");
  if (!seconds || seconds <= 0) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  let left = seconds;
  const paint = () => {
    $("hostTimerFill").style.width = `${Math.max(0, (left / seconds) * 100)}%`;
    $("hostTimerText").textContent = left > 0 ? `${left}s` : "⏰ Time's up!";
  };
  paint();
  state.hostTimerId = setInterval(() => {
    left--;
    paint();
    if (left > 0 && left <= 5) {
      audioEngine.timerTick(true);
    } else if (left <= 0) {
      clearInterval(state.hostTimerId);
      audioEngine.timerEnd();
    }
  }, 1000);
}

async function publishCoarseRoundEvent(eventName, payload) {
  if (!state.classData || !state.hostToken) return;
  state.classData.current_state = payload;
  state.roomSub?.broadcast(eventName, payload);
  try {
    await syncEngine.hostUpdateClass({
      classId: state.classData.id,
      code: state.classData.code,
      hostToken: state.hostToken,
      current_state: payload,
    });
  } catch {}
}

async function handleNextRound() {
  clearInterval(state.hostTimerId);
  $("revealModal").classList.add("hidden");
  $("hostConfetti").innerHTML = "";

  const winner = state.currentWinner;
  state.currentWinner = null;
  state.pendingCards = [];
  state.chosenCardIndex = null;
  state.activeQuestion = null;

  let pickedClientId = null;
  if (winner && state.removeAfterPick && state.classData && state.hostToken) {
    pickedClientId = winner.client_id;
    const localStu = state.students.find((s) => s.id === winner.id);
    if (localStu) localStu.is_picked = true;
    if (!winner.is_bot) {
      try {
        await syncEngine.hostSetStudentPicked({
          classId: state.classData.id,
          code: state.classData.code,
          hostToken: state.hostToken,
          studentId: winner.id,
          isPicked: true,
        });
      } catch {}
    }
  }

  renderStudentWall();
  state.activeGameInstance?.reset();
  syncRosterToActiveGame();

  await publishCoarseRoundEvent("round_reset", {
    phase: "ready",
    winner: null,
    question: null,
    pickedClientId,
    activeGame: state.activeGameId,
    statusText: "Watch the main screen — next round coming up!",
  });
}

// =========================================================================
// QUESTION BANK MANAGER UI
// =========================================================================
function updateDeckCounters() {
  const stats = questionBank.getStats();
  $("headerDeckCount").textContent = `${stats.unused}/${stats.total}`;
  $("qmUnusedBadge").textContent = `Unused Questions: ${stats.unused} / ${stats.total}`;
}

function populateDeckSelectors() {
  const cats = questionBank.getCategories();
  const activeSel = $("qmActiveDeck");
  const filterSel = $("qmFilterCategory");
  const dataList = $("qmCategorySuggestions");

  const customCount = questionBank.getDeckQuestions("custom").length;
  const allCount = questionBank.getAllQuestions().length;

  activeSel.innerHTML = `
    <option value="all">All Decks (${allCount} questions)</option>
    <option value="custom">My Custom Questions Only (${customCount})</option>
    ${cats.map((c) => `<option value="${escapeAttr(c)}">${escapeHtml(c)} (${questionBank.getDeckQuestions(c).length})</option>`).join("")}
  `;
  activeSel.value = questionBank.activeDeck;

  const prevFilter = filterSel.value || "all";
  filterSel.innerHTML = `
    <option value="all">All Categories</option>
    <option value="custom">My Custom Only</option>
    ${cats.map((c) => `<option value="${escapeAttr(c)}">${escapeHtml(c)}</option>`).join("")}
  `;
  if ([...filterSel.options].some((o) => o.value === prevFilter)) {
    filterSel.value = prevFilter;
  }

  dataList.innerHTML = cats.map((c) => `<option value="${escapeAttr(c)}"></option>`).join("");
}

function renderQuestionList() {
  const search = ($("qmSearchInput").value || "").trim().toLowerCase();
  const catFilter = $("qmFilterCategory").value || "all";
  let list = questionBank.getDeckQuestions(catFilter);
  if (search) {
    list = list.filter(
      (q) =>
        q.text.toLowerCase().includes(search) ||
        (q.category || "").toLowerCase().includes(search) ||
        (q.answer || "").toLowerCase().includes(search)
    );
  }

  const ul = $("qmList");
  if (!list.length) {
    ul.innerHTML = `<li class="qm-item"><span>No questions match this filter. Add or bulk-paste some!</span></li>`;
    return;
  }

  const frag = document.createDocumentFragment();
  list.forEach((q) => {
    const isUsed = questionBank.usedIds.has(q.id);
    const li = document.createElement("li");
    li.className = "qm-item" + (isUsed ? " used" : "");

    const left = document.createElement("div");
    left.innerHTML = `
      <div class="qm-item-meta">
        <span class="qm-tag">${escapeHtml(q.category)}</span>
        <span class="qm-tag ${isUsed ? "used" : "fresh"}">${isUsed ? "Used" : "Fresh"}</span>
        ${q.isCustom ? '<span class="qm-tag custom">Custom</span>' : ""}
      </div>
      <div class="qm-item-text">${escapeHtml(q.text)}</div>
      ${q.answer ? `<div class="qm-item-ans">💡 Answer: ${escapeHtml(q.answer)}</div>` : ""}
    `;

    const actions = document.createElement("div");
    actions.className = "qm-item-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "qm-mini-btn";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => {
      $("qmEditId").value = q.id;
      $("qmText").value = q.text;
      $("qmCategory").value = q.category;
      $("qmAnswer").value = q.answer || "";
      $("qmSaveSingleBtn").textContent = "Save Changes";
      $("qmCancelEditBtn").classList.remove("hidden");
      switchQmTab("add");
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "qm-mini-btn del";
    delBtn.textContent = "✕";
    delBtn.setAttribute("aria-label", "Delete question");
    delBtn.addEventListener("click", () => {
      questionBank.deleteQuestion(q.id);
      refreshQuestionManagerUI();
      showToast("Question deleted");
    });

    actions.append(editBtn, delBtn);
    li.append(left, actions);
    frag.append(li);
  });

  ul.innerHTML = "";
  ul.append(frag);
}

function refreshQuestionManagerUI() {
  populateDeckSelectors();
  updateDeckCounters();
  renderQuestionList();
}

function switchQmTab(tabName) {
  document.querySelectorAll(".qm-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.qmTab === tabName);
  });
  $("qmTabBrowse").classList.toggle("hidden", tabName !== "browse");
  $("qmTabAdd").classList.toggle("hidden", tabName !== "add");
  $("qmTabBulk").classList.toggle("hidden", tabName !== "bulk");
  $("qmTabIo").classList.toggle("hidden", tabName !== "io");
}

function resetSingleQuestionForm() {
  $("qmEditId").value = "";
  $("qmText").value = "";
  $("qmCategory").value = "";
  $("qmAnswer").value = "";
  $("qmSaveSingleBtn").textContent = "Add Question";
  $("qmCancelEditBtn").classList.add("hidden");
}

// =========================================================================
// STUDENT FLOW (Zero-Account Join + Broadcast-Only Mobile View)
// =========================================================================
function initAvatarPicker() {
  const grid = $("avatarPicker");
  grid.innerHTML = "";
  AVATARS.forEach((emoji) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "avatar-opt" + (emoji === state.selectedAvatar ? " selected" : "");
    btn.textContent = emoji;
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", String(emoji === state.selectedAvatar));
    btn.addEventListener("click", () => {
      state.selectedAvatar = emoji;
      grid.querySelectorAll(".avatar-opt").forEach((b) => {
        const sel = b.textContent === emoji;
        b.classList.toggle("selected", sel);
        b.setAttribute("aria-checked", String(sel));
      });
    });
    grid.append(btn);
  });
}

async function enterStudentMode({ classData, student, mode }) {
  state.role = "student";
  state.classData = classData;
  state.me = student;
  state.transportMode = mode;
  state.lastTurnWinnerKey = null;

  // Classroom Audio Rule: BGM strictly muted on Student devices!
  audioEngine.setRole("student");
  showDemoBannerIfNeeded(mode, syncEngine.fallbackReason);
  updateSyncBadges(mode);

  $("stuAvatar").textContent = student.avatar || "🦊";
  $("stuBigAvatar").textContent = student.avatar || "🦊";
  $("stuName").textContent = student.display_name;
  $("stuCode").textContent = classData.code;
  $("stuPickedNotice").classList.toggle("hidden", !student.is_picked);
  $("studentNoticeOverlay").classList.add("hidden");
  $("studentTurnOverlay").classList.add("hidden");

  applyStudentClassState(classData.current_state || {}, classData.active_game);

  // STRICT ASYMMETRIC SUBSCRIPTION:
  // Student ONLY listens to coarse Broadcast events on `room:CODE` (ZERO postgres_changes, ZERO Presence!)
  state.roomSub?.unsubscribe();
  state.roomSub = syncEngine.subscribeRoom(classData.code, classData.id, {
    role: "student",
    onBroadcast: (type, data) => {
      if (type === "player_kicked" && data.client_id === state.me?.client_id) {
        showStudentNotice("🚫", "Removed from Class", "You were removed from this room by the teacher.");
      } else if (type === "class_ended") {
        showStudentNotice("👋", "Class Ended", "Your teacher has ended this class session. Great job today!");
      } else if (type === "pool_reset") {
        if (state.me) state.me.is_picked = false;
        $("stuPickedNotice").classList.add("hidden");
        $("stuHeadline").textContent = "Pool Reset!";
        $("stuStatusText").textContent = data.statusText || "Everyone is back in the game!";
      } else if (type === "round_started" || type === "game_switched") {
        if (data.activeGame) {
          $("stuGameChip").textContent = GAME_LABELS[data.activeGame] || "🎯 Classroom Game";
        }
        $("stuHeadline").textContent = type === "game_switched" ? "You're in!" : "Round Underway!";
        $("stuStatusText").textContent = data.statusText || "Watch the main screen...";
      } else if (type === "winner_picked" || type === "question_revealed" || type === "round_reset") {
        if (type === "round_reset" && data.pickedClientId && data.pickedClientId === state.me?.client_id) {
          state.me.is_picked = true;
          $("stuPickedNotice").classList.remove("hidden");
        }
        applyStudentClassState(data || {}, data?.activeGame || state.classData?.active_game);
      }
    },
    onConnectionStatus: (st) => updateSyncBadges(state.transportMode, st),
  });

  showScreen("student");
}

function applyStudentClassState(cs, activeGame) {
  const gameKey = cs?.activeGame || activeGame || "dart-wheel";
  $("stuGameChip").textContent = GAME_LABELS[gameKey] || "🎯 Dart Wheel";

  const winner = cs?.winner;
  const isMe = Boolean(winner && state.me && winner.client_id === state.me.client_id);

  if (!winner || cs?.phase === "ready") {
    clearInterval(state.studentTimerId);
    $("studentTurnOverlay").classList.add("hidden");
    $("stuConfetti").innerHTML = "";
    state.lastTurnWinnerKey = null;
    $("stuHeadline").textContent = "You're in!";
    $("stuStatusText").textContent = cs?.statusText || "Watch the main screen...";
    return;
  }

  if (!isMe) {
    clearInterval(state.studentTimerId);
    $("studentTurnOverlay").classList.add("hidden");
    $("stuHeadline").textContent = `${winner.avatar || "🎉"} ${winner.display_name} was picked!`;
    $("stuStatusText").textContent = cs?.statusText || "Watch the main screen for their question!";
    return;
  }

  const overlay = $("studentTurnOverlay");
  const turnKey = `${winner.client_id}_${cs.phase}_${cs.question?.id || "none"}`;
  const firstTimeTrigger = overlay.classList.contains("hidden");

  $("stuTurnAvatar").textContent = state.me.avatar || "🦊";
  $("stuTurnName").textContent = state.me.display_name;
  $("stuCardsStage").classList.add("hidden");
  $("stuQuestionStage").classList.add("hidden");
  $("stuNameOnlyStage").classList.add("hidden");

  if (cs.phase === "choosing_card") {
    $("stuCardsStage").classList.remove("hidden");
    const count = Number(cs.cardCount || 3);
    document.querySelectorAll(".stu-num-card").forEach((b, i) => {
      b.classList.toggle("hidden", i >= count);
      b.disabled = false;
      b.classList.remove("chosen", "dim");
    });
  } else if (cs.phase === "question_revealed" && cs.question) {
    $("stuQuestionStage").classList.remove("hidden");
    $("stuQCategory").textContent = cs.question.category || "Question";
    $("stuQText").textContent = cs.question.text || "";
    startStudentTimer(Number(cs.timerSeconds || 0), cs.timerStartedAt);
  } else {
    $("stuNameOnlyStage").classList.remove("hidden");
  }

  overlay.classList.remove("hidden");

  if (firstTimeTrigger || state.lastTurnWinnerKey !== turnKey) {
    state.lastTurnWinnerKey = turnKey;
    if (firstTimeTrigger) {
      launchConfetti($("stuConfetti"), 65);
      audioEngine.studentTurnChime();
      if (navigator.vibrate) {
        try { navigator.vibrate([120, 60, 200]); } catch {}
      }
    }
  }
}

function startStudentTimer(seconds, startedAt) {
  clearInterval(state.studentTimerId);
  const wrap = $("stuTimerWrap");
  if (!seconds || seconds <= 0) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  const elapsed = startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0;
  let left = Math.max(0, seconds - elapsed);
  const paint = () => {
    $("stuTimerFill").style.width = `${Math.max(0, (left / seconds) * 100)}%`;
    $("stuTimerText").textContent = left > 0 ? `${left}s` : "⏰ Time's up!";
  };
  paint();
  if (left <= 0) return;
  state.studentTimerId = setInterval(() => {
    left--;
    paint();
    if (left <= 0) clearInterval(state.studentTimerId);
  }, 1000);
}

function showStudentNotice(icon, title, msg) {
  clearInterval(state.studentTimerId);
  $("studentTurnOverlay").classList.add("hidden");
  $("stuNoticeIcon").textContent = icon;
  $("stuNoticeTitle").textContent = title;
  $("stuNoticeMsg").textContent = msg;
  $("studentNoticeOverlay").classList.remove("hidden");
  state.roomSub?.unsubscribe();
  state.roomSub = null;
  syncEngine.clearStudentSession();
}

// =========================================================================
// EVENT WIRING
// =========================================================================
function bindEvents() {
  $("demoBannerClose").addEventListener("click", () => $("demoBanner").classList.add("hidden"));

  $("hostClassBtn").addEventListener("click", async () => {
    audioEngine.unlock();
    const btn = $("hostClassBtn");
    btn.disabled = true;
    btn.textContent = "Creating live room...";
    try {
      const created = await syncEngine.createClass({
        activeGame: state.activeGameId,
        initialState: { phase: "ready", statusText: "Watch the main screen..." },
      });
      await enterHostMode({
        classData: created.classData,
        hostToken: created.hostToken,
        students: [],
        mode: created.mode,
      });
    } catch (err) {
      showToast(err.message || "Could not create class.");
    } finally {
      btn.disabled = false;
      btn.textContent = "Host a Class →";
    }
  });

  $("goJoinBtn").addEventListener("click", () => {
    $("joinError").textContent = "";
    showScreen("join");
    ($("joinCodeInput").value.length === 6 ? $("joinNameInput") : $("joinCodeInput")).focus();
  });

  $("joinBackBtn").addEventListener("click", () => showScreen("landing"));

  $("joinCodeInput").addEventListener("input", (e) => {
    e.target.value = cleanClassCode(e.target.value);
  });

  $("joinForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    audioEngine.unlock();
    const code = cleanClassCode($("joinCodeInput").value);
    const name = $("joinNameInput").value.trim();
    $("joinError").textContent = "";
    const submitBtn = $("joinSubmitBtn");
    submitBtn.disabled = true;
    submitBtn.textContent = "Joining...";
    try {
      const joined = await syncEngine.joinClass({
        code,
        displayName: name,
        avatar: state.selectedAvatar,
      });
      await enterStudentMode(joined);
    } catch (err) {
      $("joinError").textContent = err.message || "Could not join class.";
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Join Class! 🎉";
    }
  });

  $("stuLeaveBtn").addEventListener("click", async () => {
    if (state.classData && state.me) {
      await syncEngine.studentLeaveClass({
        classId: state.classData.id,
        code: state.classData.code,
        clientId: state.me.client_id,
      });
    }
    state.roomSub?.unsubscribe();
    state.roomSub = null;
    state.role = "landing";
    audioEngine.setRole("landing");
    showScreen("landing");
  });

  $("stuNoticeOkBtn").addEventListener("click", () => {
    $("studentNoticeOverlay").classList.add("hidden");
    state.role = "landing";
    audioEngine.setRole("landing");
    showScreen("landing");
  });

  document.querySelectorAll(".stu-num-card").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.stuCard);
      document.querySelectorAll(".stu-num-card").forEach((b, i) => {
        b.disabled = true;
        b.classList.toggle("chosen", i === idx);
        b.classList.toggle("dim", i !== idx);
      });
      state.roomSub?.broadcast("card_picked", {
        client_id: state.me?.client_id,
        cardIndex: idx,
      });
    });
  });

  const copyCode = () => {
    if (state.classData?.code) copyText(state.classData.code, `Copied code: ${state.classData.code}`);
  };
  const copyLink = () => {
    if (state.classData?.code) copyText(buildJoinUrl(state.classData.code), "Copied student join link!");
  };

  $("copyCodeTopBtn").addEventListener("click", copyCode);
  $("copyCodeBtn").addEventListener("click", copyCode);
  $("copyLinkTopBtn").addEventListener("click", copyLink);
  $("copyLinkBtn").addEventListener("click", copyLink);
  $("qrModalCopyLinkBtn").addEventListener("click", copyLink);

  const openQr = () => $("qrModal").classList.remove("hidden");
  $("openQrTopBtn").addEventListener("click", openQr);
  $("qrThumbBtn").addEventListener("click", openQr);
  $("qrModalCloseBtn").addEventListener("click", () => $("qrModal").classList.add("hidden"));

  $("endClassBtn").addEventListener("click", handleEndClass);

  // Fast roster search / filter
  $("rosterSearchInput").addEventListener("input", (e) => {
    state.rosterFilter = e.target.value;
    renderStudentWall();
  });

  document.querySelectorAll(".game-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const nextGame = tab.dataset.game;
      if (nextGame === state.activeGameId) return;
      audioEngine.unlock();
      mountGame(nextGame, true);
    });
  });

  $("revealModeSelect").addEventListener("change", (e) => {
    state.revealMode = e.target.value;
    saveHostPrefs();
  });

  $("timerSelect").addEventListener("change", (e) => {
    state.timerSeconds = Number(e.target.value) || 0;
    saveHostPrefs();
  });

  $("lockRoomBtn").addEventListener("click", toggleRoomLock);
  $("resetPoolBtn").addEventListener("click", handleResetPickedPool);
  $("removeAfterPickToggle").addEventListener("change", (e) => {
    state.removeAfterPick = e.target.checked;
    saveHostPrefs();
  });

  $("manualAddBtn").addEventListener("click", async () => {
    const raw = $("manualNamesInput").value;
    const names = raw
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!names.length) {
      showToast("Type or paste at least one name first.");
      return;
    }
    if (!state.classData || !state.hostToken) return;
    try {
      const added = await syncEngine.hostAddStudents({
        classId: state.classData.id,
        code: state.classData.code,
        hostToken: state.hostToken,
        names,
      });
      $("manualNamesInput").value = "";
      const existingIds = new Set(state.students.map((s) => s.id));
      for (const s of added) {
        if (!existingIds.has(s.id)) state.students.push(s);
      }
      audioEngine.lobbyJoin();
      renderStudentWall();
      syncRosterToActiveGame();
      showToast(`Added ${names.length} student${names.length === 1 ? "" : "s"} to live roster!`);
    } catch (err) {
      showToast(err.message || "Could not add names.");
    }
  });

  // Built-in QA Stress-Test Controls
  $("sim60BotsBtn").addEventListener("click", () => {
    audioEngine.unlock();
    simulate60Students();
    $("settingsModal").classList.add("hidden");
  });
  $("clearBotsBtn").addEventListener("click", () => {
    clearTestBots();
    $("settingsModal").classList.add("hidden");
  });

  document.querySelectorAll(".host-num-card").forEach((btn) => {
    btn.addEventListener("click", () => handleHostCardPick(Number(btn.dataset.hostCard)));
  });

  $("toggleAnswerBtn").addEventListener("click", () => {
    const box = $("hostAnswerBox");
    const isHidden = box.classList.toggle("hidden");
    $("toggleAnswerBtn").textContent = isHidden ? "👁 Reveal Answer" : "🙈 Hide Answer";
  });

  $("revealShuffleBtn").addEventListener("click", () => {
    questionBank.resetUsedPool();
    saveHostUsedQuestions();
    updateDeckCounters();
    $("revealDeckEmptyStage").classList.add("hidden");
    showToast("🔀 Question deck shuffled & reset!");
    if (state.currentWinner) handleWinnerSelected(state.currentWinner);
  });

  $("nextRoundBtn").addEventListener("click", handleNextRound);

  // Question Bank Manager Modal
  $("openQuestionsBtn").addEventListener("click", () => {
    refreshQuestionManagerUI();
    switchQmTab("browse");
    $("questionModal").classList.remove("hidden");
  });
  $("qmCloseBtn").addEventListener("click", () => {
    resetSingleQuestionForm();
    $("questionModal").classList.add("hidden");
  });

  document.querySelectorAll(".qm-tab").forEach((tab) => {
    tab.addEventListener("click", () => switchQmTab(tab.dataset.qmTab));
  });

  $("qmActiveDeck").addEventListener("change", (e) => {
    questionBank.setActiveDeck(e.target.value);
    updateDeckCounters();
    showToast("Active deck updated!");
  });

  $("qmShuffleResetBtn").addEventListener("click", () => {
    questionBank.resetUsedPool();
    saveHostUsedQuestions();
    refreshQuestionManagerUI();
    showToast("🔀 Deck shuffled! All questions are fresh again.");
  });

  $("qmSearchInput").addEventListener("input", renderQuestionList);
  $("qmFilterCategory").addEventListener("change", renderQuestionList);

  $("qmAddForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const editId = $("qmEditId").value;
    const text = $("qmText").value.trim();
    const category = $("qmCategory").value.trim() || "My Custom Questions";
    const answer = $("qmAnswer").value.trim();
    if (!text) return;

    if (editId) {
      questionBank.updateQuestion(editId, { text, category, answer });
      showToast("Question updated!");
    } else {
      questionBank.addQuestion({ text, category, answer });
      showToast("Question added to bank!");
    }
    resetSingleQuestionForm();
    refreshQuestionManagerUI();
    switchQmTab("browse");
  });

  $("qmCancelEditBtn").addEventListener("click", () => {
    resetSingleQuestionForm();
    switchQmTab("browse");
  });

  $("qmBulkImportBtn").addEventListener("click", () => {
    const raw = $("qmBulkInput").value;
    const cat = $("qmBulkCategory").value.trim() || "My Custom Questions";
    const added = questionBank.bulkImport(raw, cat);
    if (!added.length) {
      showToast("Paste at least one question (one per line).");
      return;
    }
    $("qmBulkInput").value = "";
    refreshQuestionManagerUI();
    switchQmTab("browse");
    showToast(`📋 Imported ${added.length} question${added.length === 1 ? "" : "s"}!`);
  });

  $("qmExportJsonBtn").addEventListener("click", () => {
    const json = questionBank.exportJSON();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "pop-picker-questions.json";
    a.click();
    URL.revokeObjectURL(url);
    showToast("Exported questions JSON!");
  });

  $("qmImportJsonInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const count = questionBank.importJSON(text);
      refreshQuestionManagerUI();
      showToast(`Imported ${count} new question${count === 1 ? "" : "s"}!`);
    } catch (err) {
      showToast(err.message || "Invalid JSON file.");
    } finally {
      e.target.value = "";
    }
  });

  $("qmRestoreStartersBtn").addEventListener("click", () => {
    questionBank.restoreStarterDecks();
    refreshQuestionManagerUI();
    showToast("Restored built-in starter decks!");
  });

  // Audio Controls
  const syncSoundIcons = () => {
    $("soundToggleBtn").textContent = audioEngine.soundOn ? "🔊" : "🔇";
    $("soundToggleBtn").setAttribute("aria-pressed", String(audioEngine.soundOn));
    $("muteAllBtn").textContent = audioEngine.soundOn ? "Mute All Sounds" : "Unmute All Sounds";
  };

  $("musicVol").value = String(Math.round(audioEngine.vol.music * 100));
  $("sfxVol").value = String(Math.round(audioEngine.vol.sfx * 100));
  syncSoundIcons();

  $("soundToggleBtn").addEventListener("click", () => {
    audioEngine.setSoundOn(!audioEngine.soundOn);
    syncSoundIcons();
  });
  $("muteAllBtn").addEventListener("click", () => {
    audioEngine.setSoundOn(!audioEngine.soundOn);
    syncSoundIcons();
  });
  $("musicVol").addEventListener("input", (e) => {
    audioEngine.setMusicVolume(Number(e.target.value) / 100);
  });
  $("sfxVol").addEventListener("input", (e) => {
    audioEngine.setSfxVolume(Number(e.target.value) / 100);
  });
  $("sfxVol").addEventListener("change", () => audioEngine.lobbyJoin());

  $("settingsOpenBtn").addEventListener("click", () => $("settingsModal").classList.remove("hidden"));
  $("settingsCloseBtn").addEventListener("click", () => $("settingsModal").classList.add("hidden"));

  ["questionModal", "qrModal", "settingsModal"].forEach((id) => {
    $(id).addEventListener("click", (e) => {
      if (e.target === $(id)) $(id).classList.add("hidden");
    });
  });

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (btn && !btn.classList.contains("balloon") && state.role !== "student") {
      audioEngine.click();
    }
  });
}

// =========================================================================
// BOOTSTRAP
// =========================================================================
async function init() {
  loadHostPrefs();
  initAvatarPicker();
  bindEvents();
  updateDeckCounters();

  const transport = await syncEngine.init();
  state.transportMode = transport.mode;
  showDemoBannerIfNeeded(transport.mode, transport.fallbackReason);

  const params = new URLSearchParams(window.location.search);
  const urlCode = cleanClassCode(params.get("code") || "");
  if (urlCode.length === 6) {
    const savedStu = syncEngine.loadStudentSession();
    if (savedStu && savedStu.code === urlCode) {
      const restored = await syncEngine.restoreStudentSession();
      if (restored) {
        await enterStudentMode(restored);
        return;
      }
    }
    $("joinCodeInput").value = urlCode;
    showScreen("join");
    $("joinNameInput").focus();
    return;
  }

  const restoredHost = await syncEngine.restoreHostSession();
  if (restoredHost) {
    await enterHostMode(restoredHost);
    showToast(`Restored live room ${restoredHost.classData.code}`);
    return;
  }

  const restoredStudent = await syncEngine.restoreStudentSession();
  if (restoredStudent) {
    await enterStudentMode(restoredStudent);
    return;
  }

  showScreen("landing");
}

init();
