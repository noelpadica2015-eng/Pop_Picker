/* Pop Picker – game logic
   Google sign-in uses Supabase Auth (no custom database tables needed);
   classes, questions, and history are saved locally per user in localStorage. */

import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const SUPABASE_URL = "https://nijsdlcuufnlxhmjrmsq.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_994EiMgUvh_z8a-4Nzoxlg_NLhcV7e7";
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

const COLORS = ["#4db3f0", "#ffd23f", "#ff6b5e", "#5fd8a8", "#b891f2", "#ff9f5a"];
const KEY_USER = "pp_user";
const KEY_CLASSES = "pp_classes_";

const $ = (id) => document.getElementById(id);
const screens = ["login", "classes", "setup", "game", "history", "questions", "pick"];

let user = null;          // email string or "guest"
let classes = [];         // [{id, name, students: []}]
let current = null;       // class being played or edited
let remaining = [];       // names still in the sky
let editingId = null;
let soundOn = true;
let selectedName = null;  // set only when the LAST balloon is popped
let mode = "manual";      // "manual" or "auto"
let phase = "ready";      // ready | playing | paused | done
let autoTimer = null;
let roundTotal = 0;       // balloons in the current round (= active participants at round start)
const session = { completed: [] };   // names that already finished a turn in this session
const sessionMem = {};
let challenge = false;    // "Pick a Number, Answer a Question" switched on for the round
let chosenNum = null, qTimer = null, qSeconds = 30, qReturn = "classes";
const DEFAULT_QUESTIONS = [ // sample questions: the instructor can replace them
  { q: "What is the importance of teamwork?", a: "" },
  { q: "Explain what technology means in your own words.", a: "" },
  { q: "What is one lesson you learned from today's discussion?", a: "" },
];
let questions = DEFAULT_QUESTIONS.map((x) => ({ ...x }));
const balloonMeta = new Map(); // stable color/order/drift per balloon across resizes
let picks = [];           // selection history
const vol = (() => {
  try { return Object.assign({ music: 0.7, sfx: 0.8 }, JSON.parse(localStorage.getItem("pp_vol"))); }
  catch (e) { return { music: 0.7, sfx: 0.8 }; }
})();

/* ---------- storage ---------- */
function load() {
  try { classes = JSON.parse(localStorage.getItem(KEY_CLASSES + user)) || []; }
  catch (e) { classes = []; }
}
function save() {
  try { localStorage.setItem(KEY_CLASSES + user, JSON.stringify(classes)); } catch (e) {}
}

/* ---------- navigation ---------- */
function show(name) {
  screens.forEach((s) => $("screen-" + s).classList.toggle("active", s === name));
  window.scrollTo(0, 0);
}

/* ---------- sound (Web Audio, no files needed) ---------- */
let ctx;
function audio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}
let sfxBus;
function bus() {
  const a = audio();
  if (!sfxBus) { sfxBus = a.createGain(); sfxBus.connect(a.destination); }
  sfxBus.gain.value = vol.sfx;
  return sfxBus;
}
function tone(freq, start, dur, type = "sine", vol = 0.15, slideTo) {
  if (!soundOn) return;
  const a = audio(), t = a.currentTime + start;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(bus());
  o.start(t); o.stop(t + dur);
}
function noise(dur, vol = 0.3) {
  if (!soundOn) return;
  const a = audio();
  const buf = a.createBuffer(1, a.sampleRate * dur, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const s = a.createBufferSource(), g = a.createGain();
  s.buffer = buf; g.gain.value = vol;
  s.connect(g).connect(bus()); s.start();
}
const sfx = {
  click: () => tone(700, 0, 0.05, "triangle", 0.1, 500),
  win: () => {
    [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.12, 0.35, "triangle", 0.18));
    tone(1568, 0.7, 0.9, "sine", 0.15); tone(1047, 0.7, 0.9, "sine", 0.12);
  },
  inflate: () => tone(200, 0, 0.6, "sawtooth", 0.06, 700),
  pop: () => { noise(0.12, 0.4); tone(300, 0, 0.08, "square", 0.1, 80); },
  chime: () => { tone(784, 0.1, 0.4); tone(1047, 0.25, 0.5); tone(1319, 0.4, 0.6); },
};

/* ---------- background music (original loop, built live with Web Audio) ----------
   Upbeat A-minor groove: kick, hi-hat, bass and a bouncing arpeggio.
   The tempo speeds up as balloons run out, and a tense beep joins in on the last one. */
