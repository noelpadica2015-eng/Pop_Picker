import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY, IS_SUPABASE_CONFIGURED } from "./config.js?v=3";

/* ============================================================================
   Pop Picker — Real-Time Multiplayer Classroom Game (Supabase v2)
   ============================================================================ */

const COLORS = ["#4db3f0", "#ffd23f", "#ff6b5e", "#5fd8a8", "#b891f2", "#ff9f5a"];
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // excludes 0/O and 1/I
const DEFAULT_QUESTIONS = [
  { q: "What is the importance of teamwork?", a: "" },
  { q: "Explain what technology means in your own words.", a: "" },
  { q: "What is one lesson you learned from today's discussion?", a: "" },
];

const SCREENS = [
  "login",
  "role",
  "teacher-lobby",
  "teacher-game",
  "student-join",
  "student-live",
];

const $ = (id) => document.getElementById(id);

const supabase = IS_SUPABASE_CONFIGURED
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

/* ---------- App State ---------- */
let currentUser = null;
let profile = null;           // { id, email, full_name, role }
let activeClass = null;       // row from public.classes
let roster = [];              // rows from public.class_students for activeClass
let myMembership = null;      // student's own row in class_students
let realtimeChannel = null;   // active Supabase Realtime channel for current class

// Game runtime state
let popMode = "quick";        // "quick" | "countdown"
let countdownRunning = false;
let countdownPaused = false;
let countdownTimer = null;
let countdownPoppedIds = new Set(); // temporary pops during a single countdown sequence
let questionTimerInterval = null;
let lastCelebratedPickAt = null;
let questionEditorTarget = "class"; // "class" | "default"

// Stable per-student balloon visuals (so resize/updates NEVER reshuffle or recolor!)
const balloonVisuals = new Map();

// Teacher audio settings (student devices ALWAYS mute BGM & UI click SFX)
let soundOn = true;
let bgmEnabled = false;
const vol = (() => {
  try {
    return Object.assign({ music: 0.55, sfx: 0.8 }, JSON.parse(localStorage.getItem("pp_vol")));
  } catch {
    return { music: 0.55, sfx: 0.8 };
  }
})();

