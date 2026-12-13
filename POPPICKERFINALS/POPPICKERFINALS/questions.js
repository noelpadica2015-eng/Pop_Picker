// Pop Picker — Custom-First, Zero-Repetition Question Engine
// * Every new class starts CLEAN with 0 pre-loaded questions!
// * Supports ultra-fast single-line add, Bulk Paste (with live count), inline edit/reorder/delete,
//   reusable Saved Sets in localStorage, JSON Export/Import, and strictly OPT-IN Sample Packs.

const SAVED_SETS_KEY = "pp_saved_qsets_v3";

export const SAMPLE_PACKS = [
  {
    id: "pack_icebreakers",
    name: "Classroom Icebreakers",
    icon: "💬",
    description: "Warm up the room with fun, low-pressure conversation starters.",
    questions: [
      { text: "If you could instantly master any skill overnight, what would it be and why?", answer: "" },
      { text: "What is one small win or good thing that happened to you this week?", answer: "" },
      { text: "If our class went on a field trip anywhere on Earth tomorrow, where should we go?", answer: "" },
      { text: "Are you a morning bird or a night owl, and what's your favorite time to study?", answer: "" },
      { text: "If you had to eat only one meal for an entire week, what would you pick?", answer: "" },
      { text: "What song, movie, or show would you recommend to everyone in this room?", answer: "" },
      { text: "If you could swap lives with any fictional character for a day, who would it be?", answer: "" },
      { text: "What is a hobby or talent you have that most classmates don't know about?", answer: "" },
      { text: "Would you rather explore the deepest ocean or travel to Mars? Why?", answer: "" },
      { text: "Describe your current mood using only a weather forecast!", answer: "" },
      { text: "If you could invent a brand-new school subject, what would it teach?", answer: "" },
      { text: "What is the best piece of advice someone has ever given you?", answer: "" },
      { text: "If animals could talk, which animal do you think would be the funniest?", answer: "" },
      { text: "What is one goal you want to accomplish before the end of this term?", answer: "" },
      { text: "Coffee, tea, smoothie, or water—what's your go-to focus drink?", answer: "" },
    ],
  },
  {
    id: "pack_trivia",
    name: "General Knowledge & Trivia",
    icon: "🌍",
    description: "Quick science, geography, and world facts with teacher answer keys.",
    questions: [
      { text: "Which planet in our solar system has the most moons discovered so far?", answer: "Saturn (over 140 confirmed moons)" },
      { text: "What gas do plants primarily absorb from the atmosphere during photosynthesis?", answer: "Carbon dioxide (CO₂)" },
      { text: "What is the largest ocean on Earth?", answer: "The Pacific Ocean" },
      { text: "How many bones are in the adult human body?", answer: "206 bones" },
      { text: "Which chemical element has the symbol 'Au' on the periodic table?", answer: "Gold (Latin 'aurum')" },
      { text: "In which country would you find the ancient city of Petra?", answer: "Jordan" },
      { text: "What is the hardest naturally occurring mineral on Earth?", answer: "Diamond" },
      { text: "Which organ in the human body produces insulin?", answer: "The pancreas" },
      { text: "What is the capital city of Australia?", answer: "Canberra (not Sydney!)" },
      { text: "Roughly how long does sunlight take to travel from the Sun to Earth?", answer: "About 8 minutes and 20 seconds" },
      { text: "Which scientist formulated the three laws of motion?", answer: "Sir Isaac Newton" },
      { text: "What is the longest river in South America?", answer: "The Amazon River" },
      { text: "What three primary colors of light combine to make white light?", answer: "Red, Green, and Blue (RGB)" },
      { text: "Which continent has the highest number of countries?", answer: "Africa (54 recognized countries)" },
      { text: "What is the boiling point of water at standard sea-level pressure in Celsius?", answer: "100°C (212°F)" },
    ],
  },
  {
    id: "pack_debate",
    name: "Critical Thinking & Quick Debate",
    icon: "⚡",
    description: "30-second stance builders and thought-provoking discussion prompts.",
    questions: [
      { text: "Should schools replace traditional homework with project-based learning? Defend your stance!", answer: "Tip: Ask for one pro and one trade-off." },
      { text: "Is it better to be a specialist who masters one field or a generalist skilled in many?", answer: "" },
      { text: "Should AI tools be allowed during open-book exams? Why or why not?", answer: "" },
      { text: "Does social media bring people closer together or make us feel more isolated?", answer: "" },
      { text: "Is failure more valuable than success when learning something new? Give an example.", answer: "" },
      { text: "Should cities make all public transportation completely free? What are the trade-offs?", answer: "" },
      { text: "Is a 4-day school or work week more productive than a 5-day week?", answer: "" },
      { text: "What makes a great team leader: listening first or making fast decisions?", answer: "" },
      { text: "If a self-driving car makes an emergency decision, who is responsible?", answer: "" },
      { text: "If you could solve ONE global challenge with unlimited funding, which comes first?", answer: "" },
    ],
  },
  {
    id: "pack_tech",
    name: "Tech & Problem Solving",
    icon: "💻",
    description: "CS fundamentals, debugging habits, and everyday engineering concepts.",
    questions: [
      { text: "What does 'HTTP' stand for, and what does the 'S' in 'HTTPS' add?", answer: "HyperText Transfer Protocol; 'S' adds TLS/SSL encryption." },
      { text: "Explain the difference between RAM and permanent storage (SSD) using a desk analogy.", answer: "RAM is your workspace desk; SSD is your filing cabinet." },
      { text: "You have a bug that only happens sometimes. What is your very first debugging step?", answer: "Reproduce it reliably and isolate exact inputs/conditions." },
      { text: "In binary, what decimal number does 1010 represent?", answer: "10 (8 + 0 + 2 + 0)" },
      { text: "Why is reusing the same password across websites a major security risk?", answer: "A breach on one site enables credential stuffing everywhere else." },
      { text: "What is an API? Explain it like you're talking to a friend at a restaurant.", answer: "A waiter taking your order to the kitchen and bringing back the food." },
      { text: "Why does binary search beat linear search on a sorted list of 1,000,000 items?", answer: "Halves the search space each step (~20 steps max vs 1,000,000)." },
      { text: "Name two everyday examples of automation that save people time.", answer: "Email filters, thermostat schedules, CI builds, auto-backups." },
      { text: "What is the purpose of version control like Git on a team project?", answer: "Tracks history, enables safe branching/merging without overwriting work." },
      { text: "If a website loads slowly on mobile phones, name two things you'd check first.", answer: "Image file sizes, script bundle size, network requests, caching." },
    ],
  },
];