const ROOTS  = [110, 110, 87.31, 98];                       // A, A, F, G
const CHORDS = [[440, 523.25, 659.25], [440, 523.25, 659.25],
                [349.23, 440, 523.25], [392, 493.88, 587.33]];
const music = { timer: null, gain: null, step: 0, nextTime: 0, hatBuf: null };

function musicBpm() {
  const total = roundTotal;
  const progress = 1 - remaining.length / Math.max(total, 1);   // 0 at start, ~1 at the end
  return 118 + progress * 52;                                   // 118 -> ~170 BPM
}

function mtone(freq, t, dur, type, vol) {
  const a = audio(), o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(music.gain);
  o.start(t); o.stop(t + dur + 0.02);
}
function mkick(t) {
  const a = audio(), o = a.createOscillator(), g = a.createGain();
  o.frequency.setValueAtTime(150, t);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.14);
  g.gain.setValueAtTime(0.5, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
  o.connect(g).connect(music.gain);
  o.start(t); o.stop(t + 0.18);
}
function mhat(t) {
  const a = audio();
  if (!music.hatBuf) {
    music.hatBuf = a.createBuffer(1, Math.floor(a.sampleRate * 0.04), a.sampleRate);
    const d = music.hatBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  }
  const s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
  s.buffer = music.hatBuf; f.type = "highpass"; f.frequency.value = 7000; g.gain.value = 0.12;
  s.connect(f).connect(g).connect(music.gain);
  s.start(t);
}

function playStep(s, t) {
  const bar = Math.floor(s / 16), i = s % 16;
  const root = ROOTS[bar], chord = CHORDS[bar];
  if (i % 4 === 0) mkick(t);
  if (i % 2 === 1) mhat(t);
  if (i % 2 === 0) mtone(root * (i % 8 === 6 ? 2 : 1), t, 0.14, "sawtooth", 0.07);
  mtone(chord[[0, 1, 2, 1][i % 4]] * (i >= 8 ? 2 : 1), t, 0.09, "square", 0.035);
  if (remaining.length <= 1 && i % 4 === 2) mtone(1568, t, 0.08, "triangle", 0.07);  // last-balloon tension
}

function musicTick() {
  const a = audio();
  while (music.nextTime < a.currentTime + 0.12) {
    playStep(music.step, music.nextTime);
    music.nextTime += 60 / musicBpm() / 4;      // one 16th note
    music.step = (music.step + 1) % 64;
  }
}

function musicStart() {
  if (!soundOn || music.timer) return;
  const a = audio();
  if (a.state === "suspended") a.resume();
  music.gain = a.createGain();
  music.gain.gain.value = 0.6 * vol.music;
  music.gain.connect(a.destination);
  music.step = 0;
  music.nextTime = a.currentTime + 0.1;
  music.timer = setInterval(musicTick, 25);
}

function musicStop() {
  if (!music.timer) return;
  clearInterval(music.timer);
  music.timer = null;
  const g = music.gain;
  g.gain.setTargetAtTime(0, audio().currentTime, 0.1);   // quick fade out
  setTimeout(() => g.disconnect(), 700);
}

$("soundToggle").onclick = () => {
  soundOn = !soundOn;
  $("soundToggle").textContent = soundOn ? "🔊" : "🔇";
  $("soundToggle").setAttribute("aria-pressed", soundOn);
  $("muteBtn").textContent = soundOn ? "Mute all sounds" : "Unmute all sounds";
  if (!soundOn) musicStop();
  else if (phase === "playing") musicStart();
};

/* ---------- 1. login (Google OAuth + Guest) ---------- */
function signIn(name) {
  user = name;
  try { localStorage.setItem(KEY_USER, user); } catch (e) {}
  $("googleSignInBtn").disabled = false;
  $("loginError").textContent = "";
  load();
  loadPicks();
  loadQuestions();
  renderClasses();
  show("classes");
}

$("googleSignInBtn").onclick = async () => {
  $("loginError").textContent = "";
  $("googleSignInBtn").disabled = true;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: window.location.origin + window.location.pathname },
  });
  if (error) {
    $("loginError").textContent = error.message || "Could not start Google sign-in.";
    $("googleSignInBtn").disabled = false;
  }
};

$("guestBtn").onclick = () => signIn("guest");

$("signOutBtn").onclick = async () => {
  try { localStorage.removeItem(KEY_USER); } catch (e) {}
  user = null;
  $("googleSignInBtn").disabled = false;
  try { await supabase.auth.signOut(); } catch (e) {}
  show("login");
};

