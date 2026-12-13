// Pop Picker — Classroom Game Hub Orchestrator (UX/UI Overhaul + Custom-First Questions)
// Guided 3-step Teacher flow (Home -> Quick Setup -> Projector Lobby -> Stage-First Game),
// Custom-first 0-question default with Saved Sets & Opt-in Sample Packs,
// Smart 1-tap QR Student Join, zero alert()/confirm(), and 50–120+ student Realtime/Canvas scale.

import { audioEngine } from "./audio.js";
import { QuestionBank, SAMPLE_PACKS, parseBulkLines } from "./questions.js";
import {
  syncEngine,
  AVATARS,
  randomAvatar,
  cleanClassCode,
  formatCodeSpaced,
  buildJoinUrl,
  isPreviewOrLocalUrl,
  getPublicUrlOverride,
  setPublicUrlOverride,
} from "./sync.js";
import { DartWheelGame } from "./games/dartWheel.js";
import { BalloonPopGame } from "./games/balloonPop.js";
import { SprintRaceGame } from "./games/sprintRace.js";

const $ = (id) => document.getElementById(id);

const CHIP_COLORS = ["#e0f2fe", "#fef3c7", "#ffe4e6", "#d1fae5", "#ede9fe", "#ffedd5"];
const CONFETTI_COLORS = ["#38bdf8", "#ffd23f", "#ff6b5e", "#34d399", "#a78bfa", "#fb923c"];
const GAME_LABELS = {
  "dart-wheel": "🎯 Dart Wheel",
  "balloon-pop": "🎈 Balloon Pop",
  "sprint-race": "🏁 Sprint Race",
};

const HOST_PREFS_KEY = "pp_host_prefs_v3";
const COMPACT_WALL_THRESHOLD = 25;

// 60 unique classroom names for built-in QA Stress-Test Mode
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
  hostView: "lobby", // 'lobby' | 'game'
  transportMode: "local",
  classData: null,
  className: "My Class",
  hostToken: null,
  students: [],
  rosterFilter: "",
  me: null,
  roomSub: null,

  // Setup & round preferences
  activeGameId: "dart-wheel",
  activeGameInstance: null,
  questionMode: "custom", // 'custom' | 'none'
  revealStyle: "cards",   // 'cards' | 'instant'
  removeAfterPick: true,
  timerSeconds: 30,

  // Current round reveal
  currentWinner: null,
  pendingCards: [],
  chosenCardIndex: null,
  activeQuestion: null,
  hostTimerId: null,
  studentTimerId: null,
  lastTurnWinnerKey: null,

  // Student join state
  selectedAvatar: randomAvatar(),
  qrJoinActive: false,

  // Custom modal promise resolver
  confirmResolver: null,
};

// ---- Helpers ----
function showScreen(name) {
  ["landing", "setup", "lobby", "game", "join", "student"].forEach((s) => {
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

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Crisp custom confirm/prompt dialog (ZERO browser alert()/confirm()!)
function openDialog({ title, message, confirmLabel = "Confirm", danger = false, promptPlaceholder = null, defaultValue = "" }) {
  return new Promise((resolve) => {
    state.confirmResolver = resolve;
    $("confirmTitle").textContent = title;
    $("confirmMessage").textContent = message;
    const okBtn = $("confirmOkBtn");
    okBtn.textContent = confirmLabel;
    okBtn.className = "btn " + (danger ? "btn-coral" : "btn-mint");

    const wrap = $("confirmInputWrap");
    const inp = $("confirmInput");
    if (promptPlaceholder !== null) {
      wrap.classList.remove("hidden");
      inp.placeholder = promptPlaceholder;
      inp.value = defaultValue;
      setTimeout(() => inp.focus(), 40);
    } else {
      wrap.classList.add("hidden");
      inp.value = "";
    }
    $("confirmModal").classList.remove("hidden");
  });
}

function closeDialog(result) {
  $("confirmModal").classList.add("hidden");
  const resolver = state.confirmResolver;
  state.confirmResolver = null;
  if (resolver) resolver(result);
}

function showDemoBannerIfNeeded(mode, reason = "") {
  const banner = $("demoBanner");
  if (mode === "local") {
    const text =
      reason === "schema_missing"
        ? `<strong>Local Demo Mode</strong> — Open a 2nd tab to test Student Join right now, or run <code>supabase_schema.sql</code> in Supabase for phones.`
        : `<strong>Local Demo Mode</strong> — Open a 2nd tab to test Student Join, or add Supabase keys in <code>config.js</code> for phones.`;
    $("demoBannerText").innerHTML = text;
    banner.classList.remove("hidden");
  } else {
    banner.classList.add("hidden");
  }
}

function updateSyncBadges(mode, status = "") {
  const isLive = mode === "supabase";
  const label = status === "reconnecting" ? "● Reconnecting..." : isLive ? "● Live Cloud" : "● Local Demo";
  const cls = "conn-pill " + (status === "reconnecting" || !isLive ? "local" : "live");

  if ($("lobbySyncBadge")) {
    $("lobbySyncBadge").textContent = label;
    $("lobbySyncBadge").className = cls;
  }
  if ($("stageSyncDot")) {
    $("stageSyncDot").className = "status-dot " + (isLive && status !== "reconnecting" ? "live" : "local");
  }
  if ($("stuConnPill")) {
    $("stuConnPill").textContent = status === "reconnecting" ? "● Reconnecting..." : isLive ? "● Live" : "● Local Tab";
    $("stuConnPill").className = cls;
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
    piece.style.animationDuration = (2.0 + Math.random() * 1.9) + "s";
    piece.style.animationDelay = (Math.random() * 0.5) + "s";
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
  targetEl.innerHTML = `<span style="font-size:0.8rem;font-weight:700;">QR: ${state.classData?.code || ""}</span>`;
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
        revealStyle: state.revealStyle,
        timerSeconds: state.timerSeconds,
      })
    );
  } catch {}
}

function loadHostPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(HOST_PREFS_KEY));
    if (p && typeof p === "object") {
      if (typeof p.removeAfterPick === "boolean") state.removeAfterPick = p.removeAfterPick;
      if (["cards", "instant"].includes(p.revealStyle)) state.revealStyle = p.revealStyle;
      if ([0, 15, 30, 60].includes(Number(p.timerSeconds))) state.timerSeconds = Number(p.timerSeconds);
    }
  } catch {}
}

function saveSessionQuestions() {
  if (!state.classData?.code) return;
  try {
    sessionStorage.setItem(
      "pp_session_q_" + state.classData.code,
      JSON.stringify({
        mode: state.questionMode,
        revealStyle: state.revealStyle,
        ...questionBank.exportSessionPayload(),
      })
    );
  } catch {}
}

