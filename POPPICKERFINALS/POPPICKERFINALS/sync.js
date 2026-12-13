// Pop Picker — High-Scale Dual-Transport Realtime Sync Engine
// Preserves all 50–120+ concurrent student Supabase Free-tier optimizations:
//   * ZERO Realtime Presence
//   * Strict Asymmetric Subscriptions (Host-only postgres_changes + 250ms join batching; Student-only room Broadcast)
//   * Outbound Host Broadcast throttle (~1–2 msg/sec)
//   * Randomized Student join/reconnect retry jitter (300ms–1500ms)
//   * Smart PUBLIC_APP_URL + localhost/Vercel-preview detection + class-name peek for QR joins

import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, PUBLIC_APP_URL, isSupabaseConfigured } from "./config.js";

const LOCAL_ROOMS_KEY = "pp_local_rooms_v2";
const HOST_SESSION_KEY = "pp_host_session_v2";
const STUDENT_SESSION_KEY = "pp_student_session_v2";
const CLIENT_ID_KEY = "pp_client_id_v2";
const PUBLIC_URL_OVERRIDE_KEY = "pp_public_url_override_v3";
const BC_NAME = "pop_picker_hub_v2";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // Excludes 0/O and 1/I

const CRITICAL_BROADCAST_TYPES = new Set([
  "winner_picked",
  "question_revealed",
  "card_picked",
  "player_kicked",
  "class_ended",
  "pool_reset",
  "round_reset",
]);

export const AVATARS = [
  "🦊", "🐼", "🦁", "🐸", "🦄", "🐙", "🐝", "🦋",
  "🚀", "⭐", "🍓", "🌈", "🦖", "🐱", "🐶", "🦉",
];

export function randomAvatar(seedIndex = null) {
  if (typeof seedIndex === "number") {
    return AVATARS[Math.abs(seedIndex) % AVATARS.length];
  }
  return AVATARS[Math.floor(Math.random() * AVATARS.length)];
}

export function cleanClassCode(raw) {
  return String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);
}

export function formatCodeSpaced(code) {
  const c = cleanClassCode(code);
  return c.length === 6 ? `${c.slice(0, 3)} ${c.slice(3)}` : c;
}