/* ---------- 2. class list ---------- */
function renderClasses() {
  const list = $("classList");
  list.innerHTML = "";
  $("noClasses").classList.toggle("hidden", classes.length > 0);
  classes.forEach((c) => {
    const li = document.createElement("li");
    li.className = "class-item";

    const open = document.createElement("button");
    open.className = "class-open";
    open.innerHTML = "";
    open.append(c.name);
    const small = document.createElement("small");
    small.textContent = c.students.length + " students";
    open.append(small);
    open.onclick = () => startGame(c);

    const del = document.createElement("button");
    del.className = "class-del";
    del.textContent = "🗑";
    del.setAttribute("aria-label", "Delete " + c.name);
    del.onclick = () => {
      if (confirm("Delete " + c.name + "?")) {
        classes = classes.filter((x) => x.id !== c.id);
        save(); renderClasses();
      }
    };

    li.append(open, del);
    list.append(li);
  });
}

$("newClassBtn").onclick = () => openSetup(null);

/* ---------- 3. setup ---------- */
let draft = [];   // participant names being edited
const isDup = (v, skip) => draft.some((x, i) => i !== skip && x.toLowerCase() === v.toLowerCase());
const setupMsg = (m) => { $("setupError").textContent = m; };

function openSetup(cls) {
  editingId = cls ? cls.id : null;
  draft = cls ? [...cls.students] : [];
  $("setupTitle").textContent = cls ? "Edit class" : "New class";
  $("className").value = cls ? cls.name : "";
  $("nameInput").value = "";
  setupMsg("");
  renderDraft();
  show("setup");
}

function renderDraft() {
  const ul = $("nameList");
  ul.innerHTML = "";
  $("count").textContent = draft.length + (draft.length === 1 ? " participant" : " participants");
  draft.forEach((n, i) => {
    const li = document.createElement("li");
    li.className = "name-item";
    const inp = document.createElement("input");
    inp.type = "text"; inp.value = n; inp.maxLength = 40;
    inp.setAttribute("aria-label", "Participant " + (i + 1));
    inp.onchange = () => {                      // edit a name
      const v = inp.value.trim();
      if (!v) { setupMsg("A name can't be empty."); inp.value = draft[i]; return; }
      if (isDup(v, i)) { setupMsg(v + " is already on the list."); inp.value = draft[i]; return; }
      draft[i] = v; inp.value = v; setupMsg("");
    };
    inp.onkeydown = (e) => { if (e.key === "Enter") inp.blur(); };
    const del = document.createElement("button");
    del.className = "name-del"; del.textContent = "✕";
    del.setAttribute("aria-label", "Remove " + n);
    del.onclick = () => { draft.splice(i, 1); setupMsg(""); renderDraft(); };
    li.append(inp, del);
    ul.append(li);
  });
}

function addNames() {
  const parts = $("nameInput").value.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) { setupMsg("Type a name first."); return; }
  let msg = "";
  parts.forEach((p) => {
    if (isDup(p, -1)) msg = "Skipped duplicate: " + p + ".";
    else if (draft.length >= 40) msg = "The limit is 40 participants.";
    else draft.push(p);
  });
  setupMsg(msg);
  $("nameInput").value = "";
  renderDraft();
  $("nameInput").focus();
}
$("addNameBtn").onclick = addNames;
$("nameInput").onkeydown = (e) => { if (e.key === "Enter") addNames(); };

$("setupBack").onclick = () => show(current && editingId ? "game" : "classes");

$("inflateBtn").onclick = () => {
  const name = $("className").value.trim() || "My class";
  if (draft.length < 2) { setupMsg("Add at least two participants."); return; }
  let cls = classes.find((c) => c.id === editingId);
  if (cls) { cls.name = name; cls.students = [...draft]; }
  else { cls = { id: Date.now(), name, students: [...draft] }; classes.push(cls); }
  save();
  startGame(cls, true);
};

/* ---------- 4. balloon game ---------- */
function initBalloonMeta(names) {
  balloonMeta.clear();
  const order = shuffle([...Array(names.length).keys()]);
  names.forEach((studentName, i) => {
    balloonMeta.set(studentName, {
      order: order[i],
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      dur: 4 + Math.random() * 3,
      delay: -Math.random() * 4,
      dx: Math.random() * 16 - 8,
      dy: -10 - Math.random() * 14,
      jitterX: Math.random() - 0.5,
      jitterY: Math.random() - 0.5,
    });
  });
}