function loadSessionQuestions(code) {
  try {
    const raw = JSON.parse(sessionStorage.getItem("pp_session_q_" + code));
    if (raw) {
      if (raw.mode === "none" || raw.mode === "custom") state.questionMode = raw.mode;
      if (raw.revealStyle === "cards" || raw.revealStyle === "instant") state.revealStyle = raw.revealStyle;
      questionBank.restoreSessionPayload(raw);
      return;
    }
  } catch {}
  questionBank.resetToClean();
}

// =========================================================================
// STEP 2: QUICK CLASS SETUP (Custom-First, 0 Pre-Loaded Questions!)
// =========================================================================
function openQuickSetup() {
  // Always start a brand-new class CLEAN with 0 auto-loaded questions!
  questionBank.resetToClean();
  state.className = "";
  state.activeGameId = "dart-wheel";
  state.questionMode = "custom";

  $("setupClassName").value = "";
  $("setupQuickQInput").value = "";
  $("setupQuickAnsInput").value = "";
  $("setupAnsWrap").classList.add("hidden");
  $("setupBulkInput").value = "";
  $("setupBulkCounter").textContent = "0 questions ready to add";

  syncSetupGameCards();
  syncSetupQuestionModeUI();
  switchSetupQTab("single");
  renderSetupQuestionList();
  showScreen("setup");
  $("setupClassName").focus();
}

function syncSetupGameCards() {
  document.querySelectorAll("[data-setup-game]").forEach((card) => {
    const active = card.dataset.setupGame === state.activeGameId;
    card.classList.toggle("active", active);
    card.setAttribute("aria-checked", String(active));
  });
}

function syncSetupQuestionModeUI() {
  document.querySelectorAll("[data-qmode]").forEach((btn) => {
    const active = btn.dataset.qmode === state.questionMode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  $("setupQuestionsPanel").classList.toggle("hidden", state.questionMode !== "custom");
  $("setupNoQuestionsNote").classList.toggle("hidden", state.questionMode !== "none");
}

function switchSetupQTab(tab) {
  document.querySelectorAll("[data-setup-qtab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.setupQtab === tab);
  });
  $("setupQSingle").classList.toggle("hidden", tab !== "single");
  $("setupQBulk").classList.toggle("hidden", tab !== "bulk");
}

function renderCustomQuestionList(ulEl, { isSetup = false } = {}) {
  const list = questionBank.getAll();
  const stats = questionBank.getStats();

  if (isSetup) {
    $("setupQCountBadge").textContent = `${stats.total} ${stats.total === 1 ? "question" : "questions"}`;
    $("setupSaveSetBtn").classList.toggle("hidden", stats.total === 0);
    ulEl.classList.toggle("hidden", stats.total === 0);
  }

  if (list.length === 0) {
    ulEl.innerHTML = isSetup
      ? ""
      : `<li class="cq-item"><div class="cq-body"><span class="muted-sm">No custom questions yet. Type one above, bulk paste, or browse optional Sample Packs!</span></div></li>`;
    return;
  }

  const frag = document.createDocumentFragment();
  list.forEach((q, idx) => {
    const isUsed = questionBank.usedIds.has(q.id);
    const li = document.createElement("li");
    li.className = "cq-item" + (isUsed ? " used" : "");

    const body = document.createElement("div");
    body.className = "cq-body";
    body.innerHTML = `
      ${!isSetup ? `<div class="cq-meta"><span class="cq-tag ${isUsed ? "used" : ""}">${isUsed ? "Used" : `#${idx + 1}`}</span></div>` : ""}
      <div class="cq-text">${escapeHtml(q.text)}</div>
      ${q.answer ? `<div class="cq-ans">💡 ${escapeHtml(q.answer)}</div>` : ""}
    `;

    const actions = document.createElement("div");
    actions.className = "cq-actions";

    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.className = "cq-btn";
    upBtn.textContent = "↑";
    upBtn.title = "Move up";
    upBtn.disabled = idx === 0;
    upBtn.addEventListener("click", () => {
      questionBank.moveQuestion(q.id, -1);
      syncAllQuestionViews();
    });

    const downBtn = document.createElement("button");
    downBtn.type = "button";
    downBtn.className = "cq-btn";
    downBtn.textContent = "↓";
    downBtn.title = "Move down";
    downBtn.disabled = idx === list.length - 1;
    downBtn.addEventListener("click", () => {
      questionBank.moveQuestion(q.id, 1);
      syncAllQuestionViews();
    });

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "cq-btn";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", async () => {
      if (isSetup) {
        const nextText = await openDialog({
          title: "Edit Question",
          message: "Update your question text:",
          confirmLabel: "Save",
          promptPlaceholder: "Question text...",
          defaultValue: q.text,
        });
        if (typeof nextText === "string" && nextText.trim()) {
          questionBank.updateQuestion(q.id, { text: nextText, answer: q.answer });
          syncAllQuestionViews();
        }
      } else {
        $("drawerEditQId").value = q.id;
        $("drawerQuickQInput").value = q.text;
        $("drawerQuickAnsInput").value = q.answer || "";
        if (q.answer) $("drawerAnsWrap").classList.remove("hidden");
        $("drawerQuickAddBtn").textContent = "Save";
        $("drawerCancelEditBtn").classList.remove("hidden");
        switchDrawerQTab("single");
        $("drawerQuickQInput").focus();
      }
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "cq-btn del";
    delBtn.textContent = "✕";
    delBtn.title = "Delete question";
    delBtn.addEventListener("click", () => {
      questionBank.deleteQuestion(q.id);
      syncAllQuestionViews();
    });

    actions.append(upBtn, downBtn, editBtn, delBtn);
    li.append(body, actions);
    frag.append(li);
  });

  ulEl.innerHTML = "";
  ulEl.append(frag);
}

function renderSetupQuestionList() {
  renderCustomQuestionList($("setupQList"), { isSetup: true });
}

function syncAllQuestionViews() {
  saveSessionQuestions();
  renderSetupQuestionList();
  renderCustomQuestionList($("drawerQList"), { isSetup: false });

  const stats = questionBank.getStats();
  const effectiveActive = state.questionMode === "custom" && stats.total > 0;

  $("lobbyQCount").textContent = String(stats.total);
  $("stageQuestionBadge").textContent = effectiveActive ? `${stats.remaining}/${stats.total}` : "Off";
  $("drawerQProgress").textContent =
    state.questionMode === "none"
      ? "Name Picker Only"
      : `Remaining: ${stats.remaining} / ${stats.total}`;
  $("drawerListTitle").textContent = `Active Deck (${stats.total})`;

  $("lobbyFooterQLabel").textContent =
    state.questionMode === "none" || stats.total === 0
      ? "Name Picker Only (add questions anytime)"
      : `${stats.total} custom ${stats.total === 1 ? "question" : "questions"} ready`;

  document.querySelectorAll("[data-drawer-qmode]").forEach((b) => {
    b.classList.toggle("active", b.dataset.drawerQmode === state.questionMode);
  });
  $("drawerCustomArea").classList.toggle("hidden", state.questionMode !== "custom");
  $("drawerNameOnlyBox").classList.toggle("hidden", state.questionMode !== "none");
  $("drawerRevealStyle").value = state.revealStyle;
}

// =========================================================================
// STEP 3 & 4: HOST LOBBY & STAGE-FIRST GAME VIEW
// =========================================================================
async function enterHostSession({ classData, hostToken, students = [], mode, view = "lobby" }) {
  state.role = "host";
  state.classData = classData;
  state.className = classData.current_state?.className || state.className || "My Class";
  state.hostToken = hostToken;
  state.students = [...students];
  state.rosterFilter = "";
  state.transportMode = mode;
  state.activeGameId = classData.active_game || state.activeGameId || "dart-wheel";

  audioEngine.setRole("host");
  showDemoBannerIfNeeded(mode, syncEngine.fallbackReason);
  updateSyncBadges(mode);

  $("lobbyClassName").textContent = state.className;
  $("stageClassName").textContent = state.className;
  $("qrModalClassName").textContent = state.className;
  $("lobbySearchInput").value = "";
  $("drawerSearchInput").value = "";

  $("removeAfterPickToggle").checked = state.removeAfterPick;
  $("timerSelect").value = String(state.timerSeconds);
  refreshCodeAndQrUI();
  updateLockButtonsUI();
  syncAllQuestionViews();
  renderAllStudentWalls();

  // Strict Asymmetric Host Subscription (50–120+ student safe, 250ms batched flush!)
  state.roomSub?.unsubscribe();
  state.roomSub = syncEngine.subscribeRoom(classData.code, classData.id, {
    role: "host",
    onStudentDeltas: (batch) => applyHostStudentDeltas(batch),
    onBroadcast: (type, data) => {
      if (type === "card_picked" || type === "student_pick_card") {
        handleHostCardPick(Number(data.cardIndex), data.client_id);
      }
    },
    onConnectionStatus: (st) => updateSyncBadges(state.transportMode, st),
  });

  if (view === "game") {
    openStageView();
  } else {
    openLobbyView();
  }
}

function refreshCodeAndQrUI() {
  if (!state.classData?.code) return;
  const code = state.classData.code;
  const spaced = formatCodeSpaced(code);
  const joinUrl = buildJoinUrl(code);

  $("lobbyBigCode").textContent = spaced;
  $("stageCodeText").textContent = spaced;
  $("qrLargeCode").textContent = spaced;
  $("qrLargeUrl").textContent = joinUrl;

  renderQrCode($("lobbyQrRender"), joinUrl, 5);
  renderQrCode($("qrLargeBox"), joinUrl, 6);

  // Smart Public URL check (flags localhost or Vercel hash preview URLs)
  const check = isPreviewOrLocalUrl(joinUrl);
  const tip = $("previewUrlTip");
  if (check.flagged) {
    tip.classList.remove("hidden");
    $("previewUrlMsg").innerHTML =
      check.reason === "vercel-preview"
        ? `You are on a Vercel preview link that may ask students to log in. Paste your clean production URL below for QR &amp; links:`
        : `You are running on <code>localhost</code>. Paste your live production URL (e.g. Netlify/Vercel) below when projecting to phones:`;
    $("publicUrlInput").value = getPublicUrlOverride();
  } else {
    tip.classList.add("hidden");
  }
}

function openLobbyView() {
  state.hostView = "lobby";
  syncEngine.updateHostSessionView("lobby");
  closeAllDrawers();
  state.activeGameInstance?.destroy();
  state.activeGameInstance = null;
  $("lobbyReadyLabel").innerHTML = `Ready to play <strong>${GAME_LABELS[state.activeGameId]}</strong>`;
  renderAllStudentWalls();
  syncAllQuestionViews();
  showScreen("lobby");
}

function openStageView() {
  state.hostView = "game";
  syncEngine.updateHostSessionView("game");
  closeAllDrawers();
  showScreen("game");
  mountGame(state.activeGameId, false);
}

// Batched 250ms Host delta flush (zero join-storm DOM/canvas thrashing!)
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

  renderAllStudentWalls();
  syncRosterToActiveGame();
}