/* ---------- Helpers ---------- */
function isTeacher() {
  return profile?.role === "teacher";
}
function isStudent() {
  return profile?.role === "student";
}
function activeClassStorageKey(role) {
  return currentUser ? `pp_active_${role}_class_${currentUser.id}` : null;
}
function saveActiveClassPointer(role, classId) {
  const k = activeClassStorageKey(role);
  if (!k) return;
  try {
    if (classId) localStorage.setItem(k, classId);
    else localStorage.removeItem(k);
  } catch {}
}
function readActiveClassPointer(role) {
  const k = activeClassStorageKey(role);
  if (!k) return null;
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

function loadDefaultQuestions() {
  try {
    const raw = JSON.parse(localStorage.getItem("pp_default_questions"));
    if (raw && Array.isArray(raw.items) && raw.items.length === 3) {
      return {
        items: raw.items.map((x) => ({ q: String(x.q || ""), a: String(x.a || "") })),
        seconds: Number.isFinite(raw.seconds) ? raw.seconds : 30,
      };
    }
  } catch {}
  return {
    items: DEFAULT_QUESTIONS.map((x) => ({ ...x })),
    seconds: 30,
  };
}
function saveDefaultQuestions(items, seconds) {
  try {
    localStorage.setItem("pp_default_questions", JSON.stringify({ items, seconds }));
  } catch {}
}

function defaultClassState() {
  const dq = loadDefaultQuestions();
  return {
    phase: "idle", // idle | countdown | revealed | question
    mode: "quick",
    challenge_enabled: true,
    questions: dq.items,
    question_seconds: dq.seconds,
    winner: null,        // { student_id, user_id, name, picked_at }
    pick_challenge: null,// { stage: 'pick'|'question', chosen_num, show_answer, timer_started_at }
    history: [],
  };
}

function getClassState() {
  const base = defaultClassState();
  const s = activeClass?.current_state;
  if (!s || typeof s !== "object") return base;
  return {
    ...base,
    ...s,
    questions:
      Array.isArray(s.questions) && s.questions.length === 3 ? s.questions : base.questions,
    question_seconds: Number.isFinite(Number(s.question_seconds))
      ? Number(s.question_seconds)
      : base.question_seconds,
    history: Array.isArray(s.history) ? s.history : [],
  };
}

function generateClassCode() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getVisualForStudent(studentId) {
  if (!balloonVisuals.has(studentId)) {
    const h = hashString(String(studentId));
    balloonVisuals.set(studentId, {
      color: COLORS[h % COLORS.length],
      dur: 4.2 + ((h >>> 4) % 30) / 10,
      delay: -(((h >>> 9) % 40) / 10),
      dx: ((h >>> 14) % 16) - 8,
      dy: -10 - ((h >>> 18) % 14),
      sortKey: hashString(String(studentId) + "_pos"),
    });
  }
  return balloonVisuals.get(studentId);
}

function toast(msg, kind = "") {
  const box = $("toastBox");
  const el = document.createElement("div");
  el.className = "toast" + (kind ? " " + kind : "");
  el.textContent = msg;
  box.append(el);
  setTimeout(() => el.remove(), 3400);
}

function showScreen(name) {
  SCREENS.forEach((s) => {
    const el = $("screen-" + s);
    if (el) el.classList.toggle("active", s === name);
  });
  updateTopHeader(name);
  window.scrollTo(0, 0);
}

function updateTopHeader(activeScreen) {
  const signedIn = !!currentUser && activeScreen !== "login";
  $("appHeader").classList.toggle("hidden", !signedIn);
  if (!signedIn) return;

  const displayName =
    profile?.full_name ||
    currentUser?.user_metadata?.full_name ||
    currentUser?.user_metadata?.name ||
    currentUser?.email ||
    "";
  $("headerUserName").textContent = displayName;

  const badge = $("headerRoleBadge");
  if (profile?.role) {
    badge.classList.remove("hidden");
    badge.textContent = profile.role === "teacher" ? "Teacher" : "Student";
    badge.classList.toggle("student", profile.role === "student");
  } else {
    badge.classList.add("hidden");
  }

  $("switchRoleBtn").classList.toggle("hidden", activeScreen === "role");
  $("teacherAudioControls").classList.toggle(
    "hidden",
    !(isTeacher() && activeScreen === "teacher-game")
  );
}

/* ============================================================================
   Web Audio Engine (Teacher-only BGM & SFX; Student-only Pick Chime)
   ============================================================================ */
let audioCtx = null;
let sfxBus = null;

function audio() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function bus() {
  const a = audio();
  if (!a) return null;
  if (!sfxBus) {
    sfxBus = a.createGain();
    sfxBus.connect(a.destination);
  }
  sfxBus.gain.value = vol.sfx;
  return sfxBus;
}

function tone(freq, start, dur, type = "sine", level = 0.15, slideTo, bypassTeacherCheck = false) {
  if (!bypassTeacherCheck && (!isTeacher() || !soundOn)) return;
  const a = audio();
  const out = bus();
  if (!a || !out) return;
  const t = a.currentTime + start;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(level, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur, level = 0.3) {
  if (!isTeacher() || !soundOn) return;
  const a = audio();
  const out = bus();
  if (!a || !out) return;
  const buf = a.createBuffer(1, Math.floor(a.sampleRate * dur), a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const s = a.createBufferSource();
  const g = a.createGain();
  s.buffer = buf;
  g.gain.value = level;
  s.connect(g).connect(out);
  s.start();
}

const sfx = {
  click: () => tone(700, 0, 0.045, "triangle", 0.08, 520),
  pop: () => {
    noise(0.12, 0.38);
    tone(300, 0, 0.08, "square", 0.1, 80);
  },
  inflate: () => tone(210, 0, 0.55, "sawtooth", 0.055, 680),
  chime: () => {
    tone(784, 0.05, 0.35);
    tone(1047, 0.2, 0.45);
    tone(1319, 0.35, 0.55);
  },
  win: () => {
    [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.11, 0.35, "triangle", 0.17));
    tone(1568, 0.65, 0.85, "sine", 0.14);
    tone(1047, 0.65, 0.85, "sine", 0.11);
  },
  // Plays ONLY when a specific student is picked on their own device
  studentPickedChime: () => {
    tone(784, 0.02, 0.28, "triangle", 0.16, null, true);
    tone(1047, 0.16, 0.34, "triangle", 0.18, null, true);
    tone(1319, 0.32, 0.48, "sine", 0.16, null, true);
  },
};

/* Background music loop — STRICTLY Teacher screen only */
const ROOTS = [110, 110, 87.31, 98];
const CHORDS = [
  [440, 523.25, 659.25],
  [440, 523.25, 659.25],
  [349.23, 440, 523.25],
  [392, 493.88, 587.33],
];
const music = { timer: null, gain: null, step: 0, nextTime: 0, hatBuf: null };

function musicBpm() {
  const unpicked = getVisibleUnpickedStudents();
  const total = Math.max(roster.filter((r) => !r.is_picked).length, 1);
  if (!countdownRunning) return 118;
  const progress = 1 - unpicked.length / total;
  return 118 + Math.max(0, Math.min(1, progress)) * 52;
}

function mtone(freq, t, dur, type, level) {
  const a = audio();
  if (!a || !music.gain) return;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(level, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(music.gain);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function mkick(t) {
  const a = audio();
  if (!a || !music.gain) return;
  const o = a.createOscillator();
  const g = a.createGain();
  o.frequency.setValueAtTime(150, t);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.14);
  g.gain.setValueAtTime(0.45, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
  o.connect(g).connect(music.gain);
  o.start(t);
  o.stop(t + 0.18);
}

function mhat(t) {
  const a = audio();
  if (!a || !music.gain) return;
  if (!music.hatBuf) {
    music.hatBuf = a.createBuffer(1, Math.floor(a.sampleRate * 0.04), a.sampleRate);
    const d = music.hatBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  }
  const s = a.createBufferSource();
  const f = a.createBiquadFilter();
  const g = a.createGain();
  s.buffer = music.hatBuf;
  f.type = "highpass";
  f.frequency.value = 7000;
  g.gain.value = 0.1;
  s.connect(f).connect(g).connect(music.gain);
  s.start(t);
}

function playMusicStep(s, t) {
  const bar = Math.floor(s / 16);
  const i = s % 16;
  const root = ROOTS[bar];
  const chord = CHORDS[bar];
  if (i % 4 === 0) mkick(t);
  if (i % 2 === 1) mhat(t);
  if (i % 2 === 0) mtone(root * (i % 8 === 6 ? 2 : 1), t, 0.14, "sawtooth", 0.065);
  mtone(chord[[0, 1, 2, 1][i % 4]] * (i >= 8 ? 2 : 1), t, 0.09, "square", 0.032);
  if (countdownRunning && getVisibleUnpickedStudents().length <= 1 && i % 4 === 2) {
    mtone(1568, t, 0.08, "triangle", 0.07);
  }
}

function musicTick() {
  const a = audio();
  if (!a || !music.gain) return;
  while (music.nextTime < a.currentTime + 0.12) {
    playMusicStep(music.step, music.nextTime);
    music.nextTime += 60 / musicBpm() / 4;
    music.step = (music.step + 1) % 64;
  }
}

function musicStart() {
  // STRICT: Never play BGM on student devices
  if (!isTeacher() || !soundOn || music.timer) return;
  const a = audio();
  if (!a) return;
  music.gain = a.createGain();
  music.gain.gain.value = 0.55 * vol.music;
  music.gain.connect(a.destination);
  music.step = 0;
  music.nextTime = a.currentTime + 0.08;
  music.timer = setInterval(musicTick, 25);
  syncBgmButton();
}

function musicStop() {
  if (!music.timer) {
    syncBgmButton();
    return;
  }
  clearInterval(music.timer);
  music.timer = null;
  const g = music.gain;
  music.gain = null;
  if (g && audioCtx) {
    try {
      g.gain.setTargetAtTime(0, audioCtx.currentTime, 0.08);
      setTimeout(() => {
        try { g.disconnect(); } catch {}
      }, 500);
    } catch {}
  }
  syncBgmButton();
}

function syncBgmButton() {
  const btn = $("bgmToggleBtn");
  if (!btn) return;
  const playing = !!music.timer;
  btn.setAttribute("aria-pressed", String(playing));
  btn.textContent = playing ? "🎵 Music: ON" : "🎵 Music: OFF";
}

function applyVol() {
  if (sfxBus) sfxBus.gain.value = vol.sfx;
  if (music.gain) music.gain.gain.value = 0.55 * vol.music;
  try { localStorage.setItem("pp_vol", JSON.stringify(vol)); } catch {}
}

/* ============================================================================
   Authentication & Profile Management (Screen 1 & Screen 2)
   ============================================================================ */

$("googleLoginBtn").onclick = async () => {
  $("loginError").textContent = "";
  if (!IS_SUPABASE_CONFIGURED || !supabase) {
    $("configNotice").classList.remove("hidden");
    return;
  }
  $("googleLoginBtn").disabled = true;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: window.location.origin + window.location.pathname,
    },
  });
  if (error) {
    $("loginError").textContent = error.message || "Could not start Google sign-in.";
    $("googleLoginBtn").disabled = false;
  }
};

async function ensureProfile(user) {
  const fullName =
    user.user_metadata?.full_name ||
    user.user_metadata?.name ||
    (user.email ? user.email.split("@")[0] : "Player");

  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (error) throw error;

  if (data) {
    if (!data.full_name && fullName) {
      const { data: updated } = await supabase
        .from("profiles")
        .update({ full_name: fullName, email: user.email, updated_at: new Date().toISOString() })
        .eq("id", user.id)
        .select()
        .single();
      return updated || data;
    }
    return data;
  }

  const { data: inserted, error: insErr } = await supabase
    .from("profiles")
    .upsert({
      id: user.id,
      email: user.email,
      full_name: fullName,
      updated_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (insErr) throw insErr;
  return inserted;
}

let authHandlingUid = null;

async function handleSignedIn(session) {
  if (!session?.user) {
    handleSignedOut();
    return;
  }
  if (authHandlingUid === session.user.id && (profile || currentUser?.id === session.user.id)) {
    return;
  }
  authHandlingUid = session.user.id;
  currentUser = session.user;
  try {
    profile = await ensureProfile(currentUser);
  } catch (err) {
    authHandlingUid = null;
    $("googleLoginBtn").disabled = false;
    $("loginError").textContent =
      "Signed in, but failed to load profile. Did you run supabase_schema.sql? (" +
      (err.message || err) +
      ")";
    showScreen("login");
    return;
  }

  if (!profile.role) {
    openRoleScreen();
    return;
  }

  await routeByRole(true);
}

function handleSignedOut() {
  cleanupClassSession();
  authHandlingUid = null;
  currentUser = null;
  profile = null;
  $("googleLoginBtn").disabled = false;
  $("loginError").textContent = "";
  showScreen("login");
}

function openRoleScreen() {
  cleanupClassSession();
  const name = profile?.full_name || currentUser?.email || "there";
  $("roleWelcome").textContent = `Welcome, ${name}! Choose how you want to use Pop Picker.`;
  $("roleError").textContent = "";
  showScreen("role");
}

async function selectRole(role) {
  if (!supabase || !currentUser) return;
  $("roleError").textContent = "";
  $("chooseTeacherBtn").disabled = true;
  $("chooseStudentBtn").disabled = true;

  const { data, error } = await supabase
    .from("profiles")
    .update({ role, updated_at: new Date().toISOString() })
    .eq("id", currentUser.id)
    .select()
    .single();

  $("chooseTeacherBtn").disabled = false;
  $("chooseStudentBtn").disabled = false;

  if (error) {
    $("roleError").textContent = error.message || "Could not save role.";
    return;
  }
  profile = data;
  if (!isTeacher()) musicStop();
  await routeByRole(true);
}

$("chooseTeacherBtn").onclick = () => selectRole("teacher");
$("chooseStudentBtn").onclick = () => selectRole("student");
$("switchRoleBtn").onclick = () => openRoleScreen();
$("signOutBtn").onclick = async () => {
  cleanupClassSession();
  if (supabase) await supabase.auth.signOut();
  handleSignedOut();
};

async function routeByRole(allowAutoResume = false) {
  if (isTeacher()) {
    if (allowAutoResume) {
      const savedId = readActiveClassPointer("teacher");
      if (savedId) {
        const { data } = await supabase
          .from("classes")
          .select("*")
          .eq("id", savedId)
          .eq("teacher_id", currentUser.id)
          .neq("status", "ended")
          .maybeSingle();
        if (data) {
          await enterTeacherClass(data);
          return;
        }
        saveActiveClassPointer("teacher", null);
      }
    }
    await openTeacherLobby();
  } else {
    if (allowAutoResume) {
      const resumed = await tryResumeStudentClass();
      if (resumed) return;
    }
    openStudentJoinScreen();
  }
}

/* ============================================================================
   Screen 3A-1: Teacher Lobby (Create or Resume Active Class)
   ============================================================================ */

async function openTeacherLobby() {
  cleanupClassSession();
  $("lobbyError").textContent = "";
  showScreen("teacher-lobby");
  await loadTeacherActiveClasses();
}

async function loadTeacherActiveClasses() {
  const { data, error } = await supabase
    .from("classes")
    .select("id, code, name, status, is_locked, created_at, class_students(count)")
    .eq("teacher_id", currentUser.id)
    .neq("status", "ended")
    .order("created_at", { ascending: false });

  if (error) {
    $("lobbyError").textContent = error.message || "Failed to load classes.";
    return;
  }

  const list = $("activeClassList");
  list.innerHTML = "";
  const items = data || [];
  $("activeClassCount").textContent = String(items.length);
  $("noActiveClasses").classList.toggle("hidden", items.length > 0);

  items.forEach((cls) => {
    const li = document.createElement("li");
    li.className = "class-item";

    const info = document.createElement("div");
    info.className = "class-item-info";
    const title = document.createElement("strong");
    title.textContent = cls.name || "Pop Picker Class";

    const meta = document.createElement("div");
    meta.className = "class-item-meta";
    const codeTag = document.createElement("span");
    codeTag.className = "class-code-tag";
    codeTag.textContent = cls.code;
    const count = cls.class_students?.[0]?.count ?? 0;
    const detail = document.createElement("span");
    detail.textContent = `${count} ${count === 1 ? "student" : "students"} • ${cls.is_locked ? "Locked" : "Open"}`;
    meta.append(codeTag, detail);
    info.append(title, meta);

    const actions = document.createElement("div");
    actions.className = "class-item-actions";

    const resumeBtn = document.createElement("button");
    resumeBtn.className = "btn mint small";
    resumeBtn.type = "button";
    resumeBtn.textContent = "Resume";
    resumeBtn.onclick = async () => {
      const { data: full } = await supabase.from("classes").select("*").eq("id", cls.id).single();
      if (full) await enterTeacherClass(full);
    };

    const endBtn = document.createElement("button");
    endBtn.className = "btn ghost small";
    endBtn.type = "button";
    endBtn.textContent = "End";
    endBtn.onclick = async () => {
      if (!confirm(`End "${cls.name}" (${cls.code})? Connected students will be disconnected.`)) return;
      await supabase.from("classes").update({ status: "ended" }).eq("id", cls.id);
      if (readActiveClassPointer("teacher") === cls.id) saveActiveClassPointer("teacher", null);
      toast("Class ended.");
      await loadTeacherActiveClasses();
    };

    actions.append(resumeBtn, endBtn);
    li.append(info, actions);
    list.append(li);
  });
}

async function createNewClass() {
  $("lobbyError").textContent = "";
  const rawName = $("newClassName").value.trim() || "Pop Picker Class";
  $("createClassBtn").disabled = true;

  let created = null;
  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateClassCode();
    const { data, error } = await supabase
      .from("classes")
      .insert({
        code,
        name: rawName,
        teacher_id: currentUser.id,
        status: "active",
        is_locked: false,
        current_state: defaultClassState(),
      })
      .select()
      .single();

    if (!error && data) {
      created = data;
      break;
    }
    lastError = error;
    if (error?.code !== "23505") break; // retry only on unique code collision
  }

  $("createClassBtn").disabled = false;
  if (!created) {
    $("lobbyError").textContent = lastError?.message || "Could not create class.";
    return;
  }

  $("newClassName").value = "";
  toast(`Class created! Code: ${created.code}`, "ok");
  await enterTeacherClass(created);
}

$("createClassBtn").onclick = createNewClass;
$("newClassName").addEventListener("keydown", (e) => {
  if (e.key === "Enter") createNewClass();
});
$("lobbyQuestionsBtn").onclick = () => openQuestionsModal("default");

/* ============================================================================
   Screen 3A-2: Teacher Host Dashboard & Live Game
   ============================================================================ */

async function enterTeacherClass(cls) {
  cleanupClassSession();
  activeClass = cls;
  saveActiveClassPointer("teacher", cls.id);

  const st = getClassState();
  popMode = st.mode === "countdown" ? "countdown" : "quick";
  lastCelebratedPickAt = st.winner?.picked_at || null;

  showScreen("teacher-game");
  await fetchRoster(cls.id);
  subscribeToClass(cls.id, "teacher");
  renderTeacherView(true);

  // If teacher refreshed while a winner/question reveal was open, restore it cleanly
  if (st.phase === "revealed" || st.phase === "question") {
    syncRevealModalFromState(st, false);
  }
}

async function fetchRoster(classId) {
  const { data, error } = await supabase
    .from("class_students")
    .select("*")
    .eq("class_id", classId)
    .order("joined_at", { ascending: true });

  if (!error && Array.isArray(data)) {
    roster = data;
    if (isStudent() && currentUser) {
      myMembership = roster.find((r) => r.user_id === currentUser.id) || null;
    }
  }
}

function getVisibleUnpickedStudents() {
  return roster.filter((s) => !s.is_picked && !countdownPoppedIds.has(s.id));
}

function renderTeacherView(forceRebuildSky = false) {
  if (!activeClass || !isTeacher()) return;
  const st = getClassState();

  $("hostClassName").textContent = activeClass.name || "Pop Picker Class";
  $("hostClassCode").textContent = activeClass.code;

  // Lock button
  const lockBtn = $("lockClassBtn");
  lockBtn.setAttribute("aria-pressed", String(!!activeClass.is_locked));
  lockBtn.classList.toggle("locked-on", !!activeClass.is_locked);
  lockBtn.textContent = activeClass.is_locked ? "🔒 Class Locked" : "🔓 Class Open";

  // Challenge toggle
  const chBtn = $("challengeToggleBtn");
  chBtn.setAttribute("aria-pressed", String(!!st.challenge_enabled));
  chBtn.textContent = st.challenge_enabled
    ? "🎯 3-Question Challenge: ON"
    : "🎯 3-Question Challenge: OFF";
  chBtn.disabled = countdownRunning;

  // Mode buttons
  document.querySelectorAll(".mode-btn").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.mode === popMode));
    b.disabled = countdownRunning;
  });

  // Stats
  const total = roster.length;
  const unpickedAll = roster.filter((s) => !s.is_picked);
  const visibleUnpicked = getVisibleUnpickedStudents();
  const pickedCount = total - unpickedAll.length;

  $("statTotal").textContent = String(total);
  $("statLeft").textContent = String(visibleUnpicked.length);
  $("statPopped").textContent = String(pickedCount);
  $("rosterBadge").textContent = `${total} ${total === 1 ? "student" : "students"}`;
  $("barFill").style.width = (total ? (visibleUnpicked.length / total) * 100 : 0) + "%";

  // All picked banner
  const allPicked = total > 0 && unpickedAll.length === 0;
  $("allPickedBanner").classList.toggle("hidden", !allPicked);

  // Main Pop button
  const popBtn = $("popRandomBtn");
  const pauseBtn = $("pauseBtn");
  if (countdownRunning) {
    popBtn.disabled = true;
    popBtn.textContent = countdownPaused ? "⏳ Countdown Paused" : "🎈 Popping Balloons...";
    pauseBtn.classList.remove("hidden");
    pauseBtn.textContent = countdownPaused ? "▶ Resume" : "⏸ Pause";
  } else {
    pauseBtn.classList.add("hidden");
    popBtn.disabled = unpickedAll.length === 0;
    popBtn.textContent =
      popMode === "countdown" && unpickedAll.length > 1
        ? "🎈 Start Countdown Pop"
        : "🎈 Pop / Pick Random Student";
  }
  $("resetPoolBtn").disabled = pickedCount === 0 && !countdownRunning;

  // Hint message
  if (total === 0) {
    $("hostHint").textContent =
      `Share Class Code ${activeClass.code} so students can join. Balloons appear automatically!`;
  } else if (allPicked) {
    $("hostHint").textContent = "All students have been picked! Click Reset Pool for another round.";
  } else if (countdownRunning && countdownPaused) {
    $("hostHint").textContent = "Countdown paused. Press Resume to keep popping!";
  } else if (countdownRunning) {
    $("hostHint").textContent =
      visibleUnpicked.length === 1
        ? "Last balloon standing! Popping now..."
        : "Countdown Pop: balloons are popping until one survivor remains!";
  } else if (popMode === "countdown" && unpickedAll.length > 1) {
    $("hostHint").textContent =
      "Press Start Countdown Pop — balloons will pop one by one until the final winner!";
  } else {
    $("hostHint").textContent =
      "Press Pop / Pick Random Student, or click any floating balloon directly!";
  }

  renderRosterSidebar(unpickedAll, roster.filter((s) => s.is_picked), st.winner?.student_id);
  syncSkyBalloons($("teacherSky"), visibleUnpicked, {
    interactive: !countdownRunning && unpickedAll.length > 0,
    forceRebuild: forceRebuildSky,
  });
  syncBgmButton();
}