function startGame(cls, withSound) {
  current = cls;
  editingId = cls.id;
  clearTimeout(autoTimer);
  musicStop();
  loadSession();
  remaining = activeNames();      // completed participants get no balloon
  roundTotal = remaining.length;
  selectedName = null;
  initBalloonMeta(remaining);
  $("gameClass").textContent = cls.name;
  show("game");
  syncMode();
  setPhase("ready");          // balloons float; the round begins with Start Game
  renderBalloons();
  if (withSound && remaining.length > 0) sfx.inflate();
}

function renderBalloons() {
  const sky = $("sky");
  sky.innerHTML = "";
  updateStats();

  if (remaining.length === 0) { updateHint(); return; }
  updateHint();

  const ordered = [...remaining].sort((a, b) => {
    const oa = balloonMeta.get(a)?.order ?? 0;
    const ob = balloonMeta.get(b)?.order ?? 0;
    return oa - ob;
  });

  ordered.forEach((studentName, i) => {
    let meta = balloonMeta.get(studentName);
    if (!meta) {
      meta = {
        order: i,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        dur: 4 + Math.random() * 3,
        delay: -Math.random() * 4,
        dx: Math.random() * 16 - 8,
        dy: -10 - Math.random() * 14,
        jitterX: Math.random() - 0.5,
        jitterY: Math.random() - 0.5,
      };
      balloonMeta.set(studentName, meta);
    }
    const b = document.createElement("button");
    b.className = "balloon";
    b.setAttribute("aria-label", "Balloon " + (i + 1));
    b.dataset.name = studentName;
    b.style.setProperty("--c", meta.color);
    b.style.setProperty("--dur", meta.dur + "s");
    b.style.setProperty("--delay", meta.delay + "s");
    b.style.setProperty("--dx", meta.dx + "px");
    b.style.setProperty("--dy", meta.dy + "px");
    b.innerHTML = '<span class="body"></span><span class="knot"></span><span class="string"></span>';
    if (remaining.length === 1) b.classList.add("final");
    b.onclick = () => { if (mode === "manual") pop(b); };
    sky.append(b);
  });

  layoutBalloons();
}

// Recalculates grid bounds without re-shuffling or changing balloon colors
function layoutBalloons() {
  const sky = $("sky");
  const balloons = [...sky.querySelectorAll(".balloon:not(.popping)")];
  const n = balloons.length;
  if (n === 0) return;

  const w = sky.clientWidth || 500;
  const h = sky.clientHeight || 360;
  const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * (w / Math.max(h, 1))))));
  const rows = Math.ceil(n / cols);
  const cellW = w / cols, cellH = h / rows;
  const size = Math.max(36, Math.min(120, cellW * 0.8, cellH * 0.72));

  balloons.forEach((b, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const meta = balloonMeta.get(b.dataset.name) || { jitterX: 0, jitterY: 0 };
    const x = col * cellW + (cellW - size) / 2 + meta.jitterX * cellW * 0.12;
    const y = row * cellH + (cellH - size * 1.2) / 2 + 8 + meta.jitterY * cellH * 0.1;
    b.style.setProperty("--size", size + "px");
    b.style.left = Math.max(4, Math.min(w - size - 4, x)) + "px";
    b.style.top = Math.max(4, Math.min(h - size * 1.2 - 4, y)) + "px";
  });
}

function updateHint() {
  const h = $("hint");
  if (phase === "ready" && !activeNames().length) { h.textContent = "No active participants left. Click Reset / Re-inflate All to play again."; return; }
  if (phase === "ready") h.textContent = "Choose a mode, then press Start Game.";
  else if (phase === "paused") h.textContent = "Paused. Press Resume Game to continue.";
  else if (phase === "done") h.textContent = "Selected Person: " + selectedName;
  else if (remaining.length === 1) h.textContent = "Last balloon! Whoever it holds is selected.";
  else h.textContent = mode === "auto"
    ? "Automatic mode: the balloons are popping on their own..."
    : "Pop every balloon. The last one left decides!";
}

