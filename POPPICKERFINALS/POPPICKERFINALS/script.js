// Pop Picker — Hardened High-Scale Classroom Game Hub Orchestrator
// * Zero unsanitized innerHTML on user/dynamic content (strict XSS protection)
// * NTP-calibrated deadline countdown timers (Host <-> Student sub-second sync)
// * Authoritative anti-spoofing verification on sensitive Student broadcasts
// * Strict http/https URL & QR validation + 50–150 student batched performance

import { audioEngine } from "./audio.js";
import { QuestionBank, SAMPLE_PACKS, parseBulkLines } from "./questions.js";
import {
  syncEngine,
  AVATARS,
  randomAvatar,
  cleanClassCode,
  isValidClassCode,
  formatCodeSpaced,
  generateToken,
  sanitizeText,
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

  activeGameId: "dart-wheel",
  activeGameInstance: null,
  questionMode: "custom", // 'custom' | 'none'
  revealStyle: "cards",   // 'cards' | 'instant'
  removeAfterPick: true,
  timerSeconds: 30,

  // Current round & precision timer deadlines
  roundVersion: 0,
  currentRoundId: null,
  currentWinner: null,
  pendingCards: [],
  chosenCardIndex: null,
  activeQuestion: null,
  hostTimerId: null,
  studentTimerId: null,
  studentRaceCountdownId: null,
  activeStudentDeadline: null, // { endsAt, durationMs }
  lastTurnWinnerKey: null,

  selectedAvatar: randomAvatar(),
  qrJoinActive: false,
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
  el.textContent = String(msg || "");
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
}