function renderRosterSidebar(readyList, pickedList, currentWinnerId) {
  $("readyRosterTitle").textContent = `Ready to Pick (${readyList.length})`;
  $("pickedRosterTitle").textContent = `Already Picked (${pickedList.length})`;
  $("emptyReadyNote").classList.toggle("hidden", readyList.length > 0);
  $("emptyPickedNote").classList.toggle("hidden", pickedList.length > 0);

  const buildItems = (ul, items) => {
    ul.innerHTML = "";
    items.forEach((student) => {
      const li = document.createElement("li");
      li.className = "roster-item" + (student.id === currentWinnerId ? " is-winner" : "");

      const nameWrap = document.createElement("div");
      nameWrap.className = "roster-name";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = student.display_name;
      nameWrap.append(nameSpan);

      if (!student.user_id) {
        const tag = document.createElement("span");
        tag.className = "guest-tag";
        tag.textContent = "Guest";
        nameWrap.append(tag);
      }

      const kick = document.createElement("button");
      kick.className = "kick-btn";
      kick.type = "button";
      kick.textContent = "✕";
      kick.title = `Remove ${student.display_name}`;
      kick.setAttribute("aria-label", `Remove ${student.display_name}`);
      kick.onclick = () => kickStudent(student);

      li.append(nameWrap, kick);
      ul.append(li);
    });
  };

  buildItems($("readyRosterList"), readyList);
  buildItems($("pickedRosterList"), pickedList);
}

