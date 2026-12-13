// Pop Picker — Unlimited, Zero-Repetition Question Bank Engine
// Ships with 50 curated starter questions across 4 decks, supports single add,
// bulk paste import, JSON export/import, category filtering, and true per-session
// anti-repetition tracking (unused cards return to the pool!).

const STORAGE_KEY = "pp_question_bank_v2";

export const STARTER_CATEGORIES = [
  "Classroom Icebreakers",
  "General Knowledge & Trivia",
  "Critical Thinking & Quick Debate",
  "Tech & Problem Solving",
];

export const STARTER_QUESTIONS = [
  // ---- Classroom Icebreakers (15) ----
  { id: "ice_01", category: "Classroom Icebreakers", text: "If you could instantly master any skill overnight, what would it be and why?", answer: "" },
  { id: "ice_02", category: "Classroom Icebreakers", text: "What is one small win or good thing that happened to you this week?", answer: "" },
  { id: "ice_03", category: "Classroom Icebreakers", text: "If our class went on a field trip anywhere on Earth tomorrow, where should we go?", answer: "" },
  { id: "ice_04", category: "Classroom Icebreakers", text: "Are you a morning bird or a night owl, and what's your favorite time to study?", answer: "" },
  { id: "ice_05", category: "Classroom Icebreakers", text: "If you had to eat only one meal for an entire week, what would you pick?", answer: "" },
  { id: "ice_06", category: "Classroom Icebreakers", text: "What song, movie, or show would you recommend to everyone in this room?", answer: "" },
  { id: "ice_07", category: "Classroom Icebreakers", text: "If you could swap lives with any fictional character for a day, who would it be?", answer: "" },
  { id: "ice_08", category: "Classroom Icebreakers", text: "What is a hobby or talent you have that most classmates don't know about?", answer: "" },
  { id: "ice_09", category: "Classroom Icebreakers", text: "Would you rather explore the deepest ocean or travel to Mars? Why?", answer: "" },
  { id: "ice_10", category: "Classroom Icebreakers", text: "Describe your current mood using only a weather forecast!", answer: "" },
  { id: "ice_11", category: "Classroom Icebreakers", text: "If you could invent a brand-new school subject, what would it teach?", answer: "" },
  { id: "ice_12", category: "Classroom Icebreakers", text: "What is the best piece of advice someone has ever given you?", answer: "" },
  { id: "ice_13", category: "Classroom Icebreakers", text: "If animals could talk, which animal do you think would be the funniest?", answer: "" },
  { id: "ice_14", category: "Classroom Icebreakers", text: "What is one goal you want to accomplish before the end of this term?", answer: "" },
  { id: "ice_15", category: "Classroom Icebreakers", text: "Coffee, tea, smoothie, or water—what's your go-to focus drink?", answer: "" },

  // ---- General Knowledge & Trivia (15) ----
  { id: "trv_01", category: "General Knowledge & Trivia", text: "Which planet in our solar system has the most moons discovered so far?", answer: "Saturn (with over 140 confirmed moons)" },
  { id: "trv_02", category: "General Knowledge & Trivia", text: "What gas do plants primarily absorb from the atmosphere during photosynthesis?", answer: "Carbon dioxide (CO₂)" },
  { id: "trv_03", category: "General Knowledge & Trivia", text: "What is the largest ocean on Earth?", answer: "The Pacific Ocean" },
  { id: "trv_04", category: "General Knowledge & Trivia", text: "How many bones are in the adult human body?", answer: "206 bones" },
  { id: "trv_05", category: "General Knowledge & Trivia", text: "Which chemical element has the symbol 'Au' on the periodic table?", answer: "Gold (from Latin 'aurum')" },
  { id: "trv_06", category: "General Knowledge & Trivia", text: "In which country would you find the ancient city of Petra?", answer: "Jordan" },
  { id: "trv_07", category: "General Knowledge & Trivia", text: "What is the hardest naturally occurring mineral on Earth?", answer: "Diamond" },
  { id: "trv_08", category: "General Knowledge & Trivia", text: "Which organ in the human body produces insulin?", answer: "The pancreas" },
  { id: "trv_09", category: "General Knowledge & Trivia", text: "What is the capital city of Australia?", answer: "Canberra (not Sydney!)" },
  { id: "trv_10", category: "General Knowledge & Trivia", text: "Roughly how long does it take sunlight to travel from the Sun to Earth?", answer: "About 8 minutes and 20 seconds" },
  { id: "trv_11", category: "General Knowledge & Trivia", text: "Which famous scientist formulated the three laws of motion?", answer: "Sir Isaac Newton" },
  { id: "trv_12", category: "General Knowledge & Trivia", text: "What is the longest river in South America?", answer: "The Amazon River" },
  { id: "trv_13", category: "General Knowledge & Trivia", text: "What three primary colors of light combine to make white light?", answer: "Red, Green, and Blue (RGB)" },
  { id: "trv_14", category: "General Knowledge & Trivia", text: "Which continent has the highest number of countries?", answer: "Africa (54 recognized countries)" },
  { id: "trv_15", category: "General Knowledge & Trivia", text: "What is the boiling point of water at standard sea-level pressure in Celsius?", answer: "100°C (212°F)" },

  // ---- Critical Thinking & Quick Debate (10) ----
  { id: "deb_01", category: "Critical Thinking & Quick Debate", text: "Should schools replace traditional homework with project-based learning? Defend your stance in 30 seconds!", answer: "Tip: Ask for one pro and one potential drawback." },
  { id: "deb_02", category: "Critical Thinking & Quick Debate", text: "Is it better to be a specialist who masters one field or a generalist skilled in many?", answer: "" },
  { id: "deb_03", category: "Critical Thinking & Quick Debate", text: "Should AI tools be allowed during open-book exams? Why or why not?", answer: "" },
  { id: "deb_04", category: "Critical Thinking & Quick Debate", text: "Does social media bring people closer together or make us feel more isolated?", answer: "" },
  { id: "deb_05", category: "Critical Thinking & Quick Debate", text: "If a self-driving car has to make an emergency decision, who is responsible—the engineer, the owner, or the company?", answer: "" },
  { id: "deb_06", category: "Critical Thinking & Quick Debate", text: "Is failure more valuable than success when learning something new? Give a real example.", answer: "" },
  { id: "deb_07", category: "Critical Thinking & Quick Debate", text: "Should cities make all public transportation completely free? What would be the trade-offs?", answer: "" },
  { id: "deb_08", category: "Critical Thinking & Quick Debate", text: "Is a 4-day school or work week more productive than a 5-day week?", answer: "" },
  { id: "deb_09", category: "Critical Thinking & Quick Debate", text: "What makes a great team leader: listening first or making fast decisions?", answer: "" },
  { id: "deb_10", category: "Critical Thinking & Quick Debate", text: "If you could solve ONE global challenge with unlimited funding, which would you pick first and how?", answer: "" },

  // ---- Tech & Problem Solving (10) ----
  { id: "tch_01", category: "Tech & Problem Solving", text: "What does 'HTTP' stand for, and what does the 'S' in 'HTTPS' add?", answer: "HyperText Transfer Protocol; 'S' adds Secure encryption (TLS/SSL)." },
  { id: "tch_02", category: "Tech & Problem Solving", text: "Explain the difference between RAM and permanent storage (SSD/HDD) using a desk analogy.", answer: "RAM is your workspace desk (fast, temporary); SSD/HDD is your filing cabinet (long-term)." },
  { id: "tch_03", category: "Tech & Problem Solving", text: "You have a bug that only happens sometimes. What is your very first debugging step?", answer: "Reproduce it reliably and isolate the exact inputs/conditions." },
  { id: "tch_04", category: "Tech & Problem Solving", text: "In binary, what decimal number does 1010 represent?", answer: "10 (8 + 0 + 2 + 0)" },
  { id: "tch_05", category: "Tech & Problem Solving", text: "Why is strong password reuse across different websites a major security risk?", answer: "A breach on one site lets attackers try the same credentials everywhere (credential stuffing)." },
  { id: "tch_06", category: "Tech & Problem Solving", text: "What is an API? Explain it like you're talking to a friend in a restaurant.", answer: "A waiter taking your request to the kitchen (server) and bringing back the response." },
  { id: "tch_07", category: "Tech & Problem Solving", text: "Why does binary search beat linear search on a sorted list of 1,000,000 items?", answer: "Binary search halves the search space each step (~20 steps max vs up to 1,000,000)." },
  { id: "tch_08", category: "Tech & Problem Solving", text: "Name two everyday examples of automation that save people time.", answer: "Examples: email filters, thermostat schedules, CI/CD builds, auto-backups." },
  { id: "tch_09", category: "Tech & Problem Solving", text: "What is the purpose of version control like Git when working on a team project?", answer: "Tracks history, enables safe branching/merging, and lets teams collaborate without overwriting work." },
  { id: "tch_10", category: "Tech & Problem Solving", text: "If a website loads slowly on mobile phones, name two things you would check first.", answer: "Image file sizes, unminified scripts, network waterfall, or excessive API calls." },
];

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export class QuestionBank {
  constructor() {
    this.customQuestions = [];
    this.removedStarterIds = new Set();
    this.editedStarters = {}; // id -> { text, category, answer }
    this.usedIds = new Set();
    this.activeDeck = "all"; // 'all' | 'custom' | category string
    this._load();
  }

  _load() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (raw && typeof raw === "object") {
        this.customQuestions = Array.isArray(raw.customQuestions) ? raw.customQuestions : [];
        this.removedStarterIds = new Set(Array.isArray(raw.removedStarterIds) ? raw.removedStarterIds : []);
        this.editedStarters = raw.editedStarters && typeof raw.editedStarters === "object" ? raw.editedStarters : {};
        if (typeof raw.activeDeck === "string") this.activeDeck = raw.activeDeck;
      }
    } catch {}
  }

  _save() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          customQuestions: this.customQuestions,
          removedStarterIds: [...this.removedStarterIds],
          editedStarters: this.editedStarters,
          activeDeck: this.activeDeck,
        })
      );
    } catch {}
  }

  setUsedIds(ids) {
    this.usedIds = new Set(Array.isArray(ids) ? ids : []);
  }

  getUsedIds() {
    return [...this.usedIds];
  }

  setActiveDeck(deck) {
    this.activeDeck = deck || "all";
    this._save();
  }

  getAllQuestions() {
    const starters = STARTER_QUESTIONS
      .filter((q) => !this.removedStarterIds.has(q.id))
      .map((q) => {
        const edited = this.editedStarters[q.id];
        return {
          ...q,
          ...(edited || {}),
          isCustom: false,
        };
      });
    const customs = this.customQuestions.map((q) => ({ ...q, isCustom: true }));
    return [...customs, ...starters];
  }

  getCategories() {
    const set = new Set(STARTER_CATEGORIES);
    for (const q of this.getAllQuestions()) {
      if (q.category) set.add(q.category);
    }
    return [...set];
  }

  getDeckQuestions(deck = this.activeDeck) {
    const all = this.getAllQuestions();
    if (deck === "all") return all;
    if (deck === "custom") return all.filter((q) => q.isCustom);
    return all.filter((q) => q.category === deck);
  }

  getUnusedQuestions(deck = this.activeDeck) {
    return this.getDeckQuestions(deck).filter((q) => !this.usedIds.has(q.id));
  }

  getStats(deck = this.activeDeck) {
    const total = this.getDeckQuestions(deck).length;
    const unused = this.getUnusedQuestions(deck).length;
    return { total, unused, used: Math.max(0, total - unused) };
  }

  // Draw up to `count` distinct UNUSED questions without marking them used yet!
  // For 3 Mystery Cards: caller calls markUsed(chosenQuestion.id) only on the chosen card,
  // automatically returning the other 2 cards to the unused pool.
  drawFresh(count = 3, deck = this.activeDeck) {
    const unused = this.getUnusedQuestions(deck);
    if (unused.length === 0) return [];
    return shuffleArray(unused).slice(0, Math.min(count, unused.length));
  }

  markUsed(questionId) {
    if (!questionId) return;
    this.usedIds.add(questionId);
  }

  resetUsedPool() {
    this.usedIds.clear();
  }

  addQuestion({ text, category = "My Custom Questions", answer = "" }) {
    const cleanText = String(text || "").trim();
    if (!cleanText) return null;
    const cleanCat = String(category || "").trim() || "My Custom Questions";
    const cleanAns = String(answer || "").trim();
    const q = {
      id: "cust_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7),
      category: cleanCat,
      text: cleanText,
      answer: cleanAns,
      isCustom: true,
    };
    this.customQuestions.unshift(q);
    this._save();
    return q;
  }

  bulkImport(rawText, category = "My Custom Questions") {
    const lines = String(rawText || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const added = [];
    for (const line of lines) {
      // Optional `Question | Answer` pipe syntax
      const parts = line.split("|");
      const text = parts[0].replace(/^\d+[.)]\s*/, "").trim();
      const answer = parts.length > 1 ? parts.slice(1).join("|").trim() : "";
      if (!text) continue;
      const q = this.addQuestion({ text, category, answer });
      if (q) added.push(q);
    }
    return added;
  }

  updateQuestion(id, { text, category, answer }) {
    const cleanText = String(text || "").trim();
    if (!cleanText) return false;
    const cleanCat = String(category || "").trim() || "My Custom Questions";
    const cleanAns = String(answer || "").trim();

    const customIdx = this.customQuestions.findIndex((q) => q.id === id);
    if (customIdx !== -1) {
      this.customQuestions[customIdx] = {
        ...this.customQuestions[customIdx],
        text: cleanText,
        category: cleanCat,
        answer: cleanAns,
      };
      this._save();
      return true;
    }

    if (STARTER_QUESTIONS.some((q) => q.id === id)) {
      this.editedStarters[id] = { text: cleanText, category: cleanCat, answer: cleanAns };
      this._save();
      return true;
    }
    return false;
  }

  deleteQuestion(id) {
    const before = this.customQuestions.length;
    this.customQuestions = this.customQuestions.filter((q) => q.id !== id);
    if (this.customQuestions.length !== before) {
      this.usedIds.delete(id);
      this._save();
      return true;
    }
    if (STARTER_QUESTIONS.some((q) => q.id === id)) {
      this.removedStarterIds.add(id);
      this.usedIds.delete(id);
      this._save();
      return true;
    }
    return false;
  }

  restoreStarterDecks() {
    this.removedStarterIds.clear();
    this.editedStarters = {};
    this._save();
  }

  exportJSON() {
    return JSON.stringify(
      {
        version: 2,
        exportedAt: new Date().toISOString(),
        questions: this.getAllQuestions().map(({ id, category, text, answer, isCustom }) => ({
          id,
          category,
          text,
          answer,
          isCustom,
        })),
      },
      null,
      2
    );
  }

  importJSON(jsonStr) {
    const parsed = JSON.parse(jsonStr);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.questions) ? parsed.questions : null;
    if (!list) throw new Error("Invalid JSON format. Expected an array or { questions: [...] }.");
    let importedCount = 0;
    const existingTexts = new Set(this.getAllQuestions().map((q) => q.text.toLowerCase()));
    for (const item of list) {
      const text = String(item?.text || item?.q || "").trim();
      if (!text || existingTexts.has(text.toLowerCase())) continue;
      const category = String(item?.category || "Imported Deck").trim();
      const answer = String(item?.answer || item?.a || "").trim();
      this.addQuestion({ text, category, answer });
      existingTexts.add(text.toLowerCase());
      importedCount++;
    }
    return importedCount;
  }
}
