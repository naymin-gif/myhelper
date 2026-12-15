// ToneHelper app
// --------------
// Everything the app does on your phone: presets, the draft, asking the
// Worker for a rewrite, the clarify question, and copying the result.

// ---- The choices for each preset part. Add your own to these lists. ----
const OPTIONS = {
  who: ["Friend", "Classmate", "Professor", "CCA leader", "Vendor", "Boss", "Other"],
  tone: ["Casual", "Polite", "Formal"],
  channel: ["Telegram", "WhatsApp", "Email"],
  length: ["Short and to the point", "Detailed"],
};

// ---- Starter presets, shown the first time the app opens ----
const STARTER_COMBOS = [
  { name: "Prof email", who: "Professor", tone: "Formal", channel: "Email", length: "Short and to the point", notes: "" },
  { name: "Friend chat", who: "Friend", tone: "Casual", channel: "Telegram", length: "Short and to the point", notes: "" },
  { name: "CCA leader", who: "CCA leader", tone: "Polite", channel: "Telegram", length: "Short and to the point", notes: "" },
  { name: "Vendor email", who: "Vendor", tone: "Polite", channel: "Email", length: "Short and to the point", notes: "" },
];

// ---- Saving things on this phone (localStorage) ----
const store = {
  get(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem("tonehelper." + key));
      return value ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    localStorage.setItem("tonehelper." + key, JSON.stringify(value));
  },
};

let combos = store.get("combos", null) || structuredClone(STARTER_COMBOS);
let settings = store.get("settings", { workerUrl: "", passcode: "" });
let selectedName = store.get("selected", combos[0] ? combos[0].name : "");

// What the current rewrite is about, so we can answer questions or polish again.
let lastRequest = null;

const $ = (id) => document.getElementById(id);

// ---------- Presets ----------

function fillSelect(select, values) {
  select.innerHTML = "";
  for (const value of values) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    select.append(option);
  }
}

function currentPreset() {
  const who = $("who").value === "Other" ? $("who-other").value.trim() || "someone" : $("who").value;
  return {
    who,
    tone: $("tone").value,
    channel: $("channel").value,
    length: $("length").value,
    notes: $("notes").value.trim(),
  };
}

function showPreset(combo) {
  const knownWho = OPTIONS.who.includes(combo.who);
  $("who").value = knownWho ? combo.who : "Other";
  $("who-other").value = knownWho ? "" : combo.who;
  $("tone").value = combo.tone;
  $("channel").value = combo.channel;
  $("length").value = combo.length;
  $("notes").value = combo.notes || "";
  updateSummary();
}

function updateSummary() {
  $("who-other-label").hidden = $("who").value !== "Other";
  const p = currentPreset();
  $("preset-summary").textContent = `${p.who} · ${p.tone} · ${p.channel} · ${p.length.toLowerCase()}`;
}

function renderCombos() {
  const list = $("combo-list");
  list.innerHTML = "";
  for (const combo of combos) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.textContent = combo.name;
    chip.setAttribute("role", "radio");
    chip.setAttribute("aria-checked", String(combo.name === selectedName));
    chip.addEventListener("click", () => {
      selectedName = combo.name;
      store.set("selected", selectedName);
      showPreset(combo);
      renderCombos();
    });
    list.append(chip);
  }
  if (!combos.length) {
    list.textContent = "No presets yet. Use Adjust below and save one.";
  }
}

function markCustom() {
  // Changing a part by hand means no saved preset is selected any more.
  selectedName = "";
  store.set("selected", "");
  renderCombos();
  updateSummary();
}

function saveCombo() {
  const name = prompt("Name this preset (e.g. Prof email):");
  if (!name || !name.trim()) return;
  const combo = { name: name.trim().slice(0, 30), ...currentPreset() };
  combos = combos.filter((c) => c.name !== combo.name).concat(combo);
  store.set("combos", combos);
  selectedName = combo.name;
  store.set("selected", selectedName);
  renderCombos();
}

// ---------- Asking for a rewrite ----------

async function rewrite({ polish = false, answers = [] } = {}) {
  const draft = $("draft").value.trim();
  if (!draft) {
    setStatus("Write a draft first.");
    $("draft").focus();
    return;
  }
  lastRequest = {
    draft,
    replyTo: $("reply-to").value.trim(),
    preset: currentPreset(),
    answers,
    polish,
  };
  await send(lastRequest);
}

async function send(request) {
  setBusy(true, request.polish ? "Polishing with the best model…" : "Rewriting…");
  $("question-card").hidden = true;
  try {
    const answer = settings.workerUrl ? await callWorker(request) : await fakeAnswer(request);
    if (answer.status === "question" && answer.question) {
      showQuestion(answer.question);
    } else {
      showResult(answer);
    }
    setStatus("");
  } catch (error) {
    setStatus(error.message || "Something went wrong. Please try again.");
  } finally {
    setBusy(false);
  }
}

async function callWorker(request) {
  let response;
  try {
    response = await fetch(settings.workerUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Passcode": settings.passcode },
      body: JSON.stringify(request),
    });
  } catch {
    throw new Error("Couldn't reach your Worker. Check your internet and the address in Settings.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `The Worker answered with an error (${response.status}).`);
  }
  return data;
}