/* ---------- Balloon Sky Rendering (Resize-safe: NEVER reshuffles or recolors!) ---------- */

function syncSkyBalloons(skyEl, students, { interactive = false, forceRebuild = false } = {}) {
  if (!skyEl) return;
  skyEl.classList.toggle("locked", !interactive);

  const sorted = [...students].sort(
    (a, b) => getVisualForStudent(a.id).sortKey - getVisualForStudent(b.id).sortKey
  );
  const desiredIds = new Set(sorted.map((s) => s.id));

  if (forceRebuild) {
    skyEl.querySelectorAll(".balloon").forEach((el) => el.remove());
  } else {
    // Remove balloons no longer in the visible unpicked pool (unless currently mid-pop animation)
    skyEl.querySelectorAll(".balloon:not(.popping)").forEach((el) => {
      if (!desiredIds.has(el.dataset.studentId)) {
        el.remove();
      }
    });
  }

  sorted.forEach((student, idx) => {
    let b = skyEl.querySelector(`.balloon[data-student-id="${CSS.escape(student.id)}"]`);
    if (!b) {
      const vis = getVisualForStudent(student.id);
      b = document.createElement("button");
      b.type = "button";
      b.className = "balloon";
      b.dataset.studentId = student.id;
      b.setAttribute("aria-label", `Balloon ${idx + 1}`);
      b.style.setProperty("--c", vis.color);
      b.style.setProperty("--dur", `${vis.dur}s`);
      b.style.setProperty("--delay", `${vis.delay}s`);
      b.style.setProperty("--dx", `${vis.dx}px`);
      b.style.setProperty("--dy", `${vis.dy}px`);
      b.innerHTML =
        '<span class="body"></span><span class="knot"></span><span class="string"></span>';
      if (interactive) {
        b.onclick = () => {
          if (isTeacher() && !countdownRunning && popMode === "quick") {
            teacherPickSpecificStudent(student);
          }
        };
      }
      skyEl.append(b);
    } else if (interactive) {
      b.onclick = () => {
        if (isTeacher() && !countdownRunning && popMode === "quick") {
          teacherPickSpecificStudent(student);
        }
      };
    } else {
      b.onclick = null;
    }

    b.classList.toggle("final", sorted.length === 1);
  });

  layoutSky(skyEl);
}

function layoutSky(skyEl) {
  if (!skyEl) return;
  const balloons = [...skyEl.querySelectorAll(".balloon:not(.popping)")];
  const n = balloons.length;
  if (n === 0) return;

  const w = skyEl.clientWidth || 500;
  const h = skyEl.clientHeight || 320;
  const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * (w / Math.max(h, 1))))));
  const rows = Math.ceil(n / cols);
  const cellW = w / cols;
  const cellH = h / rows;
  const size = Math.max(40, Math.min(112, cellW * 0.82, cellH * 0.72));

  balloons.forEach((b, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const vis = getVisualForStudent(b.dataset.studentId || String(i));
    const jitterX = (((vis.sortKey % 100) / 100) - 0.5) * cellW * 0.14;
    const jitterY = ((((vis.sortKey >>> 8) % 100) / 100) - 0.5) * cellH * 0.1;

    b.style.setProperty("--size", `${size}px`);
    b.style.left = `${Math.max(4, Math.min(w - size - 4, col * cellW + (cellW - size) / 2 + jitterX))}px`;
    b.style.top = `${Math.max(6, Math.min(h - size * 1.2 - 4, row * cellH + (cellH - size * 1.2) / 2 + 6 + jitterY))}px`;
  });
}

function animateBalloonPop(skyEl, studentId, isBig = false) {
  if (!skyEl) return;
  const balloon = skyEl.querySelector(`.balloon[data-student-id="${CSS.escape(studentId)}"]`);
  if (!balloon || balloon.classList.contains("popping")) return;

  const color = getComputedStyle(balloon).getPropertyValue("--c") || COLORS[0];
  const r = balloon.getBoundingClientRect();
  const s = skyEl.getBoundingClientRect();
  const cx = r.left - s.left + r.width / 2;
  const cy = r.top - s.top + r.height * 0.4;

  balloon.classList.add("popping");
  const count = isBig ? 36 : 16;
  for (let i = 0; i < count; i++) {
    const p = document.createElement("span");
    p.className = "particle";
    const ang = (Math.PI * 2 * i) / count + Math.random() * 0.35;
    const dist = 42 + Math.random() * 64;
    p.style.background = isBig ? COLORS[i % COLORS.length] : color;
    p.style.left = `${cx}px`;
    p.style.top = `${cy}px`;
    p.style.setProperty("--px", `${Math.cos(ang) * dist}px`);
    p.style.setProperty("--py", `${Math.sin(ang) * dist}px`);
    skyEl.append(p);
    setTimeout(() => p.remove(), 750);
  }
  setTimeout(() => balloon.remove(), 220);
}

/* ---------- Teacher Authoritative Actions ---------- */

async function persistClassState(patch) {
  if (!activeClass || !isTeacher()) return null;
  const nextState = { ...getClassState(), ...patch };
  activeClass.current_state = nextState;

  const { data, error } = await supabase
    .from("classes")
    .update({ current_state: nextState })
    .eq("id", activeClass.id)
    .select()
    .single();

  if (!error && data) {
    activeClass = data;
  }
  return nextState;
}

function broadcastEvent(event, payload = {}) {
  if (!realtimeChannel) return;
  realtimeChannel
    .send({
      type: "broadcast",
      event,
      payload: { ...payload, sent_at: Date.now() },
    })
    .catch(() => {});
}

async function teacherPickSpecificStudent(student) {
  if (!activeClass || !isTeacher() || !student || student.is_picked) return;
  const unpickedCount = roster.filter((s) => !s.is_picked).length;
  if (unpickedCount === 0) return;

  // Visual pop & SFX immediately on host
  animateBalloonPop($("teacherSky"), student.id, true);
  sfx.pop();

  const st = getClassState();
  const pickedAt = Date.now();
  const winnerObj = {
    student_id: student.id,
    user_id: student.user_id || null,
    name: student.display_name,
    picked_at: pickedAt,
  };
  const nextHistory = [
    {
      name: student.display_name,
      student_id: student.id,
      time: pickedAt,
      count: unpickedCount,
      mode: popMode,
    },
    ...(st.history || []),
  ].slice(0, 200);

  const nextState = {
    ...st,
    phase: "revealed",
    mode: popMode,
    winner: winnerObj,
    pick_challenge: st.challenge_enabled
      ? {
          stage: "pick",
          chosen_num: null,
          show_answer: false,
          timer_started_at: null,
        }
      : null,
    history: nextHistory,
  };

  // Mark local roster optimistically so UI feels instant
  student.is_picked = true;
  activeClass.current_state = nextState;

  // Broadcast immediately for zero-latency student sync
  broadcastEvent("pop_winner", {
    student_id: student.id,
    current_state: nextState,
  });

  // Authoritative writes to Postgres
  await Promise.all([
    supabase
      .from("class_students")
      .update({ is_picked: true })
      .eq("id", student.id)
      .eq("class_id", activeClass.id),
    supabase
      .from("classes")
      .update({ current_state: nextState, status: "active" })
      .eq("id", activeClass.id),
  ]);

  renderTeacherView(false);
  setTimeout(() => {
    syncRevealModalFromState(nextState, true);
  }, 380);
}

function startCountdownPop() {
  const unpicked = roster.filter((s) => !s.is_picked);
  if (unpicked.length === 0) return;
  if (unpicked.length === 1) {
    teacherPickSpecificStudent(unpicked[0]);
    return;
  }

  countdownRunning = true;
  countdownPaused = false;
  countdownPoppedIds.clear();
  if (soundOn) musicStart();
  renderTeacherView(false);
  broadcastEvent("countdown_status", { running: true, paused: false });
  scheduleNextCountdownPop(800);
}