function updateStats() {
  const total = roundTotal, left = remaining.length;
  $("remaining").textContent = left + " left";
  $("statTotal").textContent = total;
  $("statPopped").textContent = total - left;
  $("statLeft").textContent = left;
  $("barFill").style.width = (total ? (left / total) * 100 : 0) + "%";
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pop(balloon) {
  if (phase !== "playing" || balloon.classList.contains("popping")) return;   // only while a round is running
  const sky = $("sky");
  const picked = balloon.dataset.name;
  const color = getComputedStyle(balloon).getPropertyValue("--c");
  const r = balloon.getBoundingClientRect(), s = sky.getBoundingClientRect();
  const cx = r.left - s.left + r.width / 2, cy = r.top - s.top + r.height * 0.4;

  balloon.classList.add("popping");
  sfx.pop();

  const N = remaining.length === 1 ? 44 : 18;   // bigger burst for the final balloon
  for (let i = 0; i < N; i++) {
    const p = document.createElement("span");
    p.className = "particle";
    const ang = (Math.PI * 2 * i) / N + Math.random() * 0.4, dist = 50 + Math.random() * 70;
    p.style.background = N > 18 ? COLORS[i % COLORS.length] : color;
    p.style.left = cx + "px"; p.style.top = cy + "px";
    p.style.setProperty("--px", Math.cos(ang) * dist + "px");
    p.style.setProperty("--py", Math.sin(ang) * dist + "px");
    sky.append(p);
    setTimeout(() => p.remove(), 750);
  }

  // take this balloon out of the round (no selection yet)
  const idx = remaining.indexOf(picked);
  if (idx > -1) remaining.splice(idx, 1);
  updateStats();
  setTimeout(() => balloon.remove(), 200);

  if (remaining.length === 0) {
    selectedName = picked;           // the very last balloon popped decides
    clearTimeout(autoTimer);
    setPhase("done");                // no more popping until Play Again / Restart
    recordPick(picked);
    setTimeout(() => showReveal(picked), 700);
  } else {
    if (remaining.length === 1) {    // special animation for the final balloon
      const last = sky.querySelector(".balloon:not(.popping)");
      if (last) last.classList.add("final");
    }
    updateHint();
  }
}

/* ---------- game flow: phases, modes, controls ---------- */
function setPhase(p) {
  phase = p;
  const activeCount = activeNames().length;
  $("startBtn").disabled = p !== "ready" || activeCount === 0;
  $("pauseBtn").disabled = p !== "playing" && p !== "paused";
  $("pauseBtn").textContent = p === "paused" ? "Resume Game" : "Pause Game";
  $("resetBtn").disabled = activeCount === 0;
  $("reinflateAllBtn").disabled = session.completed.length === 0;
  document.querySelectorAll(".mode-btn").forEach((b) => { b.disabled = p !== "ready"; });
  $("challengeBtn").disabled = p !== "ready";
  $("sky").classList.toggle("locked", p !== "playing" || mode === "auto");
  updateHint();
  renderPeople();
  refreshAllDone();
}

function syncMode() {
  $("challengeBtn").setAttribute("aria-pressed", challenge);
  document.querySelectorAll(".mode-btn").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === mode));
  $("sky").classList.toggle("locked", phase !== "playing" || mode === "auto");
  updateHint();
}
document.querySelectorAll(".mode-btn").forEach((b) => {
  b.onclick = () => { if (phase === "ready") { mode = b.dataset.mode; syncMode(); } };
});

function startRound() {
  if (phase !== "ready") return;
  if (!remaining.length) {
    $("hint").textContent = "No active participants left. Click Reset / Re-inflate All to play again.";
    return;            // nobody left to pick
  }
  if (challenge && !questionsReady()) {     // the challenge needs all three questions
    $("hint").textContent = "The challenge needs all three questions. Open Question Management to add them.";
    return;
  }
  setPhase("playing");
  musicStart();
  if (mode === "auto") scheduleAuto(900);
}

function togglePause() {
  if (phase === "playing") { clearTimeout(autoTimer); musicStop(); setPhase("paused"); }
  else if (phase === "paused") { setPhase("playing"); musicStart(); if (mode === "auto") scheduleAuto(600); }
}

// Automatic mode: pop a random balloon every so often; slow down for the last one
function scheduleAuto(delay) {
  clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    if (phase !== "playing") return;
    const live = [...$("sky").querySelectorAll(".balloon:not(.popping)")];
    if (!live.length) return;
    pop(live[Math.floor(Math.random() * live.length)]);
    if (phase === "playing") scheduleAuto(remaining.length === 1 ? 1800 : 650);
  }, delay);
}

$("startBtn").onclick = startRound;
$("pauseBtn").onclick = togglePause;
$("resetBtn").onclick = resetAll;