// Demo mode: fake answers so you can try the app before the Worker is set up.
async function fakeAnswer(request) {
  await new Promise((resolve) => setTimeout(resolve, 700));
  const words = request.draft.split(/\s+/).length;
  if (words < 4 && !request.answers.length) {
    return { status: "question", question: "(Demo) Your draft is very short. What would you like to say?" };
  }
  const { who, tone, channel } = request.preset;
  const greeting = tone === "Casual" ? "Hey!" : who === "Professor" ? "Dear Professor," : "Hello,";
  const subject = channel === "Email" ? "Subject: (demo subject)\n\n" : "";
  const extra = request.answers.length ? `\n\n(${request.answers.map((a) => a.answer).join(" ")})` : "";
  return {
    status: "rewrite",
    rewrite: `${subject}${greeting}\n\n${request.draft}${extra}\n\n(This is a demo answer. Add your Worker in Settings to get real rewrites.)`,
    changes: ["Demo mode: no real changes were made.", `The preset was: ${who}, ${tone}, ${channel}.`],
    model: request.polish ? "best" : "standard",
  };
}

// ---------- Showing results ----------

function showQuestion(question) {
  $("result-card").hidden = true;
  $("question-text").textContent = question;
  $("answer").value = "";
  $("question-card").hidden = false;
  $("question-card").dataset.question = question;
  $("answer").focus();
}

function answerQuestion(skip) {
  const question = $("question-card").dataset.question;
  const answer = skip ? "I'd rather not say. Please write the best message you can without it." : $("answer").value.trim();
  if (!answer) {
    $("answer").focus();
    return;
  }
  const answers = [...lastRequest.answers, { question, answer }];
  lastRequest = { ...lastRequest, answers };
  send(lastRequest);
}

function showResult(answer) {
  $("result-text").textContent = answer.rewrite;
  $("model-badge").textContent = answer.model === "best" ? "Best model" : "Standard";
  const list = $("changes");
  list.innerHTML = "";
  for (const change of answer.changes || []) {
    const item = document.createElement("li");
    item.textContent = change;
    list.append(item);
  }
  $("changes-box").hidden = !(answer.changes || []).length;
  $("polish-again").hidden = answer.model === "best";
  $("result-card").hidden = false;
  $("result-card").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function copyResult() {
  const text = $("result-text").textContent;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Older phones: select the text so you can copy it by hand.
    const range = document.createRange();
    range.selectNodeContents($("result-text"));
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.execCommand("copy");
  }
  $("copy").textContent = "Copied ✓";
  setTimeout(() => ($("copy").textContent = "Copy"), 1500);
}

function setBusy(busy, message) {
  for (const id of ["rewrite", "polish", "polish-again", "send-answer", "skip-question"]) {
    $(id).disabled = busy;
  }
  if (busy) setStatus(message);
}

function setStatus(message) {
  $("status").textContent = message;
}

// ---------- Settings ----------

function openSettings() {
  $("worker-url").value = settings.workerUrl;
  $("passcode").value = settings.passcode;
  renderManageList();
  $("settings").returnValue = "";
  $("settings").showModal();
}

function renderManageList() {
  const list = $("manage-combos");
  list.innerHTML = "";
  for (const combo of combos) {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = `${combo.name}: ${combo.who}, ${combo.tone}, ${combo.channel}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "link-button";
    remove.textContent = "Delete";
    remove.addEventListener("click", () => {
      combos = combos.filter((c) => c !== combo);
      store.set("combos", combos);
      renderManageList();
      renderCombos();
    });
    item.append(name, remove);
    list.append(item);
  }
}

$("settings").addEventListener("close", () => {
  if ($("settings").returnValue !== "save") return;
  settings = {
    workerUrl: $("worker-url").value.trim(),
    passcode: $("passcode").value,
  };
  store.set("settings", settings);
  updateDemoBanner();
});

function updateDemoBanner() {
  $("demo-banner").hidden = Boolean(settings.workerUrl);
}

// ---------- Start ----------

fillSelect($("who"), OPTIONS.who);
fillSelect($("tone"), OPTIONS.tone);
fillSelect($("channel"), OPTIONS.channel);
fillSelect($("length"), OPTIONS.length);
showPreset(combos.find((c) => c.name === selectedName) || combos[0] || STARTER_COMBOS[0]);
renderCombos();
updateDemoBanner();

for (const id of ["who", "tone", "channel", "length"]) $(id).addEventListener("change", markCustom);
for (const id of ["who-other", "notes"]) $(id).addEventListener("input", markCustom);
$("save-combo").addEventListener("click", saveCombo);
$("rewrite").addEventListener("click", () => rewrite());
$("polish").addEventListener("click", () => rewrite({ polish: true }));
$("polish-again").addEventListener("click", () => lastRequest && send({ ...lastRequest, polish: true }));
$("send-answer").addEventListener("click", () => answerQuestion(false));
$("skip-question").addEventListener("click", () => answerQuestion(true));
$("answer").addEventListener("keydown", (event) => event.key === "Enter" && answerQuestion(false));
$("copy").addEventListener("click", copyResult);
$("open-settings").addEventListener("click", openSettings);
document.querySelector("[data-open-settings]").addEventListener("click", openSettings);
$("reset-combos").addEventListener("click", () => {
  const names = new Set(combos.map((c) => c.name));
  combos = combos.concat(structuredClone(STARTER_COMBOS).filter((c) => !names.has(c.name)));
  store.set("combos", combos);
  renderManageList();
  renderCombos();
});

// Lets the app open even without internet, and makes it installable.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