function scheduleNextCountdownPop(delayMs) {
  clearTimeout(countdownTimer);
  countdownTimer = setTimeout(async () => {
    if (!countdownRunning || countdownPaused) return;
    const remaining = getVisibleUnpickedStudents();
    if (remaining.length === 0) {
      stopCountdownState();
      renderTeacherView(false);
      return;
    }

    const chosen = remaining[Math.floor(Math.random() * remaining.length)];

    if (remaining.length === 1) {
      // Last survivor! This student is the winner!
      stopCountdownState();
      await teacherPickSpecificStudent(chosen);
      return;
    }

    // Pop a non-winner balloon for dramatic countdown
    countdownPoppedIds.add(chosen.id);
    animateBalloonPop($("teacherSky"), chosen.id, false);
    sfx.pop();
    broadcastEvent("countdown_pop", { student_id: chosen.id });
    renderTeacherView(false);

    const nextLeft = getVisibleUnpickedStudents().length;
    scheduleNextCountdownPop(nextLeft === 1 ? 1600 : 650);
  }, delayMs);
}

function stopCountdownState() {
  clearTimeout(countdownTimer);
  countdownTimer = null;
  countdownRunning = false;
  countdownPaused = false;
  countdownPoppedIds.clear();
  if (!bgmEnabled) musicStop();
}

$("popRandomBtn").onclick = () => {
  const unpicked = roster.filter((s) => !s.is_picked);
  if (unpicked.length === 0) {
    toast("No unpicked students left — click Reset Pool first.", "warn");
    return;
  }
  if (popMode === "countdown" && unpicked.length > 1) {
    startCountdownPop();
  } else {
    const chosen = unpicked[Math.floor(Math.random() * unpicked.length)];
    teacherPickSpecificStudent(chosen);
  }
};

$("pauseBtn").onclick = () => {
  if (!countdownRunning) return;
  countdownPaused = !countdownPaused;
  if (countdownPaused) {
    clearTimeout(countdownTimer);
    musicStop();
  } else {
    if (soundOn) musicStart();
    scheduleNextCountdownPop(550);
  }
  broadcastEvent("countdown_status", { running: true, paused: countdownPaused });
  renderTeacherView(false);
};

async function resetPool() {
  if (!activeClass || !isTeacher()) return;
  stopCountdownState();
  closeRevealModal(false);

  const st = getClassState();
  const nextState = {
    ...st,
    phase: "idle",
    winner: null,
    pick_challenge: null,
  };

  roster.forEach((s) => { s.is_picked = false; });
  activeClass.current_state = nextState;

  await Promise.all([
    supabase.from("class_students").update({ is_picked: false }).eq("class_id", activeClass.id),
    supabase.from("classes").update({ current_state: nextState }).eq("id", activeClass.id),
  ]);

  broadcastEvent("pool_reset", { current_state: nextState });
  renderTeacherView(true);

  // Never play inflate sound if 0 students are in the class
  if (roster.length > 0) sfx.inflate();
  toast("Balloon pool reset for a new round!", "ok");
}

$("resetPoolBtn").onclick = resetPool;
$("allPickedResetBtn").onclick = resetPool;

$("copyCodeBtn").onclick = async () => {
  if (!activeClass) return;
  try {
    await navigator.clipboard.writeText(activeClass.code);
    $("copyCodeBtn").textContent = "Copied!";
    toast(`Copied Class Code ${activeClass.code}`, "ok");
    setTimeout(() => { $("copyCodeBtn").textContent = "Copy Code"; }, 1600);
  } catch {
    toast(`Class Code: ${activeClass.code}`);
  }
};

$("lockClassBtn").onclick = async () => {
  if (!activeClass || !isTeacher()) return;
  const nextLocked = !activeClass.is_locked;
  const { data, error } = await supabase
    .from("classes")
    .update({ is_locked: nextLocked })
    .eq("id", activeClass.id)
    .select()
    .single();
  if (error) {
    toast(error.message || "Could not update class lock.", "warn");
    return;
  }
  activeClass = data;
  broadcastEvent("class_meta", { is_locked: nextLocked });
  renderTeacherView(false);
  toast(nextLocked ? "Class locked — new students cannot join." : "Class unlocked — students can join.");
};

$("endClassBtn").onclick = async () => {
  if (!activeClass || !isTeacher()) return;
  if (!confirm(`End "${activeClass.name}" (${activeClass.code}) for everyone?`)) return;

  stopCountdownState();
  musicStop();
  const endedId = activeClass.id;
  broadcastEvent("class_ended", { class_id: endedId });

  await supabase.from("classes").update({ status: "ended" }).eq("id", endedId);
  saveActiveClassPointer("teacher", null);
  toast("Class ended.");
  await openTeacherLobby();
};

$("hostBackLobbyBtn").onclick = async () => {
  stopCountdownState();
  musicStop();
  await openTeacherLobby();
};

document.querySelectorAll(".mode-btn").forEach((btn) => {
  btn.onclick = async () => {
    if (countdownRunning) return;
    popMode = btn.dataset.mode;
    renderTeacherView(false);
    await persistClassState({ mode: popMode });
  };
});

$("challengeToggleBtn").onclick = async () => {
  if (countdownRunning) return;
  const st = getClassState();
  const nextVal = !st.challenge_enabled;
  await persistClassState({ challenge_enabled: nextVal });
  broadcastEvent("state_sync", { current_state: getClassState() });
  renderTeacherView(false);
};

$("bgmToggleBtn").onclick = () => {
  if (!isTeacher()) return;
  if (music.timer) {
    bgmEnabled = false;
    musicStop();
  } else {
    bgmEnabled = true;
    soundOn = true;
    syncMuteUI();
    musicStart();
  }
};

// Add Guest student (students without phones)
$("addGuestForm").onsubmit = async (e) => {
  e.preventDefault();
  $("guestError").textContent = "";
  if (!activeClass || !isTeacher()) return;
  const name = $("guestNameInput").value.trim();
  if (!name) {
    $("guestError").textContent = "Enter a name first.";
    return;
  }
  if (roster.length >= 60) {
    $("guestError").textContent = "Class limit (60) reached.";
    return;
  }
  $("addGuestBtn").disabled = true;
  const { data, error } = await supabase
    .from("class_students")
    .insert({
      class_id: activeClass.id,
      user_id: null,
      display_name: name,
      is_picked: false,
    })
    .select()
    .single();
  $("addGuestBtn").disabled = false;

  if (error) {
    $("guestError").textContent = error.message || "Could not add guest.";
    return;
  }
  $("guestNameInput").value = "";
  if (data && !roster.some((r) => r.id === data.id)) {
    roster.push(data);
  }
  renderTeacherView(false);
  sfx.inflate();
};

async function kickStudent(student) {
  if (!activeClass || !isTeacher()) return;
  if (!confirm(`Remove ${student.display_name} from the class?`)) return;

  // Broadcast kick immediately so student device exits instantaneously
  broadcastEvent("student_kicked", {
    student_id: student.id,
    user_id: student.user_id || null,
  });

  const { error } = await supabase
    .from("class_students")
    .delete()
    .eq("id", student.id)
    .eq("class_id", activeClass.id);

  if (error) {
    toast(error.message || "Could not remove student.", "warn");
    return;
  }
  roster = roster.filter((r) => r.id !== student.id);
  renderTeacherView(false);
  toast(`Removed ${student.display_name}.`);
}

/* ============================================================================
   Screen 3B-1 & 3B-2: Student Join & Mobile-First Live View
   ============================================================================ */

function openStudentJoinScreen(noticeText = "") {
  cleanupClassSession();
  const defaultName =
    profile?.full_name ||
    currentUser?.user_metadata?.full_name ||
    currentUser?.user_metadata?.name ||
    "";
  if (!$("joinNameInput").value.trim()) {
    $("joinNameInput").value = defaultName;
  }
  $("joinError").textContent = "";
  const notice = $("studentNotice");
  if (noticeText) {
    notice.textContent = noticeText;
    notice.classList.remove("hidden");
  } else {
    notice.textContent = "";
    notice.classList.add("hidden");
  }
  showScreen("student-join");
}

async function tryResumeStudentClass() {
  if (!supabase || !currentUser) return false;
  const savedClassId = readActiveClassPointer("student");

  const { data: memberships, error } = await supabase
    .from("class_students")
    .select("*")
    .eq("user_id", currentUser.id)
    .order("joined_at", { ascending: false });

  if (error) return false;
  const list = memberships || [];

  // Prefer the saved class id, otherwise most recent active membership
  const ordered = savedClassId
    ? [...list.filter((m) => m.class_id === savedClassId), ...list.filter((m) => m.class_id !== savedClassId)]
    : list;

  for (const m of ordered) {
    const { data: cls } = await supabase
      .from("classes")
      .select("*")
      .eq("id", m.class_id)
      .neq("status", "ended")
      .maybeSingle();

    if (cls) {
      await enterStudentClass(cls, m);
      return true;
    }
  }

  // If the student previously had an active class that ended or kicked them while away
  if (savedClassId) {
    saveActiveClassPointer("student", null);
    openStudentJoinScreen("Your previous class ended or you were removed. Enter a new code to join.");
    return true;
  }
  return false;
}