function makeId(prefix = "q") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function parseBulkLines(rawText) {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const items = [];
  for (const line of lines) {
    const parts = line.split("|");
    const text = parts[0].replace(/^\d+[.)]\s*/, "").trim();
    const answer = parts.length > 1 ? parts.slice(1).join("|").trim() : "";
    if (text) items.push({ text, answer });
  }
  return items;
}

export class QuestionBank {
  constructor() {
    // Active class deck ALWAYS starts clean with 0 questions!
    this.questions = [];
    this.usedIds = new Set();
    this.savedSets = this._loadSavedSets();
  }

  _loadSavedSets() {
    try {
      const parsed = JSON.parse(localStorage.getItem(SAVED_SETS_KEY));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  _persistSavedSets() {
    try {
      localStorage.setItem(SAVED_SETS_KEY, JSON.stringify(this.savedSets));
    } catch {}
  }

  // ---- Active Session Deck Persistence (for page refresh only) ----
  exportSessionPayload() {
    return {
      questions: this.questions,
      usedIds: [...this.usedIds],
    };
  }

  restoreSessionPayload(payload) {
    if (!payload || typeof payload !== "object") return;
    this.questions = Array.isArray(payload.questions) ? payload.questions : [];
    this.usedIds = new Set(Array.isArray(payload.usedIds) ? payload.usedIds : []);
  }

  resetToClean() {
    this.questions = [];
    this.usedIds.clear();
  }

  // ---- Querying & Anti-Repetition ----
  getAll() {
    return [...this.questions];
  }

  getRemaining() {
    return this.questions.filter((q) => !this.usedIds.has(q.id));
  }

  getStats() {
    const total = this.questions.length;
    const remaining = this.getRemaining().length;
    return { total, remaining, used: Math.max(0, total - remaining) };
  }

  // Draws up to `count` distinct UNUSED questions without marking them used yet.
  drawFresh(count = 3) {
    const remaining = this.getRemaining();
    if (remaining.length === 0) return [];
    return shuffleArray(remaining).slice(0, Math.min(count, remaining.length));
  }

  markUsed(id) {
    if (id) this.usedIds.add(id);
  }

  resetUsedPool() {
    this.usedIds.clear();
  }

  // ---- Fast Custom Authoring ----
  addQuestion({ text, answer = "", category = "Custom" }) {
    const cleanText = String(text || "").trim();
    if (!cleanText) return null;
    const q = {
      id: makeId("q"),
      text: cleanText,
      answer: String(answer || "").trim(),
      category: String(category || "Custom").trim() || "Custom",
    };
    this.questions.push(q);
    return q;
  }

  bulkImport(rawText, category = "Custom") {
    const parsed = parseBulkLines(rawText);
    const added = [];
    for (const item of parsed) {
      const q = this.addQuestion({ text: item.text, answer: item.answer, category });
      if (q) added.push(q);
    }
    return added;
  }

  updateQuestion(id, { text, answer }) {
    const cleanText = String(text || "").trim();
    if (!cleanText) return false;
    const q = this.questions.find((x) => x.id === id);
    if (!q) return false;
    q.text = cleanText;
    q.answer = String(answer || "").trim();
    return true;
  }

  moveQuestion(id, direction) {
    const idx = this.questions.findIndex((x) => x.id === id);
    if (idx === -1) return false;
    const target = idx + (direction < 0 ? -1 : 1);
    if (target < 0 || target >= this.questions.length) return false;
    [this.questions[idx], this.questions[target]] = [this.questions[target], this.questions[idx]];
    return true;
  }

  deleteQuestion(id) {
    const before = this.questions.length;
    this.questions = this.questions.filter((x) => x.id !== id);
    this.usedIds.delete(id);
    return this.questions.length !== before;
  }

  // ---- Opt-In Sample Pack Import ----
  importSamplePack(packId) {
    const pack = SAMPLE_PACKS.find((p) => p.id === packId);
    if (!pack) return 0;
    const existing = new Set(this.questions.map((q) => q.text.toLowerCase()));
    let added = 0;
    for (const item of pack.questions) {
      if (existing.has(item.text.toLowerCase())) continue;
      this.addQuestion({ text: item.text, answer: item.answer, category: pack.name });
      existing.add(item.text.toLowerCase());
      added++;
    }
    return added;
  }

  // ---- Reusable Saved Sets (localStorage) ----
  getSavedSets() {
    return [...this.savedSets];
  }

  saveCurrentAsSet(name) {
    const cleanName = String(name || "").trim();
    if (!cleanName || this.questions.length === 0) return null;
    const payload = this.questions.map(({ text, answer, category }) => ({ text, answer, category }));
    const existing = this.savedSets.find((s) => s.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) {
      existing.name = cleanName;
      existing.questions = payload;
      existing.updatedAt = new Date().toISOString();
      this._persistSavedSets();
      return existing;
    }
    const created = {
      id: makeId("set"),
      name: cleanName,
      questions: payload,
      updatedAt: new Date().toISOString(),
    };
    this.savedSets.unshift(created);
    this._persistSavedSets();
    return created;
  }

  loadSavedSet(setId, { replace = false } = {}) {
    const found = this.savedSets.find((s) => s.id === setId);
    if (!found) return 0;
    if (replace) {
      this.questions = [];
      this.usedIds.clear();
    }
    const existing = new Set(this.questions.map((q) => q.text.toLowerCase()));
    let added = 0;
    for (const item of found.questions) {
      if (existing.has(item.text.toLowerCase())) continue;
      this.addQuestion({ text: item.text, answer: item.answer, category: item.category || found.name });
      existing.add(item.text.toLowerCase());
      added++;
    }
    return added;
  }

  deleteSavedSet(setId) {
    const before = this.savedSets.length;
    this.savedSets = this.savedSets.filter((s) => s.id !== setId);
    if (this.savedSets.length !== before) {
      this._persistSavedSets();
      return true;
    }
    return false;
  }

  // ---- Safe JSON Export / Import (Schema-validated, capped, prototype-pollution safe) ----
  exportJSON(deckName = "My Pop Picker Questions") {
    return JSON.stringify(
      {
        version: 3,
        name: String(deckName || "My Pop Picker Questions").slice(0, 80),
        exportedAt: new Date().toISOString(),
        questions: this.questions.map(({ text, answer, category }) => ({ text, answer, category })),
      },
      null,
      2
    );
  }

  importJSON(jsonStr) {
    if (typeof jsonStr !== "string" || jsonStr.length > 512000) {
      throw new Error("JSON file is too large (max 500 KB).");
    }
    const parsed = JSON.parse(jsonStr, (key, value) => {
      if (key === "__proto__" || key === "constructor" || key === "prototype") return undefined;
      return value;
    });
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray(parsed.questions)
        ? parsed.questions
        : null;
    if (!list) throw new Error("Invalid JSON format. Expected an array or { questions: [...] }.");

    const existing = new Set(this.questions.map((q) => q.text.toLowerCase()));
    let count = 0;
    const MAX_IMPORT = 500;
    for (const item of list) {
      if (count >= MAX_IMPORT) break;
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rawText = typeof item.text === "string" ? item.text : typeof item.q === "string" ? item.q : "";
      const text = rawText.replace(/[\x00-\x1F\x7F]/g, "").trim().slice(0, 500);
      if (!text || existing.has(text.toLowerCase())) continue;

      const rawAns = typeof item.answer === "string" ? item.answer : typeof item.a === "string" ? item.a : "";
      const rawCat = typeof item.category === "string" ? item.category : "Imported";
      const answer = rawAns.replace(/[\x00-\x1F\x7F]/g, "").trim().slice(0, 500);
      const category = rawCat.replace(/[\x00-\x1F\x7F]/g, "").trim().slice(0, 60) || "Imported";

      this.addQuestion({ text, answer, category });
      existing.add(text.toLowerCase());
      count++;
    }
    return count;
  }
}