function getUnpickedStudents() {
  return state.students.filter((s) => !s.is_picked);
}

function renderStudentWallInto(wallEl) {
  if (!wallEl) return;
  const total = state.students.length;
  wallEl.classList.toggle("compact", total >= COMPACT_WALL_THRESHOLD);

  if (total === 0) {
    wallEl.innerHTML = `<p class="wall-empty">Waiting for students to scan the QR code...<br>Or add names manually below!</p>`;
    return;
  }

  const query = state.rosterFilter.trim().toLowerCase();
  const visible = query
    ? state.students.filter((s) => s.display_name.toLowerCase().includes(query))
    : state.students;

  if (visible.length === 0) {
    wallEl.innerHTML = `<p class="wall-empty">No students matching "${escapeHtml(state.rosterFilter)}".</p>`;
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

  wallEl.innerHTML = "";
  wallEl.append(frag);
}

function renderAllStudentWalls() {
  const total = state.students.length;
  const active = getUnpickedStudents().length;
  const picked = total - active;
  const counterStr = `Joined: ${total} | Active: ${active} | Picked: ${picked}`;

  $("lobbyJoinedTitle").textContent = `${total} ${total === 1 ? "Student" : "Students"} Joined`;
  $("lobbyCountersSub").textContent = counterStr;
  $("drawerCounters").textContent = counterStr;
  $("startGameCount").textContent = String(total);
  $("stageStudentBadge").textContent = String(total);
  $("drawerResetPoolBtn").disabled = picked === 0;

  renderStudentWallInto($("lobbyStudentWall"));
  renderStudentWallInto($("drawerStudentWall"));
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
    renderAllStudentWalls();
    syncRosterToActiveGame();
    showToast(`Removed ${student.display_name}`);
  } catch (err) {
    showToast(err.message || "Could not remove student.");
  }
}