$("joinCodeInput").addEventListener("input", (e) => {
  const clean = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  if (e.target.value !== clean) e.target.value = clean;
});

$("studentJoinForm").onsubmit = async (e) => {
  e.preventDefault();
  $("joinError").textContent = "";
  const code = $("joinCodeInput").value.trim().toUpperCase();
  const displayName = $("joinNameInput").value.trim();

  if (code.length !== 6) {
    $("joinError").textContent = "Please enter the 6-character Class Code.";
    return;
  }
  if (!displayName) {
    $("joinError").textContent = "Please enter your display name.";
    return;
  }

  $("joinClassBtn").disabled = true;
  const { data, error } = await supabase.rpc("join_class_by_code", {
    p_code: code,
    p_display_name: displayName,
  });
  $("joinClassBtn").disabled = false;

  if (error) {
    $("joinError").textContent = error.message || "Unable to join class right now.";
    return;
  }
  if (!data?.ok) {
    $("joinError").textContent = data?.error || "Could not join class.";
    return;
  }

  $("joinCodeInput").value = "";
  toast(data.rejoined ? "Welcome back to class!" : "Joined class!", "ok");
  await enterStudentClass(data.class, data.membership);
};

async function enterStudentClass(cls, membership) {
  cleanupClassSession();
  musicStop(); // Guarantee BGM is silent on student devices
  activeClass = cls;
  myMembership = membership;
  saveActiveClassPointer("student", cls.id);

  const st = getClassState();
  lastCelebratedPickAt = st.winner?.picked_at || null;

  showScreen("student-live");
  await fetchRoster(cls.id);
  subscribeToClass(cls.id, "student");
  renderStudentView(true);

  if (st.phase === "revealed" || st.phase === "question") {
    syncStudentRevealOrFeed(st, false);
  }
}

function renderStudentView(forceRebuildSky = false) {
  if (!activeClass || !isStudent()) return;
  const st = getClassState();
  const visibleUnpicked = getVisibleUnpickedStudents();
  const me = roster.find((r) => r.user_id === currentUser?.id) || myMembership;
  const amPickedWinner =
    st.winner &&
    (st.phase === "revealed" || st.phase === "question") &&
    (st.winner.user_id === currentUser?.id || (me && st.winner.student_id === me.id));

  $("studentClassName").textContent = activeClass.name || "Pop Picker Class";
  $("studentClassCode").textContent = activeClass.code;
  $("studentCounts").textContent = `${visibleUnpicked.length} ${visibleUnpicked.length === 1 ? "balloon" : "balloons"} left`;

  const banner = $("studentStatusBanner");
  banner.classList.remove("picked-me", "done-turn");

  if (amPickedWinner) {
    banner.classList.add("picked-me");
    $("studentStatusIcon").textContent = "🎉";
    $("studentStatusTitle").textContent = "YOU WERE PICKED!";
    $("studentStatusSub").textContent =
      st.pick_challenge && !st.pick_challenge.chosen_num
        ? "Tap a number (1, 2, or 3) to reveal your question!"
        : "It's your turn in the spotlight!";
  } else if (countdownRunning) {
    $("studentStatusIcon").textContent = "💥";
    $("studentStatusTitle").textContent = "Balloons are popping!";
    $("studentStatusSub").textContent = "Watch closely — the last balloon standing gets picked!";
  } else if (me?.is_picked) {
    banner.classList.add("done-turn");
    $("studentStatusIcon").textContent = "✅";
    $("studentStatusTitle").textContent = "You've already had a turn!";
    $("studentStatusSub").textContent =
      visibleUnpicked.length === 0
        ? "Everyone has gone — waiting for teacher to reset the pool."
        : "Sit tight while the teacher picks classmates.";
  } else {
    $("studentStatusIcon").textContent = "🎈";
    $("studentStatusTitle").textContent = `You're in, ${me?.display_name || "Student"}!`;
    $("studentStatusSub").textContent = "Waiting for teacher to pop a balloon...";
  }

  // Live update card for other students' turns or last winner
  const updateCard = $("studentLiveUpdateCard");
  if (st.winner && !amPickedWinner) {
    updateCard.classList.remove("hidden");
    $("studentUpdateLabel").textContent =
      st.phase === "revealed" || st.phase === "question"
        ? "🎉 Picked Right Now"
        : "Last Picked";
    $("studentUpdateWinner").textContent = st.winner.name;

    const syncedCh = $("studentSyncedChallenge");
    if (st.pick_challenge && st.pick_challenge.chosen_num && (st.phase === "question" || st.phase === "revealed")) {
      const qIdx = st.pick_challenge.chosen_num - 1;
      const item = st.questions[qIdx] || { q: "", a: "" };
      syncedCh.classList.remove("hidden");
      $("studentSyncedBadge").textContent = `Picked Number ${st.pick_challenge.chosen_num}`;
      $("studentSyncedQuestion").textContent = item.q;
      const showAns = !!st.pick_challenge.show_answer && !!item.a;
      $("studentSyncedAnswer").classList.toggle("hidden", !showAns);
      $("studentSyncedAnswerText").textContent = item.a || "";
      startSyncedTimer(
        st.question_seconds,
        st.pick_challenge.timer_started_at,
        $("studentSyncedTimerWrap"),
        $("studentSyncedTimerFill"),
        $("studentSyncedTimerText")
      );
    } else if (st.pick_challenge && st.phase === "revealed") {
      syncedCh.classList.remove("hidden");
      $("studentSyncedBadge").textContent = "3-Question Challenge";
      $("studentSyncedQuestion").textContent = `${st.winner.name} is picking a number (1, 2, or 3)...`;
      $("studentSyncedTimerWrap").classList.add("hidden");
      $("studentSyncedAnswer").classList.add("hidden");
    } else {
      syncedCh.classList.add("hidden");
    }
  } else {
    updateCard.classList.add("hidden");
  }

  syncSkyBalloons($("studentSky"), visibleUnpicked, {
    interactive: false,
    forceRebuild: forceRebuildSky,
  });
}

function syncStudentRevealOrFeed(st, triggerChime) {
  if (!isStudent()) return;
  const me = roster.find((r) => r.user_id === currentUser?.id) || myMembership;
  const amPickedWinner =
    st.winner &&
    (st.phase === "revealed" || st.phase === "question") &&
    (st.winner.user_id === currentUser?.id || (me && st.winner.student_id === me.id));

  if (amPickedWinner) {
    const isFreshPick = triggerChime && st.winner.picked_at && st.winner.picked_at !== lastCelebratedPickAt;
    if (isFreshPick) {
      lastCelebratedPickAt = st.winner.picked_at;
      sfx.studentPickedChime();
      if (typeof navigator.vibrate === "function") {
        try { navigator.vibrate([140, 60, 220]); } catch {}
      }
    }
    syncRevealModalFromState(st, isFreshPick);
  } else {
    closeRevealModal(false);
    if (triggerChime && st.winner?.picked_at && st.winner.picked_at !== lastCelebratedPickAt) {
      lastCelebratedPickAt = st.winner.picked_at;
      toast(`🎉 ${st.winner.name} was picked!`, "ok");
    }
  }
}

$("leaveClassBtn").onclick = async () => {
  if (!activeClass || !isStudent()) return;
  if (!confirm("Leave this class?")) return;
  const classId = activeClass.id;
  saveActiveClassPointer("student", null);
  await supabase
    .from("class_students")
    .delete()
    .eq("class_id", classId)
    .eq("user_id", currentUser.id);
  openStudentJoinScreen("You left the class.");
};

/* ============================================================================
   Winner Reveal & 3-Question Challenge Modal (Synced Teacher + Picked Student)
   ============================================================================ */