// Restart Round: bring every active balloon back and wait for Start Game
function resetAll() {
  clearTimeout(autoTimer);
  musicStop();
  remaining = activeNames();
  roundTotal = remaining.length;
  selectedName = null;
  initBalloonMeta(remaining);
  setPhase("ready");
  renderBalloons();
  if (remaining.length > 0) sfx.inflate();
}

// stop timers and music (used when leaving the game screen or editing names)
function halt() {
  clearTimeout(autoTimer);
  musicStop();
  if (phase === "playing") setPhase("paused");
}
function leaveGame() { halt(); closeReveal(); renderClasses(); show("classes"); }

/* ---------- winner announcement ---------- */
function showReveal(name) {
  $("winner").textContent = name;
  $("reveal").classList.remove("hidden");
  musicStop();
  sfx.win();
  confetti();
  $("pickNumBtn").classList.toggle("hidden", !challenge);     // challenge on: go pick a number
  $("newRoundBtn").classList.toggle("hidden", challenge);
  (challenge ? $("pickNumBtn") : $("newRoundBtn")).focus();
}
function closeReveal() { $("reveal").classList.add("hidden"); $("confetti").innerHTML = ""; }

function confetti() {
  const box = $("confetti");
  box.innerHTML = "";
  for (let i = 0; i < 90; i++) {
    const c = document.createElement("i");
    c.style.left = Math.random() * 100 + "%";
    c.style.background = COLORS[i % COLORS.length];
    c.style.setProperty("--dx", (Math.random() * 160 - 80) + "px");
    c.style.setProperty("--spin", (Math.random() * 720 - 360) + "deg");
    c.style.animationDuration = (2.2 + Math.random() * 2.2) + "s";
    c.style.animationDelay = (Math.random() * 0.8) + "s";
    box.append(c);
  }
}

$("newRoundBtn").onclick = () => {
  closeReveal();
  markCompleted(selectedName);
  resetAll();
  if (remaining.length > 0) startRound();
};   // Play Again
$("closeBtn").onclick = () => { markCompleted(selectedName); leaveGame(); };  // Back to Home

/* ---------- history ---------- */
function loadPicks() {
  try { picks = JSON.parse(localStorage.getItem("pp_history_" + user)) || []; } catch (e) { picks = []; }
}
function savePicks() {
  try { localStorage.setItem("pp_history_" + user, JSON.stringify(picks)); } catch (e) {}
}
function recordPick(name) {
  picks.unshift({ name, time: Date.now(), count: roundTotal, mode });
  picks = picks.slice(0, 200);
  savePicks();
}
function renderHistory() {
  const ul = $("historyList");
  ul.innerHTML = "";
  $("noHistory").classList.toggle("hidden", picks.length > 0);
  picks.forEach((h) => {
    const li = document.createElement("li");
    li.className = "hist-item";
    const n = document.createElement("strong"); n.textContent = h.name;
    const m = document.createElement("small");
    m.textContent = new Date(h.time).toLocaleString() + ", " + h.count + " participants, " +
      (h.mode === "auto" ? "Automatic" : "Manual") + " mode";
    li.append(n, m);
    ul.append(li);
  });
}
$("historyBtn").onclick = () => { renderHistory(); show("history"); };
$("historyBack").onclick = () => show("classes");
$("clearHistoryBtn").onclick = () => {
  if (picks.length && confirm("Clear all history?")) { picks = []; savePicks(); renderHistory(); }
};

/* ---------- active / completed participants (per session) ----------
   cls.students is the saved original list and is never changed here.
   A participant becomes "completed" only after finishing their turn
   (Next Round / Play Again), and then gets no balloon until a new session. */
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const sessionKey = () => "pp_session_" + user + "_" + (current ? current.id : "");

function activeNames() {
  return current ? current.students.filter((n) => !session.completed.some((c) => same(c, n))) : [];
}
function loadSession() {
  const k = sessionKey();
  let list = sessionMem[k];
  if (!list) { try { list = JSON.parse(sessionStorage.getItem(k)); } catch (e) {} }
  session.completed = (Array.isArray(list) ? list : []).filter((n) => current.students.some((s) => same(s, n)));
  sessionMem[k] = session.completed;
}
function saveSession() {
  sessionMem[sessionKey()] = session.completed;
  try { sessionStorage.setItem(sessionKey(), JSON.stringify(session.completed)); } catch (e) {}
}
function markCompleted(name) {
  if (!name || session.completed.some((n) => same(n, name))) return;
  session.completed.push(name);
  saveSession();
  renderPeople();
  refreshAllDone();
}