function updateLockButtonsUI() {
  const locked = Boolean(state.classData?.is_locked);
  [$("lobbyLockBtn"), $("drawerLockBtn")].forEach((btn) => {
    if (!btn) return;
    btn.textContent = locked ? "🔒 Locked" : "🔓 Open";
    btn.setAttribute("aria-pressed", String(locked));
    btn.classList.toggle("btn-danger-soft", locked);
    btn.classList.toggle("btn-ghost", !locked);
  });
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
    updateLockButtonsUI();
    showToast(nextLocked ? "🔒 Room locked — no new joins" : "🔓 Room unlocked");
  } catch (err) {
    showToast(err.message || "Could not update room lock.");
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
    renderAllStudentWalls();
    syncRosterToActiveGame();
    state.roomSub?.broadcast("pool_reset", {
      activeGame: state.activeGameId,
      className: state.className,
      statusText: "🔄 Picked pool reset! Everyone is back in!",
    });
    showToast("🔄 Picked pool reset!");
  } catch (err) {
    showToast(err.message || "Could not reset pool.");
  }
}

async function addManualNames(textareaEl) {
  const names = (textareaEl.value || "")
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!names.length) {
    showToast("Type or paste at least one name.");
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
    textareaEl.value = "";
    const existingIds = new Set(state.students.map((s) => s.id));
    for (const s of added) {
      if (!existingIds.has(s.id)) state.students.push(s);
    }
    audioEngine.lobbyJoin();
    renderAllStudentWalls();
    syncRosterToActiveGame();
    showToast(`Added ${names.length} ${names.length === 1 ? "student" : "students"}!`);
  } catch (err) {
    showToast(err.message || "Could not add names.");
  }
}

// ---- QA Stress-Test Controls ----
function simulate60Students() {
  if (!state.classData) return;
  const existingBots = state.students.filter((s) => s.is_bot).length;
  const batchId = Date.now().toString(36);
  const bots = BOT_NAMES.map((baseName, i) => {
    const suffix = existingBots > 0 ? ` ${Math.floor(existingBots / 60) + 2}` : "";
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
  renderAllStudentWalls();
  syncRosterToActiveGame();
  showToast(`🧪 Added 60 simulated students (${state.students.length} total)`);
}

function clearTestBots() {
  const before = state.students.length;
  state.students = state.students.filter((s) => !s.is_bot);
  const removed = before - state.students.length;
  renderAllStudentWalls();
  syncRosterToActiveGame();
  showToast(removed > 0 ? `🧹 Cleared ${removed} test bots (real students kept)` : "No test bots active.");
}

async function confirmAndEndClass() {
  if (!state.classData || !state.hostToken) return;
  const confirmed = await openDialog({
    title: "End Live Class?",
    message: `This will disconnect all joined students from "${state.className}" (${formatCodeSpaced(state.classData.code)}).`,
    confirmLabel: "End Class",
    danger: true,
  });
  if (!confirmed) return;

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
  showToast("Class session ended.");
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
  closeAllDrawers();
  ["revealModal", "samplePacksModal", "savedSetsModal", "qrModal", "settingsModal"].forEach((id) => {
    $(id).classList.add("hidden");
  });
}

// ---- Slide-Out Drawers ----
function openDrawer(drawerId) {
  closeAllDrawers();
  $("drawerBackdrop").classList.remove("hidden");
  $(drawerId).classList.remove("hidden");
  if (drawerId === "questionsDrawer") {
    syncAllQuestionViews();
  } else if (drawerId === "studentsDrawer") {
    renderAllStudentWalls();
  }
}

function closeAllDrawers() {
  $("drawerBackdrop").classList.add("hidden");
  $("studentsDrawer").classList.add("hidden");
  $("questionsDrawer").classList.add("hidden");
}

function isAnyOverlayOpen() {
  return (
    !$("revealModal").classList.contains("hidden") ||
    !$("samplePacksModal").classList.contains("hidden") ||
    !$("savedSetsModal").classList.contains("hidden") ||
    !$("qrModal").classList.contains("hidden") ||
    !$("settingsModal").classList.contains("hidden") ||
    !$("confirmModal").classList.contains("hidden") ||
    !$("studentsDrawer").classList.contains("hidden") ||
    !$("questionsDrawer").classList.contains("hidden")
  );
}

// ---- Mount Active Game in Stage-First Arena ----
function mountGame(gameId, persist = true) {
  state.activeGameId = gameId;

  document.querySelectorAll(".stage-tab").forEach((tab) => {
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
      state.roomSub?.broadcast(eventType, {
        statusText: text,
        activeGame: state.activeGameId,
        className: state.className,
      });
    },
    isModalOpen: () => isAnyOverlayOpen(),
  });

  syncRosterToActiveGame();

  if (persist && state.classData && state.hostToken) {
    const newState = {
      className: state.className,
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
      className: state.className,
      statusText: newState.statusText,
    });
  }
}

function syncRosterToActiveGame() {
  state.activeGameInstance?.updateRoster(getUnpickedStudents(), state.students.length);
}