function syncRevealModalFromState(st, withEffects = false) {
  if (!st?.winner) {
    closeRevealModal(false);
    return;
  }

  const me = roster.find((r) => r.user_id === currentUser?.id) || myMembership;
  const amWinner =
    isStudent() &&
    (st.winner.user_id === currentUser?.id || (me && st.winner.student_id === me.id));

  // Only open the full-screen modal for the Teacher OR the specifically picked Student
  if (!isTeacher() && !amWinner) {
    closeRevealModal(false);
    return;
  }

  const box = $("revealModal").querySelector(".reveal-box");
  box.classList.toggle("is-you", amWinner);

  $("revealCheer").textContent = amWinner ? "🎉 YOU WERE PICKED! 🎉" : "🎉 Selected Student 🎉";
  $("revealWinner").textContent = st.winner.name;
  $("revealSubtitle").textContent = amWinner
    ? "It's your turn! Get ready to shine!"
    : "Congratulations! You have been selected!";

  const pickStage = $("challengePickStage");
  const qStage = $("challengeQuestionStage");
  const showAnsBtn = $("showAnswerBtn");
  const closeBtn = $("closeRevealBtn");

  const ch = st.pick_challenge;
  if (ch && !ch.chosen_num) {
    // Stage A: Pick 1, 2, or 3
    pickStage.classList.remove("hidden");
    qStage.classList.add("hidden");
    showAnsBtn.classList.add("hidden");
    $("challengePickPrompt").textContent = amWinner
      ? "Tap a number to reveal your question!"
      : `${st.winner.name} (or Teacher) — pick a number!`;
    $("challengePickHint").textContent =
      "Your choice is final and syncs to everyone's screen!";

    document.querySelectorAll(".num-card").forEach((b) => {
      b.disabled = false;
      b.classList.remove("chosen", "dim");
    });
  } else if (ch && ch.chosen_num) {
    // Stage B: Question revealed
    pickStage.classList.add("hidden");
    qStage.classList.remove("hidden");

    const item = st.questions[ch.chosen_num - 1] || { q: "(No question set)", a: "" };
    $("qNum").textContent = String(ch.chosen_num);
    $("qText").textContent = item.q;
    $("answerText").textContent = item.a || "";

    const ansVisible = !!ch.show_answer && !!item.a;
    $("answerBox").classList.toggle("hidden", !ansVisible);
    showAnsBtn.classList.toggle("hidden", !(isTeacher() && item.a && !ansVisible));

    startSyncedTimer(
      st.question_seconds,
      ch.timer_started_at,
      $("timerWrap"),
      $("timerFill"),
      $("timerText")
    );
  } else {
    // Challenge disabled: simple celebration
    pickStage.classList.add("hidden");
    qStage.classList.add("hidden");
    showAnsBtn.classList.add("hidden");
  }

  closeBtn.textContent = isTeacher() ? "Back to Classroom" : "Hide Banner";
  $("revealModal").classList.remove("hidden");

  if (withEffects) {
    launchConfetti();
    if (isTeacher()) {
      if (!bgmEnabled) musicStop();
      sfx.win();
    }
  }
}

function closeRevealModal(broadcastTeacherClose = false) {
  $("revealModal").classList.add("hidden");
  $("confetti").innerHTML = "";
  clearInterval(questionTimerInterval);
  questionTimerInterval = null;

  if (broadcastTeacherClose && isTeacher() && activeClass) {
    const st = getClassState();
    if (st.phase === "revealed" || st.phase === "question") {
      persistClassState({ phase: "idle" }).then((nextState) => {
        broadcastEvent("state_sync", { current_state: nextState });
      });
    }
  }
}

function launchConfetti() {
  const box = $("confetti");
  box.innerHTML = "";
  for (let i = 0; i < 80; i++) {
    const c = document.createElement("i");
    c.style.left = `${Math.random() * 100}%`;
    c.style.background = COLORS[i % COLORS.length];
    c.style.setProperty("--dx", `${Math.random() * 160 - 80}px`);
    c.style.setProperty("--spin", `${Math.random() * 720 - 360}deg`);
    c.style.animationDuration = `${2.2 + Math.random() * 2.0}s`;
    c.style.animationDelay = `${Math.random() * 0.6}s`;
    box.append(c);
  }
}

function startSyncedTimer(totalSeconds, startedAtMs, wrapEl, fillEl, textEl) {
  clearInterval(questionTimerInterval);
  if (!totalSeconds || totalSeconds <= 0 || !startedAtMs) {
    wrapEl.classList.add("hidden");
    return;
  }
  wrapEl.classList.remove("hidden");
  const paint = () => {
    const elapsedSec = Math.max(0, (Date.now() - Number(startedAtMs)) / 1000);
    const left = Math.max(0, Math.ceil(totalSeconds - elapsedSec));
    const pct = Math.max(0, Math.min(100, ((totalSeconds - elapsedSec) / totalSeconds) * 100));
    fillEl.style.width = `${pct}%`;
    textEl.textContent = left > 0 ? `${left}s` : "Time's up!";
    if (left <= 0) clearInterval(questionTimerInterval);
  };
  paint();
  questionTimerInterval = setInterval(paint, 300);
}

// Choosing challenge number 1, 2, or 3 (works for BOTH Teacher and Picked Student!)
document.querySelectorAll(".num-card").forEach((btn) => {
  btn.onclick = async () => {
    if (!activeClass) return;
    const num = Number(btn.dataset.n);

    // Visual selection lock immediately
    document.querySelectorAll(".num-card").forEach((b) => {
      b.disabled = true;
      b.classList.toggle("chosen", b === btn);
      b.classList.toggle("dim", b !== btn);
    });
    if (isTeacher()) sfx.chime();

    const { data, error } = await supabase.rpc("choose_challenge_number", {
      p_class_id: activeClass.id,
      p_num: num,
    });

    if (error || !data?.ok) {
      toast(error?.message || data?.error || "Could not pick number.", "warn");
      syncRevealModalFromState(getClassState(), false);
      return;
    }

    activeClass.current_state = data.current_state;
    broadcastEvent("challenge_pick", { current_state: data.current_state });

    setTimeout(() => {
      syncRevealModalFromState(getClassState(), false);
      if (isStudent()) renderStudentView(false);
    }, 550);
  };
});

$("showAnswerBtn").onclick = async () => {
  if (!isTeacher() || !activeClass) return;
  const st = getClassState();
  if (!st.pick_challenge) return;
  const nextCh = { ...st.pick_challenge, show_answer: true };
  const nextState = await persistClassState({ pick_challenge: nextCh });
  broadcastEvent("state_sync", { current_state: nextState });
  syncRevealModalFromState(nextState, false);
};

$("closeRevealBtn").onclick = () => {
  closeRevealModal(isTeacher());
};

/* ============================================================================
   Supabase Realtime Subscriptions (Postgres Changes + Broadcast)
   ============================================================================ */

function setConnStatus(connected) {
  const text = connected ? "● Live" : "○ Reconnecting...";
  [$("hostConnStatus"), $("studentConnStatus")].forEach((el) => {
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("offline", !connected);
  });
}

function subscribeToClass(classId, role) {
  unsubscribeRealtime();
  setConnStatus(false);

  realtimeChannel = supabase
    .channel(`class:${classId}`, {
      config: { broadcast: { self: false } },
    })
    // 1. Live Postgres changes on class_students (joins, kicks, leaves, is_picked)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "class_students",
        filter: `class_id=eq.${classId}`,
      },
      async (payload) => {
        if (!activeClass || activeClass.id !== classId) return;

        // If this student was kicked/deleted via DB change
        if (
          role === "student" &&
          payload.eventType === "DELETE" &&
          payload.old?.user_id === currentUser?.id
        ) {
          saveActiveClassPointer("student", null);
          openStudentJoinScreen("You were removed from the class by the teacher.");
          return;
        }

        await fetchRoster(classId);
        if (role === "teacher") {
          renderTeacherView(false);
        } else {
          if (!myMembership) {
            saveActiveClassPointer("student", null);
            openStudentJoinScreen("You were removed from the class by the teacher.");
            return;
          }
          renderStudentView(false);
        }
      }
    )
    // 2. Live Postgres changes on classes (status, lock, authoritative current_state)
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "classes",
        filter: `id=eq.${classId}`,
      },
      (payload) => {
        if (!activeClass || activeClass.id !== classId) return;
        const updated = payload.new;
        if (!updated) return;

        if (role === "student" && updated.status === "ended") {
          saveActiveClassPointer("student", null);
          openStudentJoinScreen("The teacher has ended this class. Thanks for playing!");
          return;
        }

        activeClass = updated;
        const st = getClassState();
        if (role === "teacher") {
          renderTeacherView(false);
          if (st.phase === "question" || st.phase === "revealed") {
            syncRevealModalFromState(st, false);
          }
        } else {
          renderStudentView(false);
          syncStudentRevealOrFeed(st, true);
        }
      }
    )
    // 3. Low-latency Broadcast events for instant visual sync
    .on("broadcast", { event: "countdown_status" }, ({ payload }) => {
      if (role !== "student") return;
      countdownRunning = !!payload?.running;
      countdownPaused = !!payload?.paused;
      if (!countdownRunning) countdownPoppedIds.clear();
      renderStudentView(false);
    })
    .on("broadcast", { event: "countdown_pop" }, ({ payload }) => {
      if (role !== "student" || !payload?.student_id) return;
      countdownRunning = true;
      countdownPoppedIds.add(payload.student_id);
      animateBalloonPop($("studentSky"), payload.student_id, false);
      renderStudentView(false);
    })
    .on("broadcast", { event: "pop_winner" }, ({ payload }) => {
      if (role !== "student" || !payload?.current_state) return;
      countdownRunning = false;
      countdownPoppedIds.clear();
      if (payload.student_id) {
        animateBalloonPop($("studentSky"), payload.student_id, true);
        const target = roster.find((r) => r.id === payload.student_id);
        if (target) target.is_picked = true;
      }
      if (activeClass) activeClass.current_state = payload.current_state;
      renderStudentView(false);
      setTimeout(() => {
        syncStudentRevealOrFeed(getClassState(), true);
      }, 320);
    })
    .on("broadcast", { event: "challenge_pick" }, ({ payload }) => {
      if (!payload?.current_state || !activeClass) return;
      activeClass.current_state = payload.current_state;
      const st = getClassState();
      if (role === "teacher") {
        sfx.chime();
        syncRevealModalFromState(st, false);
      } else {
        renderStudentView(false);
        syncStudentRevealOrFeed(st, false);
      }
    })
    .on("broadcast", { event: "state_sync" }, ({ payload }) => {
      if (!payload?.current_state || !activeClass) return;
      activeClass.current_state = payload.current_state;
      const st = getClassState();
      if (role === "teacher") {
        renderTeacherView(false);
      } else {
        renderStudentView(false);
        if (st.phase === "idle") closeRevealModal(false);
        else syncStudentRevealOrFeed(st, false);
      }
    })
    .on("broadcast", { event: "pool_reset" }, ({ payload }) => {
      if (role !== "student") return;
      countdownRunning = false;
      countdownPoppedIds.clear();
      roster.forEach((s) => { s.is_picked = false; });
      if (payload?.current_state && activeClass) {
        activeClass.current_state = payload.current_state;
      }
      closeRevealModal(false);
      renderStudentView(true);
      toast("Teacher reset the balloon pool — new round!", "ok");
    })
    .on("broadcast", { event: "student_kicked" }, ({ payload }) => {
      if (role !== "student") return;
      if (
        (payload?.user_id && payload.user_id === currentUser?.id) ||
        (payload?.student_id && myMembership && payload.student_id === myMembership.id)
      ) {
        saveActiveClassPointer("student", null);
        openStudentJoinScreen("You were removed from the class by the teacher.");
      }
    })
    .on("broadcast", { event: "class_ended" }, () => {
      if (role !== "student") return;
      saveActiveClassPointer("student", null);
      openStudentJoinScreen("The teacher has ended this class. Thanks for playing!");
    })
    .subscribe((status) => {
      setConnStatus(status === "SUBSCRIBED");
    });
}