function fillList(ul, names, isSel) {
  ul.innerHTML = "";
  names.forEach((n) => {
    const li = document.createElement("li");
    li.textContent = n + (isSel(n) ? " (selected)" : "");
    if (isSel(n)) li.className = "sel";
    ul.append(li);
  });
}
function renderPeople() {
  const act = activeNames(), done = session.completed;
  $("peopleSummary").textContent = "Participants: " + act.length + " active, " + done.length + " completed";
  $("activeTitle").textContent = "Active (" + act.length + ")";
  $("doneTitle").textContent = "Completed (" + done.length + ")";
  fillList($("activeList"), act, (n) => phase === "done" && same(n, selectedName));
  fillList($("doneList"), done, () => false);
  $("noneDone").classList.toggle("hidden", done.length > 0);
}
function refreshAllDone() { $("allDone").classList.toggle("hidden", activeNames().length > 0); }

function newSession() {
  if (session.completed.length && !confirm("Reset and re-inflate all balloons? Everyone returns to the active list.")) return;
  session.completed = [];
  saveSession();
  resetAll();
}
$("newSessionBtn").onclick = newSession;
$("allDoneReset").onclick = newSession;
$("reinflateAllBtn").onclick = newSession;

/* ---------- Question Management ---------- */
function loadQuestions() {
  questions = DEFAULT_QUESTIONS.map((x) => ({ ...x }));
  qSeconds = 30;
  try {
    const d = JSON.parse(localStorage.getItem("pp_questions_" + user));
    if (d && Array.isArray(d.items) && d.items.length === 3) { questions = d.items; qSeconds = Number.isFinite(d.seconds) ? d.seconds : 30; }
  } catch (e) {}
}
function saveQuestions() {
  try { localStorage.setItem("pp_questions_" + user, JSON.stringify({ items: questions, seconds: qSeconds })); } catch (e) {}
}
const questionsReady = () => questions.every((x) => x.q.trim());
const qFields = () => [1, 2, 3].map((n) => ({ q: $("q" + n).value.trim(), a: $("a" + n).value.trim() }));
function qMsg(m, ok) { $("qMsg").textContent = m; $("qMsg").classList.toggle("ok", !!ok); }

function fillQuestionForm() {
  questions.forEach((x, i) => { $("q" + (i + 1)).value = x.q; $("a" + (i + 1)).value = x.a; });
  $("qSeconds").value = qSeconds;
  qMsg("");
  $("qPreview").classList.add("hidden");
}
function qDirty() {
  const f = qFields();
  return f.some((x, i) => x.q !== questions[i].q.trim() || x.a !== questions[i].a.trim()) || Number($("qSeconds").value) !== qSeconds;
}
function openQuestions(from) { qReturn = from; fillQuestionForm(); show("questions"); }

function renderQPreview() {
  const box = $("qPreview");
  box.innerHTML = "";
  box.classList.remove("hidden");
  qFields().forEach((x, i) => {
    const d = document.createElement("div");
    d.className = "q-prev-item" + (x.q ? "" : " empty");
    const h = document.createElement("strong"); h.textContent = "Number " + (i + 1);
    const t = document.createElement("span"); t.textContent = x.q || "(empty: add a question)";
    d.append(h, t);
    if (x.a) { const a = document.createElement("small"); a.textContent = "Answer: " + x.a; d.append(a); }
    box.append(d);
  });
}

$("qSaveBtn").onclick = () => {
  const f = qFields();
  const empty = f.findIndex((x) => !x.q);
  if (empty > -1) { qMsg("Number " + (empty + 1) + " needs a question before you can save.", false); return; }
  questions = f;
  qSeconds = Math.max(0, Math.min(300, Math.floor(Number($("qSeconds").value) || 0)));
  $("qSeconds").value = qSeconds;
  saveQuestions();
  qMsg("Saved! All three questions are ready.", true);
  renderQPreview();
};
$("qPreviewBtn").onclick = renderQPreview;
$("qBack").onclick = () => {
  if (qDirty() && !confirm("You have unsaved changes. Leave without saving?")) return;
  show(qReturn);
  if (qReturn === "game") updateHint();
};
$("questionsBtn").onclick = () => openQuestions("classes");
$("manageQBtn").onclick = () => { halt(); openQuestions("game"); };

$("challengeBtn").onclick = () => {
  if (phase !== "ready") return;
  challenge = !challenge;
  syncMode();
  if (challenge && !questionsReady()) $("hint").textContent = "Add all three questions in Question Management first.";
};