// =========================================================================
// WINNER & QUESTION REVEAL (Graceful 0-Question Handling + Zero Repetition!)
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
  $("revealNameOnlyHint").classList.add("hidden");

  const winnerPayload = {
    id: student.id,
    client_id: student.client_id,
    display_name: student.display_name,
    avatar: student.avatar || "🦊",
  };

  const stats = questionBank.getStats();
  // Graceful 0-Question Handling: if Name Picker Only OR 0 questions added, run cleanly as Name Picker Only!
  if (state.questionMode === "none" || stats.total === 0) {
    $("revealNameOnlyHint").classList.remove("hidden");
    await publishCoarseRoundEvent("winner_picked", {
      className: state.className,
      phase: "name_only",
      winner: winnerPayload,
      activeGame: state.activeGameId,
      statusText: `🎉 ${student.display_name} was picked!`,
    });
  } else if (stats.remaining === 0) {
    // All custom questions asked -> clean prompt to Add More or Shuffle & Restart!
    $("revealDeckEmptyStage").classList.remove("hidden");
    await publishCoarseRoundEvent("winner_picked", {
      className: state.className,
      phase: "name_only",
      winner: winnerPayload,
      activeGame: state.activeGameId,
      statusText: `🎉 ${student.display_name} was picked!`,
    });
  } else if (state.revealStyle === "cards" && stats.remaining >= 2) {
    // 3 Mystery Cards (or 2 if only 2 left)
    const fresh = questionBank.drawFresh(3);
    state.pendingCards = fresh;
    $("revealCardsStage").classList.remove("hidden");
    $("revealCardsPrompt").textContent =
      `Tap a card here—or let ${student.display_name} pick on their phone!`;

    document.querySelectorAll(".host-num-card").forEach((b, i) => {
      b.classList.toggle("hidden", i >= fresh.length);
      b.disabled = false;
      b.classList.remove("chosen", "dim");
    });

    await publishCoarseRoundEvent("winner_picked", {
      className: state.className,
      phase: "choosing_card",
      winner: winnerPayload,
      cardCount: fresh.length,
      activeGame: state.activeGameId,
      statusText: `🎉 ${student.display_name} was picked! Choosing a mystery card...`,
    });
  } else {
    // Instant Question (or last remaining 1 question!)
    const fresh = questionBank.drawFresh(1);
    const q = fresh[0];
    questionBank.markUsed(q.id);
    syncAllQuestionViews();
    showRevealedQuestionOnHost(q, null);
    const timerStartedAt = state.timerSeconds > 0 ? Date.now() : null;
    await publishCoarseRoundEvent("question_revealed", {
      className: state.className,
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

  $("revealModal").classList.remove("hidden");
  launchConfetti($("hostConfetti"), 76);
}

async function handleHostCardPick(cardIndex, fromClientId = null) {
  if (state.chosenCardIndex !== null || !state.pendingCards.length) return;
  if (fromClientId && state.currentWinner && fromClientId !== state.currentWinner.client_id) return;

  const idx = Math.max(0, Math.min(state.pendingCards.length - 1, cardIndex));
  const chosen = state.pendingCards[idx];
  if (!chosen) return;

  state.chosenCardIndex = idx;
  questionBank.markUsed(chosen.id);
  syncAllQuestionViews();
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
      className: state.className,
      phase: "question_revealed",
      winner: winnerPayload,
      chosenCardIndex: idx,
      question: { id: chosen.id, category: chosen.category, text: chosen.text },
      timerSeconds: state.timerSeconds,
      timerStartedAt,
      activeGame: state.activeGameId,
      statusText: `🎉 ${winnerPayload.display_name} picked Card #${idx + 1}!`,
    });
  }, 560);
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
  $("revealCategoryBadge").textContent = question.category || "Custom";
  $("revealDeckLeftBadge").textContent = `Remaining: ${stats.remaining} / ${stats.total}`;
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
    if (left > 0 && left <= 5) audioEngine.timerTick(true);
    else if (left <= 0) {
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

  renderAllStudentWalls();
  state.activeGameInstance?.reset();
  syncRosterToActiveGame();

  await publishCoarseRoundEvent("round_reset", {
    className: state.className,
    phase: "ready",
    winner: null,
    question: null,
    pickedClientId,
    activeGame: state.activeGameId,
    statusText: "Watch the main screen — next round coming up!",
  });
}

// =========================================================================
// SAMPLE PACKS & SAVED SETS MODALS (Strictly Opt-In!)
// =========================================================================
function openSamplePacksModal() {
  const grid = $("samplePacksGrid");
  grid.innerHTML = "";
  SAMPLE_PACKS.forEach((pack) => {
    const card = document.createElement("div");
    card.className = "pack-card";
    const preview = pack.questions
      .slice(0, 2)
      .map((q) => `<li>${escapeHtml(q.text)}</li>`)
      .join("");
    card.innerHTML = `
      <div class="pack-card-head">
        <span class="pk-icon">${pack.icon}</span>
        <div>
          <strong>${escapeHtml(pack.name)}</strong>
          <div class="muted-sm">${pack.questions.length} questions</div>
        </div>
      </div>
      <p class="muted-sm">${escapeHtml(pack.description)}</p>
      <ul class="pack-preview-list">${preview}</ul>
      <button type="button" class="btn btn-sky btn-sm full-w" data-import-pack="${pack.id}">+ Import ${pack.questions.length} Questions</button>
    `;
    card.querySelector("[data-import-pack]").addEventListener("click", () => {
      const added = questionBank.importSamplePack(pack.id);
      state.questionMode = "custom";
      syncSetupQuestionModeUI();
      syncAllQuestionViews();
      $("samplePacksModal").classList.add("hidden");
      showToast(added > 0 ? `Imported ${added} questions from ${pack.name}!` : "All questions from this pack are already added.");
    });
    grid.append(card);
  });
  $("samplePacksModal").classList.remove("hidden");
}

function openSavedSetsModal() {
  const ul = $("savedSetsList");
  const sets = questionBank.getSavedSets();
  if (sets.length === 0) {
    ul.innerHTML = `<li class="saved-set-item"><div><strong>No saved sets yet</strong><small>Add your own questions and click "Save as Reusable Set" to reuse them anytime!</small></div></li>`;
  } else {
    ul.innerHTML = "";
    sets.forEach((set) => {
      const li = document.createElement("li");
      li.className = "saved-set-item";
      li.innerHTML = `
        <div>
          <strong>${escapeHtml(set.name)}</strong>
          <small>${set.questions.length} ${set.questions.length === 1 ? "question" : "questions"}</small>
        </div>
        <div class="saved-set-actions">
          <button type="button" class="btn btn-mint btn-xs" data-load-set>Load</button>
          <button type="button" class="btn btn-danger-soft btn-xs" data-del-set aria-label="Delete set">✕</button>
        </div>
      `;
      li.querySelector("[data-load-set]").addEventListener("click", () => {
        const added = questionBank.loadSavedSet(set.id, { replace: false });
        state.questionMode = "custom";
        syncSetupQuestionModeUI();
        syncAllQuestionViews();
        $("savedSetsModal").classList.add("hidden");
        showToast(`Loaded "${set.name}" (+${added} questions)!`);
      });
      li.querySelector("[data-del-set]").addEventListener("click", () => {
        questionBank.deleteSavedSet(set.id);
        openSavedSetsModal();
        showToast(`Deleted saved set "${set.name}"`);
      });
      ul.append(li);
    });
  }
  $("savedSetsModal").classList.remove("hidden");
}

function switchDrawerQTab(tab) {
  document.querySelectorAll("[data-drawer-qtab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.drawerQtab === tab);
  });
  $("drawerQSingle").classList.toggle("hidden", tab !== "single");
  $("drawerQBulk").classList.toggle("hidden", tab !== "bulk");
  $("drawerQIo").classList.toggle("hidden", tab !== "io");
}

function resetDrawerEditForm() {
  $("drawerEditQId").value = "";
  $("drawerQuickQInput").value = "";
  $("drawerQuickAnsInput").value = "";
  $("drawerQuickAddBtn").textContent = "Add";
  $("drawerCancelEditBtn").classList.add("hidden");
}

// =========================================================================
// STUDENT MOBILE FLOW (Smart 1-Tap QR Landing + Broadcast-Only Waiting View)
// =========================================================================
function initAvatarStrip() {
  const strip = $("avatarStrip");
  strip.innerHTML = "";
  AVATARS.forEach((emoji) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "avatar-opt" + (emoji === state.selectedAvatar ? " selected" : "");
    btn.textContent = emoji;
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", String(emoji === state.selectedAvatar));
    btn.addEventListener("click", () => {
      state.selectedAvatar = emoji;
      strip.querySelectorAll(".avatar-opt").forEach((b) => {
        const sel = b.textContent === emoji;
        b.classList.toggle("selected", sel);
        b.setAttribute("aria-checked", String(sel));
      });
    });
    strip.append(btn);
  });
}