function unsubscribeRealtime() {
  if (realtimeChannel && supabase) {
    supabase.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
}

function cleanupClassSession() {
  stopCountdownState();
  musicStop();
  unsubscribeRealtime();
  closeRevealModal(false);
  activeClass = null;
  roster = [];
  myMembership = null;
  lastCelebratedPickAt = null;
}

/* ============================================================================
   Teacher Modals: Question Management, History, Audio Settings
   ============================================================================ */

function getQFields() {
  return [1, 2, 3].map((n) => ({
    q: $("q" + n).value.trim(),
    a: $("a" + n).value.trim(),
  }));
}

function setQMsg(msg, ok = false) {
  $("qMsg").textContent = msg;
  $("qMsg").classList.toggle("ok", ok);
}

function openQuestionsModal(target = "class") {
  questionEditorTarget = target;
  const source =
    target === "class" && activeClass
      ? { items: getClassState().questions, seconds: getClassState().question_seconds }
      : loadDefaultQuestions();

  source.items.forEach((item, i) => {
    $("q" + (i + 1)).value = item.q || "";
    $("a" + (i + 1)).value = item.a || "";
  });
  $("qSeconds").value = String(source.seconds);
  setQMsg("");
  $("qPreview").classList.add("hidden");
  $("questionsModal").classList.remove("hidden");
}

function renderQPreview() {
  const box = $("qPreview");
  box.innerHTML = "";
  box.classList.remove("hidden");
  getQFields().forEach((item, i) => {
    const d = document.createElement("div");
    d.className = "q-prev-item" + (item.q ? "" : " empty");
    const h = document.createElement("strong");
    h.textContent = `Number ${i + 1}`;
    const t = document.createElement("span");
    t.textContent = item.q || "(empty: add a question)";
    d.append(h, t);
    if (item.a) {
      const a = document.createElement("small");
      a.textContent = `Answer: ${item.a}`;
      d.append(a);
    }
    box.append(d);
  });
}

$("hostManageQBtn").onclick = () => openQuestionsModal("class");
$("qPreviewBtn").onclick = renderQPreview;
$("qCloseBtn").onclick = () => $("questionsModal").classList.add("hidden");
$("qSaveBtn").onclick = async () => {
  const fields = getQFields();
  const emptyIdx = fields.findIndex((x) => !x.q);
  if (emptyIdx > -1) {
    setQMsg(`Number ${emptyIdx + 1} needs a question before saving.`, false);
    return;
  }
  const seconds = Math.max(0, Math.min(300, Math.floor(Number($("qSeconds").value) || 0)));
  $("qSeconds").value = String(seconds);

  saveDefaultQuestions(fields, seconds);
  if (questionEditorTarget === "class" && activeClass && isTeacher()) {
    const nextState = await persistClassState({ questions: fields, question_seconds: seconds });
    broadcastEvent("state_sync", { current_state: nextState });
  }
  setQMsg("Saved! All 3 questions are live.", true);
  renderQPreview();
};

/* History Modal (Teacher Only) */
function renderHistoryModal() {
  const ul = $("historyList");
  ul.innerHTML = "";
  const items = getClassState().history || [];
  $("noHistory").classList.toggle("hidden", items.length > 0);
  $("clearHistoryBtn").classList.toggle("hidden", items.length === 0);

  items.forEach((h) => {
    const li = document.createElement("li");
    li.className = "hist-item";
    const strong = document.createElement("strong");
    strong.textContent = h.name;
    const small = document.createElement("small");
    small.textContent = `${new Date(h.time).toLocaleString()} • ${h.count} ready • ${
      h.mode === "countdown" ? "Countdown Pop" : "Quick Pop"
    }`;
    li.append(strong, small);
    ul.append(li);
  });
}

$("hostHistoryBtn").onclick = () => {
  renderHistoryModal();
  $("historyModal").classList.remove("hidden");
};
$("historyCloseBtn").onclick = () => $("historyModal").classList.add("hidden");
$("clearHistoryBtn").onclick = async () => {
  if (!activeClass || !isTeacher()) return;
  if (!confirm("Clear selection history for this class?")) return;
  await persistClassState({ history: [] });
  renderHistoryModal();
};

/* Audio Settings & Mute (Teacher Only) */
function syncMuteUI() {
  $("soundToggle").textContent = soundOn ? "🔊" : "🔇";
  $("soundToggle").setAttribute("aria-pressed", String(soundOn));
  $("muteBtn").textContent = soundOn ? "Mute all sounds" : "Unmute all sounds";
}

$("soundToggle").onclick = () => {
  soundOn = !soundOn;
  syncMuteUI();
  if (!soundOn) musicStop();
  else if (bgmEnabled || countdownRunning) musicStart();
};
$("muteBtn").onclick = () => $("soundToggle").click();
$("settingsBtn").onclick = () => $("settingsModal").classList.remove("hidden");
$("settingsClose").onclick = () => $("settingsModal").classList.add("hidden");

$("musicVol").value = String(Math.round(vol.music * 100));
$("sfxVol").value = String(Math.round(vol.sfx * 100));
$("musicVol").oninput = (e) => {
  vol.music = Number(e.target.value) / 100;
  applyVol();
};
$("sfxVol").oninput = (e) => {
  vol.sfx = Number(e.target.value) / 100;
  applyVol();
};
$("sfxVol").onchange = () => sfx.pop();

// Subtle click SFX on Teacher screens only
document.addEventListener("click", (e) => {
  if (isTeacher() && e.target.closest("button") && !e.target.closest(".balloon")) {
    sfx.click();
  }
});

// Resize listener ONLY repositions existing balloons — NEVER reshuffles or recolors!
window.addEventListener("resize", () => {
  if ($("screen-teacher-game").classList.contains("active")) {
    layoutSky($("teacherSky"));
  }
  if ($("screen-student-live").classList.contains("active")) {
    layoutSky($("studentSky"));
  }
});

/* ============================================================================
   Bootstrap / Session Auto-Restore
   ============================================================================ */
async function init() {
  syncMuteUI();

  if (!IS_SUPABASE_CONFIGURED || !supabase) {
    // Keep Login screen and "Continue with Google" button fully visible with zero errors
    showScreen("login");
    return;
  }

  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") {
      handleSignedOut();
    } else if (event === "SIGNED_IN" && session?.user && (!currentUser || currentUser.id !== session.user.id)) {
      handleSignedIn(session);
    }
  });

  const { data, error } = await supabase.auth.getSession();
  if (error) {
    $("loginError").textContent = error.message;
    showScreen("login");
    return;
  }
  if (data?.session) {
    await handleSignedIn(data.session);
  } else {
    showScreen("login");
  }
}

init();