/* ---------- Pick a Number, Answer a Question ---------- */
const numCards = () => document.querySelectorAll(".num-card");

function openPick() {
  closeReveal();
  chosenNum = null;
  clearInterval(qTimer);
  $("pickWho").textContent = selectedName + ", pick a number!";
  $("pickStage").classList.remove("hidden");
  $("qStage").classList.add("hidden");
  numCards().forEach((b) => { b.disabled = false; b.classList.remove("chosen", "dim"); });
  show("pick");
}

function chooseNumber(n, btn) {
  if (chosenNum !== null) return;            // locked: no changing the choice
  chosenNum = n;
  numCards().forEach((b) => { b.disabled = true; b.classList.toggle("chosen", b === btn); b.classList.toggle("dim", b !== btn); });
  sfx.chime();
  setTimeout(showQuestion, 900);
}

function showQuestion() {
  const item = questions[chosenNum - 1];     // only the question for the chosen number
  $("qNum").textContent = chosenNum;
  $("qText").textContent = item.q;
  $("answerText").textContent = item.a;
  $("answerBox").classList.add("hidden");
  $("showAnswerBtn").classList.toggle("hidden", !item.a);   // only when the instructor gave an answer
  $("pickStage").classList.add("hidden");
  $("qStage").classList.remove("hidden");
  startAnswerTimer();
}

function startAnswerTimer() {
  clearInterval(qTimer);
  $("timerWrap").classList.toggle("hidden", qSeconds <= 0);
  if (qSeconds <= 0) return;
  let left = qSeconds;
  const paint = () => {
    $("timerFill").style.width = (left / qSeconds) * 100 + "%";
    $("timerText").textContent = left > 0 ? left + "s" : "Time's up!";
  };
  paint();
  qTimer = setInterval(() => { left--; paint(); if (left <= 0) clearInterval(qTimer); }, 1000);
}

numCards().forEach((b) => { b.onclick = () => chooseNumber(Number(b.dataset.n), b); });
$("pickNumBtn").onclick = openPick;
$("showAnswerBtn").onclick = () => { $("answerBox").classList.remove("hidden"); $("showAnswerBtn").classList.add("hidden"); };
$("nextRoundBtn").onclick = () => { clearInterval(qTimer); markCompleted(selectedName); show("game"); resetAll(); };   // another game
$("pickHomeBtn").onclick = () => { clearInterval(qTimer); markCompleted(selectedName); leaveGame(); };

/* ---------- settings + button click sound ---------- */
function applyVol() {
  if (sfxBus) sfxBus.gain.value = vol.sfx;
  if (music.gain) music.gain.gain.value = 0.6 * vol.music;
  try { localStorage.setItem("pp_vol", JSON.stringify(vol)); } catch (e) {}
}
$("musicVol").value = vol.music * 100;
$("sfxVol").value = vol.sfx * 100;
$("musicVol").oninput = (e) => { vol.music = e.target.value / 100; applyVol(); };
$("sfxVol").oninput = (e) => { vol.sfx = e.target.value / 100; applyVol(); };
$("sfxVol").onchange = () => sfx.pop();
$("settingsBtn").onclick = () => $("settings").classList.remove("hidden");
$("settingsClose").onclick = () => $("settings").classList.add("hidden");
$("muteBtn").onclick = () => $("soundToggle").click();
document.addEventListener("click", (e) => {
  if (e.target.closest("button") && !e.target.closest(".balloon")) sfx.click();
});

$("gameBack").onclick = leaveGame;
$("editBtn").onclick = () => { halt(); openSetup(current); };
window.addEventListener("resize", () => {
  if ($("screen-game").classList.contains("active") && $("reveal").classList.contains("hidden")) layoutBalloons();
});

/* ---------- start ---------- */
(async function init() {
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_IN" && session?.user?.email) {
      const email = session.user.email.toLowerCase();
      if (user !== email) signIn(email);
    } else if (event === "SIGNED_OUT" && user && user !== "guest") {
      try { localStorage.removeItem(KEY_USER); } catch (e) {}
      user = null;
      show("login");
    }
  });

  try {
    const { data } = await supabase.auth.getSession();
    if (data?.session?.user?.email) {
      signIn(data.session.user.email.toLowerCase());
      return;
    }
  } catch (e) {}

  let saved = null;
  try { saved = localStorage.getItem(KEY_USER); } catch (e) {}
  if (saved === "guest") signIn("guest");
})();