async function openStudentJoinScreen(prefillCode = "") {
  $("joinError").textContent = "";
  const clean = cleanClassCode(prefillCode);

  if (clean.length === 6) {
    // Smart QR Landing: hide code input, show clean class pill, focus single Name input!
    state.qrJoinActive = true;
    $("joinCodeInput").value = clean;
    $("manualCodeGroup").classList.add("hidden");
    $("qrJoinBanner").classList.remove("hidden");
    $("joinHeading").textContent = "What's your name?";
    $("qrJoinClassLabel").innerHTML = `Live Class (<span id="qrJoinCodeDisplay">${formatCodeSpaced(clean)}</span>)`;
    showScreen("join");
    $("joinNameInput").focus();

    const peek = await syncEngine.peekClassByCode(clean);
    if (peek?.className) {
      $("qrJoinClassLabel").innerHTML = `${escapeHtml(peek.className)} (<span>${formatCodeSpaced(clean)}</span>)`;
    }
  } else {
    state.qrJoinActive = false;
    $("joinCodeInput").value = "";
    $("qrJoinBanner").classList.add("hidden");
    $("manualCodeGroup").classList.remove("hidden");
    $("joinHeading").textContent = "Join Your Class";
    showScreen("join");
    $("joinCodeInput").focus();
  }
}