export function generateLocalCode() {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

export function generateToken(len = 32) {
  const bytes = new Uint8Array(len);
  if (window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < len; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").slice(0, len);
}

export function getOrCreateClientId() {
  try {
    let cid = sessionStorage.getItem(CLIENT_ID_KEY);
    if (!cid) {
      cid = "stu_" + generateToken(16);
      sessionStorage.setItem(CLIENT_ID_KEY, cid);
    }
    return cid;
  } catch {
    return "stu_" + generateToken(16);
  }
}

export function getPublicUrlOverride() {
  try {
    return (localStorage.getItem(PUBLIC_URL_OVERRIDE_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setPublicUrlOverride(rawUrl) {
  const cleaned = String(rawUrl || "").trim().replace(/\/+$/, "");
  try {
    if (!cleaned) {
      localStorage.removeItem(PUBLIC_URL_OVERRIDE_KEY);
    } else {
      localStorage.setItem(PUBLIC_URL_OVERRIDE_KEY, cleaned);
    }
  } catch {}
  return cleaned;
}

export function getEffectiveBaseUrl() {
  const override = getPublicUrlOverride();
  if (override) return override;
  const configured = String(PUBLIC_APP_URL || "").trim();
  if (configured) return configured;
  return window.location.origin + window.location.pathname;
}

export function isPreviewOrLocalUrl(urlString = getEffectiveBaseUrl()) {
  try {
    const u = new URL(urlString);
    const host = u.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0" || u.protocol === "file:") {
      return { flagged: true, reason: "local" };
    }
    // Vercel preview deployment URLs typically contain `-git-` or 2+ hyphen hash segments before `.vercel.app`
    if (host.endsWith(".vercel.app")) {
      const sub = host.slice(0, -".vercel.app".length);
      if (sub.includes("-git-") || /-[a-z0-9]{7,}-[a-z0-9-]+$/i.test(sub)) {
        return { flagged: true, reason: "vercel-preview" };
      }
    }
    return { flagged: false, reason: "" };
  } catch {
    return { flagged: false, reason: "" };
  }
}

export function buildJoinUrl(code) {
  const base = getEffectiveBaseUrl();
  try {
    const url = new URL(base);
    url.search = "";
    url.hash = "";
    url.searchParams.set("code", cleanClassCode(code));
    return url.toString();
  } catch {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("code", cleanClassCode(code));
    return url.toString();
  }
}

function jitterDelay(minMs = 300, maxMs = 1500) {
  const ms = Math.floor(minMs + Math.random() * (maxMs - minMs));
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shouldFallbackToLocal(err) {
  const msg = String(err?.message || err?.details || err?.hint || err || "").toLowerCase();
  const code = String(err?.code || "").toUpperCase();
  return (
    code === "PGRST202" ||
    code === "PGRST205" ||
    code === "42P01" ||
    code === "42883" ||
    msg.includes("could not find the function") ||
    msg.includes("could not find the table") ||
    msg.includes("relation") ||
    msg.includes("schema cache") ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("load failed")
  );
}

function isRetryableTransientError(err) {
  const status = Number(err?.status || err?.statusCode || 0);
  const msg = String(err?.message || "").toLowerCase();
  if (status === 429 || status >= 500) return true;
  return msg.includes("timeout") || msg.includes("rate limit") || msg.includes("temporarily");
}

function readLocalRooms() {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_ROOMS_KEY));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function writeLocalRooms(rooms) {
  try {
    localStorage.setItem(LOCAL_ROOMS_KEY, JSON.stringify(rooms));
  } catch {}
}

class SyncEngine {
  constructor() {
    this.supabase = null;
    this.mode = "local"; // 'supabase' | 'local'
    this.fallbackReason = "";
    this.bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(BC_NAME) : null;
  }

  async init() {
    if (!isSupabaseConfigured()) {
      this.mode = "local";
      this.fallbackReason = "placeholder_config";
      return { mode: this.mode, fallbackReason: this.fallbackReason };
    }

    try {
      const mod = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
      this.supabase = mod.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
        realtime: { params: { eventsPerSecond: 10 } },
      });
      this.mode = "supabase";
      this.fallbackReason = "";
    } catch {
      this.mode = "local";
      this.fallbackReason = "sdk_load_failed";
    }
    return { mode: this.mode, fallbackReason: this.fallbackReason };
  }

  _switchToLocal(reason) {
    this.mode = "local";
    this.fallbackReason = reason || "schema_missing";
  }

  // ---- Session Persistence ----
  saveHostSession(data) {
    try { sessionStorage.setItem(HOST_SESSION_KEY, JSON.stringify(data)); } catch {}
  }

  loadHostSession() {
    try { return JSON.parse(sessionStorage.getItem(HOST_SESSION_KEY)); } catch { return null; }
  }

  clearHostSession() {
    try { sessionStorage.removeItem(HOST_SESSION_KEY); } catch {}
  }

  saveStudentSession(data) {
    try { sessionStorage.setItem(STUDENT_SESSION_KEY, JSON.stringify(data)); } catch {}
  }

  loadStudentSession() {
    try { return JSON.parse(sessionStorage.getItem(STUDENT_SESSION_KEY)); } catch { return null; }
  }

  clearStudentSession() {
    try { sessionStorage.removeItem(STUDENT_SESSION_KEY); } catch {}
  }

  // ---- Lightweight Class Peek for Smart QR Landing Badge ----
  async peekClassByCode(code) {
    const clean = cleanClassCode(code);
    if (clean.length !== 6) return null;

    if (this.mode === "supabase" && this.supabase) {
      try {
        const { data, error } = await this.supabase
          .from("classes")
          .select("id, code, status, is_locked, active_game, current_state")
          .eq("code", clean)
          .maybeSingle();
        if (!error && data) {
          return {
            code: data.code,
            status: data.status,
            is_locked: data.is_locked,
            className: data.current_state?.className || "Live Class",
          };
        }
      } catch {}
    }

    const rooms = readLocalRooms();
    const room = rooms[clean];
    if (room?.classData) {
      return {
        code: room.classData.code,
        status: room.classData.status,
        is_locked: room.classData.is_locked,
        className: room.classData.current_state?.className || "Live Class",
      };
    }
    return null;
  }

  // ---- Host: Create Class ----
  async createClass({ activeGame = "dart-wheel", initialState = {} } = {}) {
    const hostToken = generateToken(32);

    if (this.mode === "supabase" && this.supabase) {
      try {
        const { data, error } = await this.supabase.rpc("create_class", {
          p_host_token: hostToken,
          p_active_game: activeGame,
          p_initial_state: initialState,
        });
        if (error) throw error;
        const classData = data;
        this.saveHostSession({
          classId: classData.id,
          code: classData.code,
          hostToken,
          transport: "supabase",
          view: "lobby",
        });
        return { classData, hostToken, mode: "supabase" };
      } catch (err) {
        if (!shouldFallbackToLocal(err)) throw err;
        this._switchToLocal("schema_missing");
      }
    }

    const rooms = readLocalRooms();
    let code = generateLocalCode();
    while (rooms[code]) code = generateLocalCode();

    const classData = {
      id: "local_" + generateToken(12),
      code,
      status: "active",
      is_locked: false,
      active_game: activeGame,
      current_state: initialState,
      created_at: new Date().toISOString(),
    };
    rooms[code] = { classData, hostToken, students: [] };
    writeLocalRooms(rooms);

    this.saveHostSession({
      classId: classData.id,
      code,
      hostToken,
      transport: "local",
      view: "lobby",
    });

    return { classData, hostToken, mode: "local" };
  }

  updateHostSessionView(view) {
    const saved = this.loadHostSession();
    if (saved) {
      this.saveHostSession({ ...saved, view });
    }
  }

  // ---- Host: Restore Session on Refresh ----
  async restoreHostSession() {
    const saved = this.loadHostSession();
    if (!saved?.code || !saved?.hostToken) return null;

    if (saved.transport === "supabase" && this.mode === "supabase" && this.supabase) {
      try {
        const { data: cls, error } = await this.supabase
          .from("classes")
          .select("id, code, status, is_locked, active_game, current_state, created_at")
          .eq("id", saved.classId)
          .maybeSingle();
        if (error) throw error;
        if (!cls || cls.status !== "active") {
          this.clearHostSession();
          return null;
        }
        const students = await this.fetchStudents(cls.id, "supabase");
        return {
          classData: cls,
          hostToken: saved.hostToken,
          students,
          mode: "supabase",
          view: saved.view || "lobby",
        };
      } catch (err) {
        if (shouldFallbackToLocal(err)) this._switchToLocal("schema_missing");
        this.clearHostSession();
        return null;
      }
    }

    const rooms = readLocalRooms();
    const room = rooms[saved.code];
    if (!room || room.hostToken !== saved.hostToken || room.classData.status !== "active") {
      this.clearHostSession();
      return null;
    }
    this.mode = "local";
    return {
      classData: room.classData,
      hostToken: saved.hostToken,
      students: room.students || [],
      mode: "local",
      view: saved.view || "lobby",
    };
  }

  // ---- Student: Join Class with Randomized Retry Jitter (300ms–1500ms) ----
  async joinClass({ code, displayName, avatar, existingClientId = null }) {
    const cleanCode = cleanClassCode(code);
    const baseName = String(displayName || "").trim().slice(0, 26);
    const cleanAvatar = String(avatar || "").trim() || randomAvatar();
    const clientId = existingClientId || getOrCreateClientId();

    if (cleanCode.length !== 6) {
      throw new Error("Please enter a valid 6-character class code.");
    }
    if (!baseName) {
      throw new Error("Please enter your name to join.");
    }

    const tryLocalJoin = () => {
      const rooms = readLocalRooms();
      const room = rooms[cleanCode];
      if (!room) {
        throw new Error("Class code not found. Double-check the code on screen.");
      }
      if (room.classData.status !== "active") {
        throw new Error("This class has already ended.");
      }
      const existingIdx = room.students.findIndex((s) => s.client_id === clientId);
      if (existingIdx === -1 && room.classData.is_locked) {
        throw new Error("This room is currently locked by the teacher.");
      }

      let finalName = baseName;
      let suffix = 2;
      while (
        room.students.some(
          (s) => s.client_id !== clientId && s.display_name.toLowerCase() === finalName.toLowerCase()
        )
      ) {
        finalName = `${baseName} #${suffix++}`;
        if (suffix > 99) break;
      }

      let student;
      if (existingIdx !== -1) {
        student = {
          ...room.students[existingIdx],
          display_name: finalName,
          avatar: cleanAvatar,
        };
        room.students[existingIdx] = student;
      } else {
        student = {
          id: "stu_row_" + generateToken(10),
          class_id: room.classData.id,
          client_id: clientId,
          display_name: finalName,
          avatar: cleanAvatar,
          is_picked: false,
          joined_at: new Date().toISOString(),
        };
        room.students.push(student);
      }
      writeLocalRooms(rooms);
      this._postLocal(cleanCode, "host_student_upsert", { student });

      this.saveStudentSession({
        classId: room.classData.id,
        code: cleanCode,
        clientId,
        displayName: finalName,
        avatar: cleanAvatar,
        transport: "local",
      });
      return { classData: room.classData, student, mode: "local" };
    };

    if (this.mode === "local") {
      return tryLocalJoin();
    }

    if (this.mode === "supabase" && this.supabase) {
      let lastErr = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const { data, error } = await this.supabase.rpc("join_class_by_code", {
            p_code: cleanCode,
            p_client_id: clientId,
            p_display_name: baseName,
            p_avatar: cleanAvatar,
          });
          if (error) throw error;

          this.saveStudentSession({
            classId: data.class.id,
            code: data.class.code,
            clientId,
            displayName: data.student.display_name,
            avatar: data.student.avatar,
            transport: "supabase",
          });
          return { classData: data.class, student: data.student, mode: "supabase" };
        } catch (err) {
          lastErr = err;
          if (shouldFallbackToLocal(err)) {
            this._switchToLocal("schema_missing");
            return tryLocalJoin();
          }
          const rooms = readLocalRooms();
          if (rooms[cleanCode]) {
            this._switchToLocal("local_room_found");
            return tryLocalJoin();
          }
          if (isRetryableTransientError(err) && attempt < 2) {
            await jitterDelay(300, 1500);
            continue;
          }
          throw new Error(err?.message || "Could not join class.");
        }
      }
      throw new Error(lastErr?.message || "Could not join class.");
    }

    return tryLocalJoin();
  }

  // ---- Student: Restore Session on Refresh ----
  async restoreStudentSession() {
    const saved = this.loadStudentSession();
    if (!saved?.code || !saved?.clientId) return null;
    try {
      if (saved.transport === "local") this.mode = "local";
      return await this.joinClass({
        code: saved.code,
        displayName: saved.displayName,
        avatar: saved.avatar,
        existingClientId: saved.clientId,
      });
    } catch {
      this.clearStudentSession();
      return null;
    }
  }

  // ---- Host-Only Roster Fetch ----
  async fetchStudents(classId, forceMode = null) {
    const activeMode = forceMode || this.mode;
    if (activeMode === "supabase" && this.supabase) {
      const { data, error } = await this.supabase
        .from("class_students")
        .select("id, class_id, client_id, display_name, avatar, is_picked, joined_at")
        .eq("class_id", classId)
        .order("joined_at", { ascending: true });
      if (error) throw error;
      return data || [];
    }
    const rooms = readLocalRooms();
    const found = Object.values(rooms).find((r) => r.classData.id === classId);
    return found ? [...found.students] : [];
  }

  // ---- Host Mutations ----
  async hostUpdateClass({ classId, code, hostToken, is_locked = null, active_game = null, status = null, current_state = null }) {
    if (this.mode === "supabase" && this.supabase) {
      const { data, error } = await this.supabase.rpc("host_update_class", {
        p_class_id: classId,
        p_host_token: hostToken,
        p_is_locked: is_locked,
        p_active_game: active_game,
        p_status: status,
        p_current_state: current_state,
      });
      if (error) throw error;
      return data;
    }

    const rooms = readLocalRooms();
    const room = rooms[code];
    if (!room || room.hostToken !== hostToken) throw new Error("Unauthorized host action.");
    if (is_locked !== null) room.classData.is_locked = is_locked;
    if (active_game !== null) room.classData.active_game = active_game;
    if (status !== null) room.classData.status = status;
    if (current_state !== null) room.classData.current_state = current_state;
    writeLocalRooms(rooms);
    return room.classData;
  }

  async hostAddStudents({ classId, code, hostToken, names }) {
    const items = names
      .map((n, idx) => ({
        client_id: "manual_" + generateToken(10) + "_" + idx,
        display_name: String(n).trim().slice(0, 32),
        avatar: randomAvatar(),
      }))
      .filter((x) => x.display_name.length > 0);

    if (!items.length) return [];

    if (this.mode === "supabase" && this.supabase) {
      const { data, error } = await this.supabase.rpc("host_add_students", {
        p_class_id: classId,
        p_host_token: hostToken,
        p_students: items,
      });
      if (error) throw error;
      return Array.isArray(data) ? data : [];
    }

    const rooms = readLocalRooms();
    const room = rooms[code];
    if (!room || room.hostToken !== hostToken) throw new Error("Unauthorized host action.");
    const added = items.map((item) => ({
      id: "stu_row_" + generateToken(10),
      class_id: classId,
      client_id: item.client_id,
      display_name: item.display_name,
      avatar: item.avatar,
      is_picked: false,
      joined_at: new Date().toISOString(),
    }));
    room.students.push(...added);
    writeLocalRooms(rooms);
    return added;
  }

  async hostKickStudent({ classId, code, hostToken, studentId }) {
    if (this.mode === "supabase" && this.supabase) {
      const { error } = await this.supabase.rpc("host_kick_student", {
        p_class_id: classId,
        p_host_token: hostToken,
        p_student_id: studentId,
      });
      if (error) throw error;
      return true;
    }

    const rooms = readLocalRooms();
    const room = rooms[code];
    if (!room || room.hostToken !== hostToken) throw new Error("Unauthorized host action.");
    room.students = room.students.filter((s) => s.id !== studentId);
    writeLocalRooms(rooms);
    return true;
  }

  async hostSetStudentPicked({ classId, code, hostToken, studentId, isPicked }) {
    if (this.mode === "supabase" && this.supabase) {
      const { error } = await this.supabase.rpc("host_set_student_picked", {
        p_class_id: classId,
        p_host_token: hostToken,
        p_student_id: studentId,
        p_is_picked: Boolean(isPicked),
      });
      if (error) throw error;
      return true;
    }

    const rooms = readLocalRooms();
    const room = rooms[code];
    if (!room || room.hostToken !== hostToken) throw new Error("Unauthorized host action.");
    const st = room.students.find((s) => s.id === studentId);
    if (st) st.is_picked = Boolean(isPicked);
    writeLocalRooms(rooms);
    return true;
  }

  async hostResetPool({ classId, code, hostToken }) {
    if (this.mode === "supabase" && this.supabase) {
      const { error } = await this.supabase.rpc("host_reset_pool", {
        p_class_id: classId,
        p_host_token: hostToken,
      });
      if (error) throw error;
      return true;
    }

    const rooms = readLocalRooms();
    const room = rooms[code];
    if (!room || room.hostToken !== hostToken) throw new Error("Unauthorized host action.");
    room.students.forEach((s) => { s.is_picked = false; });
    writeLocalRooms(rooms);
    return true;
  }

  async studentLeaveClass({ classId, code, clientId }) {
    this.clearStudentSession();
    if (this.mode === "supabase" && this.supabase) {
      try {
        await this.supabase.rpc("student_leave_class", {
          p_class_id: classId,
          p_client_id: clientId,
        });
      } catch {}
      return;
    }
    const rooms = readLocalRooms();
    const room = rooms[code];
    if (room) {
      room.students = room.students.filter((s) => s.client_id !== clientId);
      writeLocalRooms(rooms);
      this._postLocal(code, "host_student_delete", { client_id: clientId });
    }
  }

  _postLocal(code, event, payload) {
    if (this.bc) {
      try { this.bc.postMessage({ code, event, payload, ts: Date.now() }); } catch {}
    }
  }

  _createThrottledSender(rawSend, minIntervalMs = 550) {
    let lastSentAt = 0;
    let pendingTimer = null;
    let queued = null;

    const flush = () => {
      pendingTimer = null;
      if (!queued) return;
      const item = queued;
      queued = null;
      lastSentAt = performance.now();
      rawSend(item.type, item.data);
    };

    return {
      send: (type, data = {}) => {
        const now = performance.now();
        const elapsed = now - lastSentAt;
        const threshold = CRITICAL_BROADCAST_TYPES.has(type) ? 120 : minIntervalMs;
        if (elapsed >= threshold && !pendingTimer) {
          lastSentAt = now;
          rawSend(type, data);
          return;
        }
        queued = { type, data };
        if (!pendingTimer) {
          pendingTimer = setTimeout(flush, Math.max(40, threshold - elapsed));
        }
      },
      clear: () => {
        clearTimeout(pendingTimer);
        pendingTimer = null;
        queued = null;
      },
    };
  }

  subscribeRoom(code, classId, { role = "student", ...handlers } = {}) {
    const cleanCode = cleanClassCode(code);
    const isHost = role === "host";

    let deltaQueue = [];
    let flushTimer = null;
    const enqueueHostDelta = (delta) => {
      deltaQueue.push(delta);
      if (!flushTimer) {
        flushTimer = setTimeout(() => {
          flushTimer = null;
          const batch = deltaQueue;
          deltaQueue = [];
          if (batch.length > 0) handlers.onStudentDeltas?.(batch);
        }, 250);
      }
    };

    if (this.mode === "supabase" && this.supabase) {
      let channel = null;
      let reconnectTimer = null;
      let destroyed = false;

      const rawSend = (type, data) => {
        if (!channel || destroyed) return;
        channel.send({
          type: "broadcast",
          event: "hub_event",
          payload: { type, data, ts: Date.now() },
        });
      };

      const throttled = this._createThrottledSender(rawSend, isHost ? 550 : 250);

      const connect = () => {
        if (destroyed) return;
        channel = this.supabase.channel(`room:${cleanCode}`, {
          config: { broadcast: { self: false } },
        });

        if (isHost) {
          channel.on(
            "postgres_changes",
            { event: "*", schema: "public", table: "class_students", filter: `class_id=eq.${classId}` },
            (payload) => {
              if ((payload.eventType === "INSERT" || payload.eventType === "UPDATE") && payload.new) {
                enqueueHostDelta({ op: "upsert", student: payload.new });
              } else if (payload.eventType === "DELETE" && payload.old) {
                enqueueHostDelta({ op: "delete", id: payload.old.id, client_id: payload.old.client_id });
              }
            }
          );
        }

        channel.on("broadcast", { event: "hub_event" }, ({ payload }) => {
          if (payload?.type) handlers.onBroadcast?.(payload.type, payload.data || {});
        });

        channel.subscribe((status) => {
          if (destroyed) return;
          if (status === "SUBSCRIBED") {
            handlers.onConnectionStatus?.("live");
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            handlers.onConnectionStatus?.("reconnecting");
            clearTimeout(reconnectTimer);
            const jitter = 300 + Math.floor(Math.random() * 1200);
            reconnectTimer = setTimeout(() => {
              if (destroyed) return;
              try { this.supabase.removeChannel(channel); } catch {}
              connect();
            }, jitter);
          }
        });
      };

      connect();

      return {
        broadcast: (type, data = {}) => throttled.send(type, data),
        unsubscribe: () => {
          destroyed = true;
          clearTimeout(flushTimer);
          clearTimeout(reconnectTimer);
          throttled.clear();
          if (channel) {
            try { this.supabase.removeChannel(channel); } catch {}
          }
        },
      };
    }

    const rawLocalSend = (type, data) => this._postLocal(cleanCode, type, data);
    const throttledLocal = this._createThrottledSender(rawLocalSend, isHost ? 450 : 200);

    const onMsg = (ev) => {
      const msg = ev.data;
      if (!msg || msg.code !== cleanCode) return;

      if (isHost) {
        if (msg.event === "host_student_upsert" && msg.payload?.student) {
          enqueueHostDelta({ op: "upsert", student: msg.payload.student });
          return;
        }
        if (msg.event === "host_student_delete") {
          enqueueHostDelta({ op: "delete", client_id: msg.payload?.client_id });
          return;
        }
      } else if (msg.event === "host_student_upsert" || msg.event === "host_student_delete") {
        return;
      }

      handlers.onBroadcast?.(msg.event, msg.payload || {});
    };

    const onStorage = (ev) => {
      if (!isHost || ev.key !== LOCAL_ROOMS_KEY) return;
      const rooms = readLocalRooms();
      const room = rooms[cleanCode];
      if (room?.students) {
        enqueueHostDelta({ op: "replace_real", students: room.students });
      }
    };

    if (this.bc) this.bc.addEventListener("message", onMsg);
    if (isHost) window.addEventListener("storage", onStorage);
    handlers.onConnectionStatus?.("local");

    return {
      broadcast: (type, data = {}) => throttledLocal.send(type, data),
      unsubscribe: () => {
        clearTimeout(flushTimer);
        throttledLocal.clear();
        if (this.bc) this.bc.removeEventListener("message", onMsg);
        if (isHost) window.removeEventListener("storage", onStorage);
      },
    };
  }
}

export const syncEngine = new SyncEngine();