function setNodeTextWithBold(el, prefix, boldText) {
  el.textContent = "";
  el.append(document.createTextNode(prefix));
  const strong = document.createElement("strong");
  strong.textContent = boldText;
  el.append(strong);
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
    const span = $("demoBannerText");
    span.textContent = "";
    const strong = document.createElement("strong");
    strong.textContent = "Local Demo Mode";
    const code = document.createElement("code");
    code.textContent = reason === "schema_missing" ? "supabase_schema.sql" : "config.js";
    span.append(
      strong,
      document.createTextNode(
        reason === "schema_missing"
          ? " — Open a 2nd tab to test Student Join, or run "
          : " — Open a 2nd tab to test Student Join, or configure "
      ),
      code,
      document.createTextNode(" for multi-device phones.")
    );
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

function launchConfetti(containerEl, count = 64) {
  if (!containerEl) return;
  containerEl.textContent = "";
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

// Render QR code safely via Canvas (zero innerHTML injection!)
function renderQrCode(targetEl, url, scale = 5) {
  if (!targetEl) return;
  targetEl.textContent = "";
  if (typeof window.qrcode === "function") {
    try {
      const qr = window.qrcode(0, "M");
      qr.addData(url);
      qr.make();
      const count = qr.getModuleCount();
      const margin = 2;
      const dim = (count + margin * 2) * scale;
      const canvas = document.createElement("canvas");
      canvas.width = dim;
      canvas.height = dim;
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.style.imageRendering = "pixelated";
      canvas.setAttribute("aria-label", "Class Join QR Code");
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, dim, dim);
      ctx.fillStyle = "#0f172a";
      for (let r = 0; r < count; r++) {
        for (let c = 0; c < count; c++) {
          if (qr.isDark(r, c)) {
            ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
          }
        }
      }
      targetEl.append(canvas);
      return;
    } catch {}
  }
  const fallback = document.createElement("span");
  fallback.style.fontSize = "0.8rem";
  fallback.style.fontWeight = "700";
  fallback.textContent = `QR: ${state.classData?.code || ""}`;
  targetEl.append(fallback);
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

// Pure DOM rendering — zero innerHTML on questions or answers!
function renderCustomQuestionList(ulEl, { isSetup = false } = {}) {
  const list = questionBank.getAll();
  const stats = questionBank.getStats();

  if (isSetup) {
    $("setupQCountBadge").textContent = `${stats.total} ${stats.total === 1 ? "question" : "questions"}`;
    $("setupSaveSetBtn").classList.toggle("hidden", stats.total === 0);
    ulEl.classList.toggle("hidden", stats.total === 0);
  }

  ulEl.textContent = "";
  if (list.length === 0) {
    if (!isSetup) {
      const li = document.createElement("li");
      li.className = "cq-item";
      const body = document.createElement("div");
      body.className = "cq-body";
      const span = document.createElement("span");
      span.className = "muted-sm";
      span.textContent = "No custom questions yet. Type one above, bulk paste, or browse optional Sample Packs!";
      body.append(span);
      li.append(body);
      ulEl.append(li);
    }
    return;
  }

  const frag = document.createDocumentFragment();
  list.forEach((q, idx) => {
    const isUsed = questionBank.usedIds.has(q.id);
    const li = document.createElement("li");
    li.className = "cq-item" + (isUsed ? " used" : "");

    const body = document.createElement("div");
    body.className = "cq-body";

    if (!isSetup) {
      const meta = document.createElement("div");
      meta.className = "cq-meta";
      const tag = document.createElement("span");
      tag.className = "cq-tag" + (isUsed ? " used" : "");
      tag.textContent = isUsed ? "Used" : `#${idx + 1}`;
      meta.append(tag);
      body.append(meta);
    }

    const qText = document.createElement("div");
    qText.className = "cq-text";
    qText.textContent = q.text;
    body.append(qText);

    if (q.answer) {
      const ans = document.createElement("div");
      ans.className = "cq-ans";
      ans.textContent = `💡 ${q.answer}`;
      body.append(ans);
    }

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
  state.className = sanitizeText(classData.current_state?.className || state.className || "My Class", 60) || "My Class";
  state.hostToken = hostToken;
  state.students = [...students];
  state.rosterFilter = "";
  state.transportMode = mode;
  state.activeGameId = classData.active_game || state.activeGameId || "dart-wheel";
  state.roundVersion = Number(classData.current_state?.roundVersion || 0);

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

  if (view === "game") openStageView();
  else openLobbyView();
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

  const check = isPreviewOrLocalUrl(joinUrl);
  const tip = $("previewUrlTip");
  if (check.flagged) {
    tip.classList.remove("hidden");
    $("previewUrlSummary").textContent =
      check.reason === "vercel-preview"
        ? "⚠️ Vercel preview link — Set clean production URL for phones"
        : "⚠️ Localhost link — Set public URL before projecting to phones";
    $("publicUrlInput").value = getPublicUrlOverride();
  } else {
    tip.classList.add("hidden");
    tip.removeAttribute("open");
  }
}

function openLobbyView() {
  state.hostView = "lobby";
  syncEngine.updateHostSessionView("lobby");
  closeAllDrawers();
  clearInterval(state.hostTimerId);
  state.activeGameInstance?.destroy();
  state.activeGameInstance = null;
  setNodeTextWithBold($("lobbyReadyLabel"), "Ready to play ", GAME_LABELS[state.activeGameId]);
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

// Batched 250ms Host delta flush — zero per-join reflows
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

// Pure DocumentFragment DOM rendering — zero innerHTML XSS, zero per-node reflow!
function renderStudentWallInto(wallEl) {
  if (!wallEl) return;
  const total = state.students.length;
  wallEl.classList.toggle("compact", total >= COMPACT_WALL_THRESHOLD);
  wallEl.textContent = "";

  if (total === 0) {
    const p = document.createElement("p");
    p.className = "wall-empty";
    p.append(
      document.createTextNode("Waiting for students to scan the QR code..."),
      document.createElement("br"),
      document.createTextNode("Or add names manually below!")
    );
    wallEl.append(p);
    return;
  }

  const query = state.rosterFilter.trim().toLowerCase();
  const visible = query
    ? state.students.filter((s) => s.display_name.toLowerCase().includes(query))
    : state.students;

  if (visible.length === 0) {
    const p = document.createElement("p");
    p.className = "wall-empty";
    p.textContent = `No students matching "${state.rosterFilter}".`;
    wallEl.append(p);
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
    .map((s) => sanitizeText(s, 32))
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
    showToast(`Added ${added.length} ${added.length === 1 ? "student" : "students"}!`);
  } catch (err) {
    showToast(err.message || "Could not add names.");
  }
}

function simulate60Students() {
  if (!state.classData) return;
  const existingBots = state.students.filter((s) => s.is_bot).length;
  const batchId = generateToken(8);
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
    state.roomSub?.broadcast("class_ended", { roundId: generateToken(8) });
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

function openDrawer(drawerId) {
  closeAllDrawers();
  $("drawerBackdrop").classList.remove("hidden");
  $(drawerId).classList.remove("hidden");
  if (drawerId === "questionsDrawer") syncAllQuestionViews();
  else if (drawerId === "studentsDrawer") renderAllStudentWalls();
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

function mountGame(gameId, persist = true) {
  state.activeGameId = gameId;

  document.querySelectorAll(".stage-tab").forEach((tab) => {
    const active = tab.dataset.game === gameId;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });

  state.activeGameInstance?.destroy();
  const stage = $("gameStage");
  stage.textContent = "";

  let game;
  if (gameId === "balloon-pop") game = new BalloonPopGame();
  else if (gameId === "sprint-race") game = new SprintRaceGame();
  else game = new DartWheelGame();

  state.activeGameInstance = game;
  game.mount(stage, {
    onWinner: (winnerStudent) => handleWinnerSelected(winnerStudent),
    onRequestResetPool: () => handleResetPickedPool(),
    onStatus: (text, eventType = "round_started", extra = {}) => {
      state.roomSub?.broadcast(eventType, {
        statusText: text,
        activeGame: state.activeGameId,
        className: state.className,
        ...extra,
      });
    },
    isModalOpen: () => isAnyOverlayOpen(),
  });

  syncRosterToActiveGame();

  if (persist && state.classData && state.hostToken) {
    state.roundVersion++;
    const newState = {
      className: state.className,
      roundVersion: state.roundVersion,
      roundId: generateToken(10),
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
    state.roomSub?.broadcast("game_switched", newState);
  }
}

function syncRosterToActiveGame() {
  state.activeGameInstance?.updateRoster(getUnpickedStudents(), state.students.length);
}

// =========================================================================
// WINNER & QUESTION REVEAL (Precision Deadline Sync + Authoritative Round ID)
// =========================================================================
function buildTimerDeadlinePayload() {
  const sec = Number(state.timerSeconds || 0);
  if (sec <= 0) return { timerEndsAt: null, timerDurationMs: 0 };
  const durationMs = sec * 1000;
  // +250ms start buffer so Host and Students hit the first second on the exact same beat
  const endsAt = syncEngine.getSyncedNow() + durationMs + 250;
  return { timerEndsAt: endsAt, timerDurationMs: durationMs };
}

async function handleWinnerSelected(student) {
  if (!student) return;
  state.currentWinner = student;
  state.chosenCardIndex = null;
  state.activeQuestion = null;
  state.pendingCards = [];
  state.roundVersion++;
  state.currentRoundId = generateToken(12);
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
  if (state.questionMode === "none" || stats.total === 0) {
    $("revealNameOnlyHint").classList.remove("hidden");
    await publishAuthoritativeRoundEvent("winner_picked", {
      className: state.className,
      roundVersion: state.roundVersion,
      roundId: state.currentRoundId,
      phase: "name_only",
      winner: winnerPayload,
      activeGame: state.activeGameId,
      statusText: `🎉 ${student.display_name} was picked!`,
    });
  } else if (stats.remaining === 0) {
    $("revealDeckEmptyStage").classList.remove("hidden");
    await publishAuthoritativeRoundEvent("winner_picked", {
      className: state.className,
      roundVersion: state.roundVersion,
      roundId: state.currentRoundId,
      phase: "name_only",
      winner: winnerPayload,
      activeGame: state.activeGameId,
      statusText: `🎉 ${student.display_name} was picked!`,
    });
  } else if (state.revealStyle === "cards" && stats.remaining >= 2) {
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

    await publishAuthoritativeRoundEvent("winner_picked", {
      className: state.className,
      roundVersion: state.roundVersion,
      roundId: state.currentRoundId,
      phase: "choosing_card",
      winner: winnerPayload,
      cardCount: fresh.length,
      activeGame: state.activeGameId,
      statusText: `🎉 ${student.display_name} was picked! Choosing a mystery card...`,
    });
  } else {
    const fresh = questionBank.drawFresh(1);
    const q = fresh[0];
    questionBank.markUsed(q.id);
    syncAllQuestionViews();

    const { timerEndsAt, timerDurationMs } = buildTimerDeadlinePayload();
    showRevealedQuestionOnHost(q, null, timerEndsAt, timerDurationMs);

    await publishAuthoritativeRoundEvent("question_revealed", {
      className: state.className,
      roundVersion: state.roundVersion,
      roundId: state.currentRoundId,
      phase: "question_revealed",
      winner: winnerPayload,
      chosenCardIndex: null,
      question: { id: q.id, category: q.category, text: q.text },
      timerEndsAt,
      timerDurationMs,
      activeGame: state.activeGameId,
      statusText: `🎉 ${student.display_name} was picked!`,
    });
  }

  $("revealModal").classList.remove("hidden");
  launchConfetti($("hostConfetti"), 72);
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
    state.roundVersion++;
    const { timerEndsAt, timerDurationMs } = buildTimerDeadlinePayload();
    showRevealedQuestionOnHost(chosen, idx, timerEndsAt, timerDurationMs);

    await publishAuthoritativeRoundEvent("question_revealed", {
      className: state.className,
      roundVersion: state.roundVersion,
      roundId: state.currentRoundId,
      phase: "question_revealed",
      winner: winnerPayload,
      chosenCardIndex: idx,
      question: { id: chosen.id, category: chosen.category, text: chosen.text },
      timerEndsAt,
      timerDurationMs,
      activeGame: state.activeGameId,
      statusText: `🎉 ${winnerPayload.display_name} picked Card #${idx + 1}!`,
    });
  }, 520);
}

function showRevealedQuestionOnHost(question, cardIndex, timerEndsAt, timerDurationMs) {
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

  startHostDeadlineTimer(timerEndsAt, timerDurationMs);
}

// Drift-free 100ms deadline countdown loop (Host)
function startHostDeadlineTimer(endsAt, durationMs) {
  clearInterval(state.hostTimerId);
  const wrap = $("hostTimerWrap");
  if (!endsAt || !durationMs || durationMs <= 0) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  let lastWholeSec = Math.ceil(durationMs / 1000) + 1;

  const paint = () => {
    const remainingMs = Math.max(0, endsAt - syncEngine.getSyncedNow());
    const wholeSec = Math.ceil(remainingMs / 1000);
    const pct = Math.max(0, Math.min(100, (remainingMs / durationMs) * 100));
    $("hostTimerFill").style.width = `${pct}%`;
    $("hostTimerText").textContent = remainingMs > 0 ? `${wholeSec}s` : "⏰ Time's up!";

    if (wholeSec < lastWholeSec) {
      lastWholeSec = wholeSec;
      if (wholeSec > 0 && wholeSec <= 5) {
        audioEngine.timerTick(true);
      } else if (remainingMs <= 0) {
        clearInterval(state.hostTimerId);
        audioEngine.timerEnd();
      }
    }
  };

  paint();
  state.hostTimerId = setInterval(paint, 100);
}

// Persist authoritative state FIRST (so Students can verify anti-spoofing immediately!), then broadcast!
async function publishAuthoritativeRoundEvent(eventName, payload) {
  if (!state.classData || !state.hostToken) return;
  state.classData.current_state = payload;
  try {
    await syncEngine.hostUpdateClass({
      classId: state.classData.id,
      code: state.classData.code,
      hostToken: state.hostToken,
      current_state: payload,
    });
  } catch {}
  state.roomSub?.broadcast(eventName, payload);
}

async function handleNextRound() {
  clearInterval(state.hostTimerId);
  $("revealModal").classList.add("hidden");
  $("hostConfetti").textContent = "";

  const winner = state.currentWinner;
  state.currentWinner = null;
  state.pendingCards = [];
  state.chosenCardIndex = null;
  state.activeQuestion = null;
  state.roundVersion++;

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

  await publishAuthoritativeRoundEvent("round_reset", {
    className: state.className,
    roundVersion: state.roundVersion,
    roundId: generateToken(10),
    phase: "ready",
    winner: null,
    question: null,
    timerEndsAt: null,
    timerDurationMs: 0,
    pickedClientId,
    activeGame: state.activeGameId,
    statusText: "Watch the main screen — next round coming up!",
  });
}

// =========================================================================
// SAMPLE PACKS & SAVED SETS MODALS (Pure Safe DOM Nodes, Strictly Opt-In)
// =========================================================================
function openSamplePacksModal() {
  const grid = $("samplePacksGrid");
  grid.textContent = "";
  const frag = document.createDocumentFragment();

  SAMPLE_PACKS.forEach((pack) => {
    const card = document.createElement("div");
    card.className = "pack-card";

    const head = document.createElement("div");
    head.className = "pack-card-head";
    const icon = document.createElement("span");
    icon.className = "pk-icon";
    icon.textContent = pack.icon;
    const titleWrap = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = pack.name;
    const countDiv = document.createElement("div");
    countDiv.className = "muted-sm";
    countDiv.textContent = `${pack.questions.length} questions`;
    titleWrap.append(strong, countDiv);
    head.append(icon, titleWrap);

    const desc = document.createElement("p");
    desc.className = "muted-sm";
    desc.textContent = pack.description;

    const ul = document.createElement("ul");
    ul.className = "pack-preview-list";
    pack.questions.slice(0, 2).forEach((q) => {
      const li = document.createElement("li");
      li.textContent = q.text;
      ul.append(li);
    });

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-sky btn-sm full-w";
    btn.textContent = `+ Import ${pack.questions.length} Questions`;
    btn.addEventListener("click", () => {
      const added = questionBank.importSamplePack(pack.id);
      state.questionMode = "custom";
      syncSetupQuestionModeUI();
      syncAllQuestionViews();
      $("samplePacksModal").classList.add("hidden");
      showToast(added > 0 ? `Imported ${added} questions from ${pack.name}!` : "All questions from this pack are already added.");
    });

    card.append(head, desc, ul, btn);
    frag.append(card);
  });

  grid.append(frag);
  $("samplePacksModal").classList.remove("hidden");
}

function openSavedSetsModal() {
  const ul = $("savedSetsList");
  ul.textContent = "";
  const sets = questionBank.getSavedSets();

  if (sets.length === 0) {
    const li = document.createElement("li");
    li.className = "saved-set-item";
    const box = document.createElement("div");
    const st = document.createElement("strong");
    st.textContent = "No saved sets yet";
    const sm = document.createElement("small");
    sm.textContent = 'Add your own questions and click "Save as Reusable Set" to reuse them anytime!';
    box.append(st, sm);
    li.append(box);
    ul.append(li);
  } else {
    const frag = document.createDocumentFragment();
    sets.forEach((set) => {
      const li = document.createElement("li");
      li.className = "saved-set-item";

      const info = document.createElement("div");
      const st = document.createElement("strong");
      st.textContent = set.name;
      const sm = document.createElement("small");
      sm.textContent = `${set.questions.length} ${set.questions.length === 1 ? "question" : "questions"}`;
      info.append(st, sm);

      const actions = document.createElement("div");
      actions.className = "saved-set-actions";

      const loadBtn = document.createElement("button");
      loadBtn.type = "button";
      loadBtn.className = "btn btn-mint btn-xs";
      loadBtn.textContent = "Load";
      loadBtn.addEventListener("click", () => {
        const added = questionBank.loadSavedSet(set.id, { replace: false });
        state.questionMode = "custom";
        syncSetupQuestionModeUI();
        syncAllQuestionViews();
        $("savedSetsModal").classList.add("hidden");
        showToast(`Loaded "${set.name}" (+${added} questions)!`);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger-soft btn-xs";
      delBtn.textContent = "✕";
      delBtn.setAttribute("aria-label", `Delete set ${set.name}`);
      delBtn.addEventListener("click", () => {
        questionBank.deleteSavedSet(set.id);
        openSavedSetsModal();
        showToast(`Deleted saved set "${set.name}"`);
      });

      actions.append(loadBtn, delBtn);
      li.append(info, actions);
      frag.append(li);
    });
    ul.append(frag);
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
// STUDENT MOBILE FLOW (Smart 1-Tap QR + Anti-Spoofing + Precision Timer)
// =========================================================================
function initAvatarStrip() {
  const strip = $("avatarStrip");
  strip.textContent = "";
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

function renderStudentClassMeta(className, code) {
  const el = $("stuClassMeta");
  el.textContent = "";
  el.append(document.createTextNode(`${className} • `));
  const sp = document.createElement("span");
  sp.id = "stuCode";
  sp.textContent = formatCodeSpaced(code);
  el.append(sp);
}

function renderQrJoinLabel(className, code) {
  const el = $("qrJoinClassLabel");
  el.textContent = "";
  el.append(document.createTextNode(`${className} (`));
  const sp = document.createElement("span");
  sp.textContent = formatCodeSpaced(code);
  el.append(sp, document.createTextNode(")"));
}

async function openStudentJoinScreen(prefillCode = "") {
  $("joinError").textContent = "";
  const clean = cleanClassCode(prefillCode);

  if (isValidClassCode(clean)) {
    state.qrJoinActive = true;
    $("joinCodeInput").value = clean;
    $("manualCodeGroup").classList.add("hidden");
    $("qrJoinBanner").classList.remove("hidden");
    $("joinHeading").textContent = "What's your name?";
    renderQrJoinLabel("Live Class", clean);
    showScreen("join");
    $("joinNameInput").focus();

    const peek = await syncEngine.peekClassByCode(clean);
    if (peek?.className) {
      renderQrJoinLabel(peek.className, clean);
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

// Anti-Spoofing Verification:
// Validates sensitive broadcasts against authoritative Postgres state (only writable via host_token RPC!)
async function verifySensitiveStudentBroadcast(type, data) {
  if (!state.classData) return { ok: false };

  if (type === "player_kicked") {
    if (data.client_id !== state.me?.client_id) return { ok: false };
    const check = await syncEngine.verifyStudentMembership(state.classData.id, state.me.client_id, state.classData.code);
    return { ok: !check.exists };
  }

  if (type === "class_ended") {
    const auth = await syncEngine.fetchAuthoritativeClassState(state.classData.id, state.classData.code);
    return { ok: Boolean(auth && auth.status === "ended") };
  }

  if (type === "winner_picked" || type === "question_revealed" || type === "round_reset") {
    const auth = await syncEngine.fetchAuthoritativeClassState(state.classData.id, state.classData.code);
    if (!auth) return { ok: false };
    const authState = auth.current_state || {};
    // Match roundId or phase against authoritative Postgres row (prevents forged broadcasts!)
    if (data.roundId && authState.roundId && authState.roundId !== data.roundId) {
      return { ok: false };
    }
    if (authState.phase && data.phase && authState.phase !== data.phase) {
      return { ok: false };
    }
    return { ok: true, authoritativeState: authState, activeGame: auth.active_game };
  }

  return { ok: true };
}

async function enterStudentMode({ classData, student, mode }) {
  state.role = "student";
  state.classData = classData;
  state.className = sanitizeText(classData.current_state?.className || "Live Class", 60) || "Live Class";
  state.me = student;
  state.transportMode = mode;
  state.lastTurnWinnerKey = null;
  state.activeStudentDeadline = null;

  audioEngine.setRole("student");
  showDemoBannerIfNeeded(mode, syncEngine.fallbackReason);
  updateSyncBadges(mode);

  $("stuAvatar").textContent = student.avatar || "🦊";
  $("stuBigAvatar").textContent = student.avatar || "🦊";
  $("stuName").textContent = student.display_name;
  renderStudentClassMeta(state.className, classData.code);
  $("stuPickedNotice").classList.toggle("hidden", !student.is_picked);
  $("studentNoticeOverlay").classList.add("hidden");
  $("studentTurnOverlay").classList.add("hidden");

  applyStudentClassState(classData.current_state || {}, classData.active_game);

  state.roomSub?.unsubscribe();
  state.roomSub = syncEngine.subscribeRoom(classData.code, classData.id, {
    role: "student",
    onBroadcast: async (type, data) => {
      if (data?.className) {
        state.className = sanitizeText(data.className, 60) || state.className;
        renderStudentClassMeta(state.className, state.classData.code);
      }

      if (type === "player_kicked") {
        const res = await verifySensitiveStudentBroadcast(type, data);
        if (res.ok) {
          showStudentNotice("🚫", "Removed from Class", "You were removed from this room by the teacher.");
        }
        return;
      }

      if (type === "class_ended") {
        const res = await verifySensitiveStudentBroadcast(type, data);
        if (res.ok) {
          showStudentNotice("👋", "Class Ended", "Your teacher has ended this class. Great job today!");
        }
        return;
      }

      if (type === "pool_reset") {
        if (state.me) state.me.is_picked = false;
        $("stuPickedNotice").classList.add("hidden");
        $("stuHeadline").textContent = "Pool Reset!";
        $("stuStatusText").textContent = sanitizeText(data.statusText || "Everyone is back in the game!", 120);
        return;
      }

      if (type === "round_started" || type === "game_switched") {
        clearInterval(state.studentRaceCountdownId);
        if (data.activeGame) {
          $("stuGameChip").textContent = GAME_LABELS[data.activeGame] || "🎯 Classroom Game";
        }
        if (data.startsAt && data.activeGame === "sprint-race") {
          startStudentRaceCountdown(Number(data.startsAt));
        } else {
          $("stuHeadline").textContent = type === "game_switched" ? "You're in!" : "Round Underway!";
          $("stuStatusText").textContent = sanitizeText(data.statusText || "Watch the main screen...", 120);
        }
        return;
      }

      if (type === "winner_picked" || type === "question_revealed" || type === "round_reset") {
        clearInterval(state.studentRaceCountdownId);
        const verified = await verifySensitiveStudentBroadcast(type, data);
        if (!verified.ok) return; // Silently reject forged student broadcasts!

        const effectiveState = verified.authoritativeState || data || {};
        if (type === "round_reset" && effectiveState.pickedClientId && effectiveState.pickedClientId === state.me?.client_id) {
          state.me.is_picked = true;
          $("stuPickedNotice").classList.remove("hidden");
        }
        applyStudentClassState(effectiveState, effectiveState.activeGame || verified.activeGame || state.classData?.active_game);
      }
    },
    onConnectionStatus: (st) => updateSyncBadges(state.transportMode, st),
  });

  showScreen("student");
}

// Synchronized Sprint Race 3-2-1-GO! deadline display on Student phones
function startStudentRaceCountdown(startsAt) {
  clearInterval(state.studentRaceCountdownId);
  const paint = () => {
    const rem = startsAt - syncEngine.getSyncedNow();
    if (rem <= 0) {
      clearInterval(state.studentRaceCountdownId);
      $("stuHeadline").textContent = "🏁 GO! Race is live!";
      $("stuStatusText").textContent = "Watch the main screen for the photo finish!";
      return;
    }
    const num = Math.min(3, Math.ceil(rem / 650));
    $("stuHeadline").textContent = `🏁 Starting in ${num}...`;
    $("stuStatusText").textContent = "On your marks! Watch the main screen!";
  };
  paint();
  state.studentRaceCountdownId = setInterval(paint, 100);
}

function applyStudentClassState(cs, activeGame) {
  const gameKey = cs?.activeGame || activeGame || "dart-wheel";
  $("stuGameChip").textContent = GAME_LABELS[gameKey] || "🎯 Dart Wheel";

  const winner = cs?.winner;
  const isMe = Boolean(winner && state.me && winner.client_id === state.me.client_id);

  if (!winner || cs?.phase === "ready") {
    clearInterval(state.studentTimerId);
    state.activeStudentDeadline = null;
    $("studentTurnOverlay").classList.add("hidden");
    $("stuConfetti").textContent = "";
    state.lastTurnWinnerKey = null;
    $("stuHeadline").textContent = "You're in!";
    $("stuStatusText").textContent = sanitizeText(cs?.statusText || "Waiting for teacher...", 120);
    return;
  }

  if (!isMe) {
    clearInterval(state.studentTimerId);
    state.activeStudentDeadline = null;
    $("studentTurnOverlay").classList.add("hidden");
    $("stuHeadline").textContent = `${winner.avatar || "🎉"} ${winner.display_name} was picked!`;
    $("stuStatusText").textContent = sanitizeText(cs?.statusText || "Watch the main screen!", 120);
    return;
  }

  const overlay = $("studentTurnOverlay");
  const turnKey = `${winner.client_id}_${cs.phase}_${cs.question?.id || "none"}_${cs.roundId || ""}`;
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
    startStudentDeadlineTimer(Number(cs.timerEndsAt || 0), Number(cs.timerDurationMs || 0));
  } else {
    $("stuNameOnlyStage").classList.remove("hidden");
  }

  overlay.classList.remove("hidden");

  if (firstTimeTrigger || state.lastTurnWinnerKey !== turnKey) {
    state.lastTurnWinnerKey = turnKey;
    if (firstTimeTrigger) {
      launchConfetti($("stuConfetti"), 60);
      audioEngine.studentTurnChime();
      if (navigator.vibrate && navigator.userActivation?.hasBeenActive) {
        try { navigator.vibrate([120, 60, 200]); } catch {}
      }
    }
  }
}

// Drift-free 100ms deadline countdown loop (Student — snaps instantly on tab resume!)
function startStudentDeadlineTimer(endsAt, durationMs) {
  clearInterval(state.studentTimerId);
  const wrap = $("stuTimerWrap");
  if (!endsAt || !durationMs || durationMs <= 0) {
    state.activeStudentDeadline = null;
    wrap.classList.add("hidden");
    return;
  }
  state.activeStudentDeadline = { endsAt, durationMs };
  wrap.classList.remove("hidden");

  const paint = () => {
    const remainingMs = Math.max(0, endsAt - syncEngine.getSyncedNow());
    const wholeSec = Math.ceil(remainingMs / 1000);
    const pct = Math.max(0, Math.min(100, (remainingMs / durationMs) * 100));
    $("stuTimerFill").style.width = `${pct}%`;
    $("stuTimerText").textContent = remainingMs > 0 ? `${wholeSec}s` : "⏰ Time's up!";
    if (remainingMs <= 0) clearInterval(state.studentTimerId);
  };

  paint();
  state.studentTimerId = setInterval(paint, 100);
}

function showStudentNotice(icon, title, msg) {
  clearInterval(state.studentTimerId);
  clearInterval(state.studentRaceCountdownId);
  state.activeStudentDeadline = null;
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

  // Snap Student timer & resync authoritative state instantly when returning from another phone app!
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible") return;
    if (state.role === "student" && state.classData) {
      if (state.activeStudentDeadline) {
        startStudentDeadlineTimer(state.activeStudentDeadline.endsAt, state.activeStudentDeadline.durationMs);
      }
      const auth = await syncEngine.fetchAuthoritativeClassState(state.classData.id, state.classData.code);
      if (auth) {
        if (auth.status === "ended") {
          showStudentNotice("👋", "Class Ended", "Your teacher has ended this class. Great job today!");
        } else {
          applyStudentClassState(auth.current_state || {}, auth.active_game);
        }
      }
    }
  });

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
    if (e.key === "Enter") { e.preventDefault(); addFromSetupSingle(); }
  });
  $("setupQuickAnsInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addFromSetupSingle(); }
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
      state.className = sanitizeText($("setupClassName").value, 60) || "My Class";
      const created = await syncEngine.createClass({
        activeGame: state.activeGameId,
        initialState: {
          className: state.className,
          roundVersion: 0,
          roundId: generateToken(10),
          phase: "ready",
          statusText: "Waiting for teacher...",
        },
      });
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

  // Strict http/https Production URL Validator (blocks javascript:, data:, file:, malformed)
  $("applyPublicUrlBtn").addEventListener("click", () => {
    const raw = $("publicUrlInput").value.trim();
    const errEl = $("publicUrlError");
    errEl.classList.add("hidden");
    errEl.textContent = "";

    const result = setPublicUrlOverride(raw);
    if (!result.ok) {
      errEl.textContent = result.error;
      errEl.classList.remove("hidden");
      showToast(result.error);
      return;
    }
    refreshCodeAndQrUI();
    showToast(result.url ? "Updated QR & Join Link to your public URL!" : "Reset to current page URL.");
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
    if (e.key === "Enter") { e.preventDefault(); addOrSaveDrawerQuestion(); }
  });
  $("drawerQuickAnsInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addOrSaveDrawerQuestion(); }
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
    const name = sanitizeText($("drawerSaveSetName").value, 60) || state.className;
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
    const name = sanitizeText($("joinNameInput").value, 26);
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
    clearInterval(state.studentTimerId);
    clearInterval(state.studentRaceCountdownId);
    state.activeStudentDeadline = null;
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

  // Strictly sanitize ?code= against /^[A-Z2-9]{6}$/
  const params = new URLSearchParams(window.location.search);
  const urlCode = cleanClassCode(params.get("code") || "");
  if (isValidClassCode(urlCode)) {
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