async function enterStudentMode({ classData, student, mode }) {
  state.role = "student";
  state.classData = classData;
  state.className = classData.current_state?.className || "Live Class";
  state.me = student;
  state.transportMode = mode;
  state.lastTurnWinnerKey = null;

  // BGM strictly muted on Student devices!
  audioEngine.setRole("student");
  showDemoBannerIfNeeded(mode, syncEngine.fallbackReason);
  updateSyncBadges(mode);

  $("stuAvatar").textContent = student.avatar || "🦊";
  $("stuBigAvatar").textContent = student.avatar || "🦊";
  $("stuName").textContent = student.display_name;
  $("stuClassMeta").innerHTML = `${escapeHtml(state.className)} • <span id="stuCode">${formatCodeSpaced(classData.code)}</span>`;
  $("stuPickedNotice").classList.toggle("hidden", !student.is_picked);
  $("studentNoticeOverlay").classList.add("hidden");
  $("studentTurnOverlay").classList.add("hidden");

  applyStudentClassState(classData.current_state || {}, classData.active_game);

  // Strict Asymmetric Subscription: Student listens ONLY to room Broadcast channel!
  state.roomSub?.unsubscribe();
  state.roomSub = syncEngine.subscribeRoom(classData.code, classData.id, {
    role: "student",
    onBroadcast: (type, data) => {
      if (data?.className) {
        state.className = data.className;
        $("stuClassMeta").innerHTML = `${escapeHtml(state.className)} • <span id="stuCode">${formatCodeSpaced(classData.code)}</span>`;
      }
      if (type === "player_kicked" && data.client_id === state.me?.client_id) {
        showStudentNotice("🚫", "Removed from Class", "You were removed from this room by the teacher.");
      } else if (type === "class_ended") {
        showStudentNotice("👋", "Class Ended", "Your teacher has ended this class. Great job today!");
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
    $("stuStatusText").textContent = cs?.statusText || "Waiting for teacher...";
    return;
  }

  if (!isMe) {
    clearInterval(state.studentTimerId);
    $("studentTurnOverlay").classList.add("hidden");
    $("stuHeadline").textContent = `${winner.avatar || "🎉"} ${winner.display_name} was picked!`;
    $("stuStatusText").textContent = cs?.statusText || "Watch the main screen!";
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

  // Custom Confirm / Prompt Dialog
  $("confirmCancelBtn").addEventListener("click", () => closeDialog(false));
  $("confirmOkBtn").addEventListener("click", () => {
    const isPrompt = !$("confirmInputWrap").classList.contains("hidden");
    closeDialog(isPrompt ? $("confirmInput").value : true);
  });
  $("confirmInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      closeDialog($("confirmInput").value);
    }
  });

  // Landing
  $("goSetupBtn").addEventListener("click", () => {
    audioEngine.unlock();
    openQuickSetup();
  });
  $("goJoinBtn").addEventListener("click", () => openStudentJoinScreen(""));

  // Quick Setup Screen
  $("setupBackBtn").addEventListener("click", () => showScreen("landing"));

  document.querySelectorAll("[data-setup-game]").forEach((card) => {
    card.addEventListener("click", () => {
      state.activeGameId = card.dataset.setupGame;
      syncSetupGameCards();
    });
  });

  document.querySelectorAll("[data-qmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.questionMode = btn.dataset.qmode;
      syncSetupQuestionModeUI();
    });
  });

  document.querySelectorAll("[data-setup-qtab]").forEach((btn) => {
    btn.addEventListener("click", () => switchSetupQTab(btn.dataset.setupQtab));
  });

  $("setupToggleAnsBtn").addEventListener("click", () => {
    const hidden = $("setupAnsWrap").classList.toggle("hidden");
    $("setupToggleAnsBtn").textContent = hidden ? "+ Add optional answer / teacher hint" : "− Hide answer / hint";
    if (!hidden) $("setupQuickAnsInput").focus();
  });

  const addFromSetupSingle = () => {
    const text = $("setupQuickQInput").value.trim();
    const answer = $("setupQuickAnsInput").value.trim();
    if (!text) return;
    questionBank.addQuestion({ text, answer, category: "Custom" });
    $("setupQuickQInput").value = "";
    $("setupQuickAnsInput").value = "";
    renderSetupQuestionList();
    $("setupQuickQInput").focus();
  };
  $("setupQuickAddBtn").addEventListener("click", addFromSetupSingle);
  $("setupQuickQInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addFromSetupSingle();
    }
  });
  $("setupQuickAnsInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addFromSetupSingle();
    }
  });

  $("setupBulkInput").addEventListener("input", (e) => {
    const count = parseBulkLines(e.target.value).length;
    $("setupBulkCounter").textContent = `${count} ${count === 1 ? "question" : "questions"} ready to add`;
  });

  $("setupBulkAddBtn").addEventListener("click", () => {
    const added = questionBank.bulkImport($("setupBulkInput").value, "Custom");
    if (!added.length) {
      showToast("Paste at least one question (1 per line).");
      return;
    }
    $("setupBulkInput").value = "";
    $("setupBulkCounter").textContent = "0 questions ready to add";
    renderSetupQuestionList();
    showToast(`Added ${added.length} custom ${added.length === 1 ? "question" : "questions"}!`);
  });

  $("setupLoadSetBtn").addEventListener("click", openSavedSetsModal);
  $("setupBrowsePacksBtn").addEventListener("click", openSamplePacksModal);
  $("setupSaveSetBtn").addEventListener("click", async () => {
    const name = await openDialog({
      title: "Save Reusable Question Set",
      message: "Give this question set a name so you can load it in 1 click next class.",
      confirmLabel: "Save Set",
      promptPlaceholder: "e.g. Recitation Week 4",
      defaultValue: $("setupClassName").value.trim() || "My Question Set",
    });
    if (typeof name === "string" && name.trim()) {
      questionBank.saveCurrentAsSet(name.trim());
      showToast(`💾 Saved set "${name.trim()}"!`);
    }
  });

  $("launchLobbyBtn").addEventListener("click", async () => {
    audioEngine.unlock();
    const btn = $("launchLobbyBtn");
    btn.disabled = true;
    btn.textContent = "Launching Lobby...";
    try {
      state.className = $("setupClassName").value.trim() || "My Class";
      const created = await syncEngine.createClass({
        activeGame: state.activeGameId,
        initialState: {
          className: state.className,
          phase: "ready",
          statusText: "Waiting for teacher...",
        },
      });
      // Persist the custom questions prepared in setup for this room session
      state.classData = created.classData;
      saveSessionQuestions();
      await enterHostSession({
        classData: created.classData,
        hostToken: created.hostToken,
        students: [],
        mode: created.mode,
        view: "lobby",
      });
    } catch (err) {
      showToast(err.message || "Could not launch class lobby.");
    } finally {
      btn.disabled = false;
      btn.textContent = "Launch Class Lobby →";
    }
  });

  // Projector Lobby Controls
  const copyCode = () => {
    if (state.classData?.code) copyText(state.classData.code, `Copied code: ${formatCodeSpaced(state.classData.code)}`);
  };
  const copyLink = () => {
    if (state.classData?.code) copyText(buildJoinUrl(state.classData.code), "Copied student join link!");
  };

  $("lobbyCopyCodeBtn").addEventListener("click", copyCode);
  $("lobbyCopyLinkBtn").addEventListener("click", copyLink);
  $("qrModalCopyLinkBtn").addEventListener("click", copyLink);

  const openQr = () => $("qrModal").classList.remove("hidden");
  $("lobbyQrBtn").addEventListener("click", openQr);
  $("stageCodeQrBtn").addEventListener("click", openQr);
  $("qrModalCloseBtn").addEventListener("click", () => $("qrModal").classList.add("hidden"));

  $("applyPublicUrlBtn").addEventListener("click", () => {
    const raw = $("publicUrlInput").value.trim();
    if (!raw) {
      setPublicUrlOverride("");
      refreshCodeAndQrUI();
      showToast("Reset to current page URL.");
      return;
    }
    try {
      const parsed = new URL(raw.startsWith("http") ? raw : "https://" + raw);
      setPublicUrlOverride(parsed.origin + parsed.pathname);
      refreshCodeAndQrUI();
      showToast("Updated QR & Join Link to your public URL!");
    } catch {
      showToast("Please enter a valid URL (e.g. https://your-site.netlify.app).");
    }
  });

  $("lobbyLockBtn").addEventListener("click", toggleRoomLock);
  $("drawerLockBtn").addEventListener("click", toggleRoomLock);
  $("drawerResetPoolBtn").addEventListener("click", handleResetPickedPool);

  const onSearch = (e) => {
    state.rosterFilter = e.target.value;
    $("lobbySearchInput").value = state.rosterFilter;
    $("drawerSearchInput").value = state.rosterFilter;
    renderAllStudentWalls();
  };
  $("lobbySearchInput").addEventListener("input", onSearch);
  $("drawerSearchInput").addEventListener("input", onSearch);

  $("lobbyManualAddBtn").addEventListener("click", () => addManualNames($("lobbyManualInput")));
  $("drawerManualAddBtn").addEventListener("click", () => addManualNames($("drawerManualInput")));

  $("lobbyQuestionsBtn").addEventListener("click", () => openDrawer("questionsDrawer"));
  $("lobbySettingsBtn").addEventListener("click", () => $("settingsModal").classList.remove("hidden"));
  $("lobbyEndBtn").addEventListener("click", confirmAndEndClass);
  $("startGameStageBtn").addEventListener("click", () => {
    audioEngine.unlock();
    openStageView();
  });

  // Stage-First Top Bar & Drawers
  $("backToLobbyBtn").addEventListener("click", openLobbyView);
  $("openStudentsDrawerBtn").addEventListener("click", () => openDrawer("studentsDrawer"));
  $("openQuestionsDrawerBtn").addEventListener("click", () => openDrawer("questionsDrawer"));
  $("stageSettingsBtn").addEventListener("click", () => $("settingsModal").classList.remove("hidden"));
  $("drawerBackdrop").addEventListener("click", closeAllDrawers);
  document.querySelectorAll("[data-close-drawer]").forEach((b) => b.addEventListener("click", closeAllDrawers));

  document.querySelectorAll(".stage-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const nextGame = tab.dataset.game;
      if (nextGame === state.activeGameId) return;
      audioEngine.unlock();
      mountGame(nextGame, true);
    });
  });

  // Questions Slide-Out Drawer Controls
  document.querySelectorAll("[data-drawer-qmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.questionMode = btn.dataset.drawerQmode;
      syncAllQuestionViews();
    });
  });

  $("drawerRevealStyle").addEventListener("change", (e) => {
    state.revealStyle = e.target.value;
    saveHostPrefs();
    saveSessionQuestions();
  });

  $("drawerShuffleBtn").addEventListener("click", () => {
    questionBank.resetUsedPool();
    syncAllQuestionViews();
    showToast("🔀 Deck shuffled! All questions are fresh again.");
  });

  document.querySelectorAll("[data-drawer-qtab]").forEach((b) => {
    b.addEventListener("click", () => switchDrawerQTab(b.dataset.drawerQtab));
  });

  $("drawerToggleAnsBtn").addEventListener("click", () => {
    const hidden = $("drawerAnsWrap").classList.toggle("hidden");
    $("drawerToggleAnsBtn").textContent = hidden ? "+ Add optional answer / hint" : "− Hide answer / hint";
    if (!hidden) $("drawerQuickAnsInput").focus();
  });

  $("drawerCancelEditBtn").addEventListener("click", resetDrawerEditForm);

  const addOrSaveDrawerQuestion = () => {
    const editId = $("drawerEditQId").value;
    const text = $("drawerQuickQInput").value.trim();
    const answer = $("drawerQuickAnsInput").value.trim();
    if (!text) return;
    if (editId) {
      questionBank.updateQuestion(editId, { text, answer });
      showToast("Question updated!");
    } else {
      questionBank.addQuestion({ text, answer, category: "Custom" });
    }
    resetDrawerEditForm();
    syncAllQuestionViews();
    $("drawerQuickQInput").focus();
  };
  $("drawerQuickAddBtn").addEventListener("click", addOrSaveDrawerQuestion);
  $("drawerQuickQInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addOrSaveDrawerQuestion();
    }
  });
  $("drawerQuickAnsInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addOrSaveDrawerQuestion();
    }
  });

  $("drawerBulkInput").addEventListener("input", (e) => {
    const count = parseBulkLines(e.target.value).length;
    $("drawerBulkCounter").textContent = `${count} ${count === 1 ? "question" : "questions"} ready to add`;
  });

  $("drawerBulkAddBtn").addEventListener("click", () => {
    const added = questionBank.bulkImport($("drawerBulkInput").value, "Custom");
    if (!added.length) {
      showToast("Paste at least one question (1 per line).");
      return;
    }
    $("drawerBulkInput").value = "";
    $("drawerBulkCounter").textContent = "0 questions ready to add";
    syncAllQuestionViews();
    showToast(`Added ${added.length} ${added.length === 1 ? "question" : "questions"}!`);
  });

  $("drawerSaveSetBtn").addEventListener("click", () => {
    const name = $("drawerSaveSetName").value.trim() || state.className;
    if (questionBank.getStats().total === 0) {
      showToast("Add at least one question before saving a set.");
      return;
    }
    questionBank.saveCurrentAsSet(name);
    $("drawerSaveSetName").value = "";
    showToast(`💾 Saved set "${name}"!`);
  });

  $("drawerOpenSetsBtn").addEventListener("click", openSavedSetsModal);
  $("drawerBrowsePacksBtn").addEventListener("click", openSamplePacksModal);
  $("drawerBrowsePacksInline").addEventListener("click", openSamplePacksModal);

  $("drawerExportJsonBtn").addEventListener("click", () => {
    const json = questionBank.exportJSON(state.className);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "pop-picker-questions.json";
    a.click();
    URL.revokeObjectURL(url);
    showToast("Exported questions JSON!");
  });

  $("drawerImportJsonInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const count = questionBank.importJSON(await file.text());
      state.questionMode = "custom";
      syncAllQuestionViews();
      showToast(`Imported ${count} ${count === 1 ? "question" : "questions"}!`);
    } catch (err) {
      showToast(err.message || "Invalid JSON file.");
    } finally {
      e.target.value = "";
    }
  });

  // Sample Packs & Saved Sets Close
  $("packsCloseBtn").addEventListener("click", () => $("samplePacksModal").classList.add("hidden"));
  $("setsCloseBtn").addEventListener("click", () => $("savedSetsModal").classList.add("hidden"));

  // Winner & Question Reveal Modal
  document.querySelectorAll(".host-num-card").forEach((btn) => {
    btn.addEventListener("click", () => handleHostCardPick(Number(btn.dataset.hostCard)));
  });

  $("toggleAnswerBtn").addEventListener("click", () => {
    const hidden = $("hostAnswerBox").classList.toggle("hidden");
    $("toggleAnswerBtn").textContent = hidden ? "👁 Reveal Answer" : "🙈 Hide Answer";
  });

  $("revealShuffleBtn").addEventListener("click", () => {
    questionBank.resetUsedPool();
    syncAllQuestionViews();
    $("revealDeckEmptyStage").classList.add("hidden");
    showToast("🔀 Deck shuffled & restarted!");
    if (state.currentWinner) handleWinnerSelected(state.currentWinner);
  });

  const openQuestionsFromReveal = () => {
    $("revealModal").classList.add("hidden");
    state.questionMode = "custom";
    openDrawer("questionsDrawer");
  };
  $("revealAddMoreQBtn").addEventListener("click", openQuestionsFromReveal);
  $("revealQuickAddQLink").addEventListener("click", openQuestionsFromReveal);
  $("nextRoundBtn").addEventListener("click", handleNextRound);

  // Settings & QA Modal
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
  $("musicVol").addEventListener("input", (e) => audioEngine.setMusicVolume(Number(e.target.value) / 100));
  $("sfxVol").addEventListener("input", (e) => audioEngine.setSfxVolume(Number(e.target.value) / 100));
  $("sfxVol").addEventListener("change", () => audioEngine.lobbyJoin());

  $("removeAfterPickToggle").addEventListener("change", (e) => {
    state.removeAfterPick = e.target.checked;
    saveHostPrefs();
  });
  $("timerSelect").addEventListener("change", (e) => {
    state.timerSeconds = Number(e.target.value) || 0;
    saveHostPrefs();
  });

  $("sim60BotsBtn").addEventListener("click", () => {
    audioEngine.unlock();
    simulate60Students();
    $("settingsModal").classList.add("hidden");
  });
  $("clearBotsBtn").addEventListener("click", () => {
    clearTestBots();
    $("settingsModal").classList.add("hidden");
  });
  $("settingsEndClassBtn").addEventListener("click", () => {
    $("settingsModal").classList.add("hidden");
    confirmAndEndClass();
  });
  $("settingsCloseBtn").addEventListener("click", () => $("settingsModal").classList.add("hidden"));
  $("settingsDoneBtn").addEventListener("click", () => $("settingsModal").classList.add("hidden"));

  // Student Join Form
  $("joinBackBtn").addEventListener("click", () => showScreen("landing"));
  $("changeCodeLink").addEventListener("click", () => {
    state.qrJoinActive = false;
    $("qrJoinBanner").classList.add("hidden");
    $("manualCodeGroup").classList.remove("hidden");
    $("joinHeading").textContent = "Join Your Class";
    $("joinCodeInput").focus();
  });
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
      submitBtn.textContent = "Join Class →";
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

  // Close secondary modals on backdrop click
  ["samplePacksModal", "savedSetsModal", "qrModal", "settingsModal"].forEach((id) => {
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
  initAvatarStrip();
  bindEvents();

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
    await openStudentJoinScreen(urlCode);
    return;
  }

  const restoredHost = await syncEngine.restoreHostSession();
  if (restoredHost) {
    loadSessionQuestions(restoredHost.classData.code);
    await enterHostSession(restoredHost);
    showToast(`Restored "${state.className}" (${formatCodeSpaced(restoredHost.classData.code)})`);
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
