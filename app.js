const main = document.querySelector("#main");
const dialog = document.querySelector("#action-dialog");
const figureDialog = document.querySelector("#figure-dialog");
const restore = document.querySelector("#restore-file");
const letters = ["A", "B", "C", "D"];
const storageKey = "endo-exam/v1";
const clean = () => ({ version: 1, active: "", sessions: {}, wrong: {}, favorites: {}, notes: {} });

let questions = new Map();
let years = [];
let classification = null;
const decks = { topic: new Map(), tag: new Map() };
let evidence = {};
let optionReviews = {};
const supportingData = {
  evidence: { status: "pending", request: null },
  "option-reviews": { status: "pending", request: null },
};
let exportingNotes = false;
const markdownLoadError = "詳解暫時無法載入。請連線後再次點選匯出 Markdown。";
let data = clean();
let reviewFilter = "wrong";
let disputeYear = "";
let resultFilter = "all";
let navigatorOpen = window.matchMedia("(min-width: 900px)").matches;
let noteOpen = "";
let confirmAction;
const prefs = { year: 115, annualMode: "practice", mixMode: "practice", mixYears: [], size: 30 };
const modeName = { practice: "練習", exam: "模擬考" };

const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[c]);
const attr = value => escape(value);
const timestamp = () => new Date().toISOString();
const current = () => data.sessions[data.active];
const sortIds = ids => [...ids].sort((a, b) => questions.get(b).year - questions.get(a).year || questions.get(a).number - questions.get(b).number);

function announce(message) {
  document.querySelector("#announcement").textContent = message;
}

function storageError(message = "") {
  const element = document.querySelector("#storage-warning");
  element.textContent = message;
  element.hidden = !message;
}

function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(data));
    storageError();
    return true;
  } catch {
    storageError("目前無法儲存到瀏覽器。請先在「我的」匯出備份，再關閉本頁。");
    return false;
  }
}

function record(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

function dateValue(value) {
  return typeof value === "string" && value.length <= 30 && Number.isFinite(Date.parse(value));
}

function checkedChoice(value, question) {
  return Array.isArray(value) && value.every(letter => letters.includes(letter)) &&
    new Set(value).size === value.length && (question.type === "multiple" || value.length <= 1);
}

function validateBackup(value) {
  if (!record(value) || value.version !== 1 || typeof value.active !== "string" ||
     !["sessions", "wrong", "favorites", "notes"].every(key => record(value[key]))) {
    throw new Error("檔案格式與此題庫的備份不符。");
  }
  const rebuilt = clean();
  const invalid = () => { throw new Error("備份內有無法辨識的題目或紀錄。"); };
  for (const [id, info] of Object.entries(value.wrong)) {
    if (!questions.has(id) || !record(info) || !Number.isSafeInteger(info.count) || info.count < 1 ||
        !dateValue(info.last) || (info.resolved && !dateValue(info.resolved))) invalid();
    rebuilt.wrong[id] = { count: info.count, last: info.last, resolved: info.resolved || "" };
    if (info.lastChoice !== undefined) {
      if (!checkedChoice(info.lastChoice, questions.get(id)) || !info.lastChoice.length) invalid();
      rebuilt.wrong[id].lastChoice = [...info.lastChoice];
    }
  }
  for (const [id, saved] of Object.entries(value.favorites)) {
    if (!questions.has(id) || saved !== true) invalid();
    rebuilt.favorites[id] = true;
  }
  for (const [id, note] of Object.entries(value.notes)) {
    if (!questions.has(id) || typeof note !== "string" || note.length > 12000) invalid();
    if (note.trim()) rebuilt.notes[id] = note;
  }
  for (const [key, session] of Object.entries(value.sessions)) {
    if (!record(session) || !Object.hasOwn(modeName, session.mode) || !Array.isArray(session.ids) ||
        session.ids.length < 1 || session.ids.length > questions.size || new Set(session.ids).size !== session.ids.length ||
        !session.ids.every(id => questions.has(id)) || !record(session.choices) || !record(session.revealed) ||
        !Number.isInteger(session.index) || session.index < 0 || session.index >= session.ids.length ||
        !dateValue(session.updated) || typeof session.finished !== "boolean" ||
        !["year", "mix", "wrong", "topic", "tag"].includes(session.kind)) invalid();
    const ids = [...session.ids];
    const actualYears = [...new Set(ids.map(id => questions.get(id).year))].sort((a, b) => a - b);
    let deckYears = actualYears;
    if (session.kind === "year" && (actualYears.length !== 1 || ids.length !== 50 ||
        key !== `year:${actualYears[0]}:${session.mode}` ||
        ids.some((id, index) => questions.get(id).number !== index + 1))) invalid();
    if (session.kind === "mix") {
      if (!Array.isArray(session.years) || session.years.length < 2 ||
          !session.years.every((year, index, list) => years.includes(year) && (!index || list[index - 1] < year)) ||
          !actualYears.every(year => session.years.includes(year)) ||
          key !== `mix:${session.years.join(",")}:${ids.length}:${session.mode}`) invalid();
      deckYears = [...session.years];
    }
    if (session.kind === "wrong" && (key !== "wrong:practice" || session.mode !== "practice")) invalid();
    if (isThemed(session) && (session.mode !== "practice" || typeof session.scope !== "string" ||
        !session.scope.trim() || session.scope.length > 100 || /[\uD800-\uDFFF]/u.test(session.scope) ||
        key !== `${session.kind}:${session.scope}`)) invalid();
    const choices = {};
    const revealed = {};
    for (const [id, answer] of Object.entries(session.choices)) {
      if (!ids.includes(id) || !checkedChoice(answer, questions.get(id))) invalid();
      if (answer.length) choices[id] = [...answer].sort();
    }
    for (const [id, shown] of Object.entries(session.revealed)) {
      if (session.mode !== "practice" || !choices[id] || shown !== true) invalid();
      revealed[id] = true;
    }
    rebuilt.sessions[key] = {
      kind: session.kind, mode: session.mode, years: deckYears, ids, choices, revealed,
      ...(isThemed(session) ? { scope: session.scope } : {}),
      index: session.index, updated: session.updated, finished: session.finished,
    };
  }
  if (value.active && !Object.hasOwn(rebuilt.sessions, value.active)) invalid();
  rebuilt.active = value.active;
  return rebuilt;
}

function loadStorage() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) data = validateBackup(JSON.parse(saved));
  } catch {
    storageError("讀取本機紀錄失敗。你仍可作答，也可以在「我的」匯入最近的備份。");
  }
}

function nameOf(session) {
  if (isThemed(session)) return escape(decks[session.kind].get(session.scope)?.label || session.scope);
  if (session.kind === "year") return `${session.years[0]} 年度`;
  if (session.kind === "mix") return "歷屆混卷";
  return "錯題重練";
}

function shuffle(ids) {
  for (let i = ids.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return ids;
}

function selected(session, id) {
  const answer = session.choices[id] || [];
  return session.mode === "practice" && !session.revealed[id] ? [] : answer;
}

function offered(question) {
  if (question.creditAll) return "本題均給分";
  if (question.acceptedAnswers) return question.acceptedAnswers.map(set => set.join("、")).join(" 或 ");
  return question.answers.join("、");
}

function assess(question, choice) {
  if (!choice.length) return "blank";
  if (question.creditAll) return "correct";
  const valid = question.acceptedAnswers || [question.answers];
  return valid.some(answer => answer.length === choice.length && answer.every(letter => choice.includes(letter))) ? "correct" : "wrong";
}

function recordAnswer(question, answer) {
  const outcome = assess(question, answer);
  if (outcome === "wrong") {
    data.wrong[question.id] = { count: (data.wrong[question.id]?.count || 0) + 1, last: timestamp(), resolved: "", lastChoice: [...answer] };
  } else if (outcome === "correct" && data.wrong[question.id]) {
    data.wrong[question.id].resolved = timestamp();
  }
}

function confirmed(title, copy, label, callback) {
  confirmAction = callback;
  document.querySelector("#dialog-title").textContent = title;
  document.querySelector("#dialog-copy").textContent = copy;
  document.querySelector("#dialog-confirm").textContent = label;
  dialog.returnValue = "cancel";
  dialog.showModal();
}

function goto(route) {
  if (location.hash === "#" + route) render(true);
  else location.hash = route;
}

function activate(key, view) {
  data.active = key;
  const session = current();
  session.updated = timestamp();
  resultFilter = "all";
  noteOpen = "";
  save();
  goto(sessionRoute(session, view || (session.finished ? "result" : "session")));
}

function newSession(kind, mode, ids, years, scope) {
  return {
    kind, mode, ids, years, ...(scope ? { scope } : {}), index: 0, updated: timestamp(),
    choices: {}, revealed: {}, finished: false,
  };
}

function start(kind, settings) {
  const { key, mode, deckYears, ids } = settings;
  const create = () => {
    data.sessions[key] = newSession(kind, mode, ids, deckYears, settings.scope);
    activate(key, "session");
  };
  const previous = data.sessions[key];
  if (previous && !previous.finished) {
    confirmed("重新開始這份試卷？", "這份試卷的作答進度會重設。這段期間留下的錯題、收藏和筆記會繼續保留。", "重新開始", create);
  } else {
    create();
  }
}

function annualSettings() {
  const ids = [...questions.values()].filter(q => q.year === prefs.year).map(q => q.id);
  return { key: `year:${prefs.year}:${prefs.annualMode}`, mode: prefs.annualMode, deckYears: [prefs.year], ids };
}

function mixSettings(draw = false) {
  const ids = [...questions.values()].filter(q => prefs.mixYears.includes(q.year)).map(q => q.id);
  const available = ids.length;
  const size = Number(prefs.size);
  const valid = prefs.mixYears.length >= 2 && Number.isInteger(size) && size >= 1 && size <= available;
  return {
    key: `mix:${prefs.mixYears.join(",")}:${size}:${prefs.mixMode}`,
    mode: prefs.mixMode, deckYears: [...prefs.mixYears], valid, available,
    ids: draw && valid ? shuffle(ids).slice(0, size) : [],
  };
}

function button(label, action, className = "secondary", attributes = "") {
  return `<button class="button ${className}" data-action="${action}" ${attributes}>${label}</button>`;
}

function modeControl(name, mode) {
  return `<div class="segmented" role="group" aria-label="作答模式">${["practice", "exam"].map(key =>
    `<label><input type="radio" name="${name}" value="${key}" ${mode === key ? "checked" : ""}><span>${modeName[key]}</span></label>`
  ).join("")}</div>`;
}

function yearControl(kind) {
  return `<div class="years" role="group" aria-label="${kind === "year" ? "考卷年度" : "混卷年度"}">${years.map(year => {
    const isAnnual = kind === "year";
    const checked = isAnnual ? year === prefs.year : prefs.mixYears.includes(year);
    return `<label><input type="${isAnnual ? "radio" : "checkbox"}" name="${kind}-years" value="${year}" ${checked ? "checked" : ""}><span>${year}</span></label>`;
  }).join("")}</div>`;
}

function resumeOrStart(key, launch) {
  const existing = data.sessions[key];
  return `${existing ? button(existing.finished ? "查看上次結果" : "繼續作答", "resume", "primary", `data-key="${attr(key)}"`) : ""}
    ${button(existing ? (existing.finished ? "再做一次" : "重新開始") : "開始作答", launch, existing ? "secondary" : "primary")}`;
}

function isThemed(session) {
  return session.kind === "topic" || session.kind === "tag";
}

function indexTopics(catalog) {
  const topics = new Map(Object.entries(catalog.topics).map(([scope, label]) => [scope, { label, ids: [] }]));
  const tags = new Map();
  for (const id of questions.keys()) {
    const item = catalog.questions[id];
    topics.get(item.topic).ids.push(id);
    for (const tag of item.tags) {
      if (!tags.has(tag)) tags.set(tag, { label: tag, ids: [] });
      tags.get(tag).ids.push(id);
    }
  }
  decks.topic = topics;
  decks.tag = tags;
  classification = catalog.questions;
}

function sessionRoute(session, view) {
  if (!isThemed(session)) return view;
  return `${session.kind}/${encodeURIComponent(session.scope)}${view === "result" ? "/result" : ""}`;
}

function deckLink(kind, scope) {
  const session = data.sessions[`${kind}:${scope}`];
  return "#" + sessionRoute({ kind, scope }, session?.finished ? "result" : "session");
}

function renderTopics() {
  const cards = [...decks.topic].map(([scope, deck]) => {
    const session = data.sessions[`topic:${scope}`];
    const progress = session ? (session.finished ? "已完成" : `已答 ${progressCount(session)} 題`) : "";
    return `<a class="panel topic-card" href="${attr(deckLink("topic", scope))}">
      <strong>${escape(deck.label)}</strong><span>${progress ? progress + " · " : ""}${deck.ids.length} 題</span>
    </a>`;
  }).join("");
  return `<header class="page-title"><a class="back-link" href="#home">‹ 題庫</a><h1>依主題練習</h1></header>
    ${classification ? `<div class="topic-grid">${cards}</div>` : topicLoadError()}`;
}

function topicLoadError() {
  return `<section class="panel empty" role="alert"><p>主題資料暫時無法載入。</p>
    ${button("重新載入", "reload-topics", "secondary")}</section>`;
}

function relatedPractice(id) {
  const item = classification?.[id];
  if (!item) return "";
  const link = (kind, scope, label) =>
    `<a class="study-chip ${kind}" href="${attr(deckLink(kind, scope))}">${escape(label)}</a>`;
  return `<nav class="study-links" aria-label="依主題或標籤練習">
    ${link("topic", item.topic, decks.topic.get(item.topic).label)}
    ${item.tags.map(tag => link("tag", tag, tag)).join("")}
  </nav>`;
}

function startDeck(kind, scope) {
  const deck = decks[kind].get(scope);
  const ids = shuffle([...deck.ids]);
  const origin = main.querySelector(".explanation")?.dataset.questionId;
  if (ids.length > 1 && ids[0] === origin) ids.push(ids.shift());
  const deckYears = [...new Set(ids.map(id => questions.get(id).year))].sort((a, b) => a - b);
  return newSession(kind, "practice", ids, deckYears, scope);
}

function renderHome() {
  const active = Object.entries(data.sessions).filter(([, session]) => !session.finished)
    .sort((a, b) => b[1].updated.localeCompare(a[1].updated))[0];
  return `<section class="hero">
    <div class="hero-copy">
      <h1>牙髓病科<span>專科筆試題庫</span></h1>
    </div>
    <dl class="hero-stats">
      <div><dt>歷屆試卷</dt><dd>${years.length}<span> 份</span></dd></div>
      <div><dt>歷屆試題</dt><dd>${questions.size}<span> 題</span></dd></div>
    </dl>
  </section>
  ${active ? `<section class="resume-panel" aria-label="繼續上次作答">
    <div><strong>${nameOf(active[1])}</strong> <span>${modeName[active[1].mode]} · 第 ${active[1].index + 1} / ${active[1].ids.length} 題</span></div>
    ${button("繼續上次作答 <span aria-hidden='true'>→</span>", "resume", "primary", `data-key="${attr(active[0])}"`)}
  </section>` : ""}
  <a class="panel topic-entry" href="#topics"><h2>依主題練習</h2><span>${classification ? decks.topic.size + " 個主題 " : ""}<span aria-hidden="true">→</span></span></a>
  <div class="exam-grid">
    <section class="panel exam-card">
      <div class="card-title"><h2>歷屆試卷</h2><span>50 題</span></div>
      ${yearControl("year")}
      <div class="setup-controls">
        ${modeControl("annual-mode", prefs.annualMode)}
        <div id="annual-actions" class="actions">${resumeOrStart(annualSettings().key, "start-annual")}</div>
      </div>
    </section>
    <section class="panel exam-card">
      <div class="card-title"><h2>歷屆混卷</h2>
        ${button(prefs.mixYears.length === years.length ? "取消全選" : "全選年度", "toggle-years", "text")}
      </div>
      ${yearControl("mix")}
      <div class="mix-fields">
        <label class="amount" for="mix-size"><input id="mix-size" type="number" min="1" max="${mixSettings().available || 500}" value="${attr(prefs.size)}" inputmode="numeric" required><span>題</span></label>
        ${modeControl("mix-mode", prefs.mixMode)}
      </div>
      <div id="mix-status" class="help">${mixMessage()}</div>
      <div id="mix-actions" class="actions">${mixSettings().valid ? resumeOrStart(mixSettings().key, "start-mix") : button("開始作答", "start-mix", "primary", "disabled")}</div>
    </section>
  </div>
  <details class="mode-help"><summary>練習與模擬考的差別</summary><p>練習會逐題顯示答案，複選題需先確認。模擬考會在交卷後顯示答案與詳解。</p></details>`;
}

function mixMessage() {
  const mix = mixSettings();
  if (prefs.mixYears.length < 2) return "混卷請選擇至少 2 個年度。";
  if (!mix.valid) return `請輸入 1–${mix.available} 題。`;
  return `可抽 ${mix.available} 題`;
}

function refreshSetup() {
  document.querySelector("#annual-actions").innerHTML = resumeOrStart(annualSettings().key, "start-annual");
  const mix = mixSettings();
  document.querySelector("#mix-size").max = mix.available || 500;
  document.querySelector("#mix-status").textContent = mixMessage();
  document.querySelector("#mix-actions").innerHTML = mix.valid
    ? resumeOrStart(mix.key, "start-mix")
    : button("開始作答", "start-mix", "primary", "disabled");
}

function questionNumber(question) {
  return `${question.year} 年度 · 第 ${question.number} 題`;
}

function favoriteButton(id) {
  const saved = Boolean(data.favorites[id]);
  return button(`<span aria-hidden="true">${saved ? "★" : "☆"}</span> ${saved ? "已收藏" : "收藏"}`,
    "favorite", saved ? "selected small" : "secondary small",
    `data-id="${id}" aria-pressed="${saved}"`);
}

function noteButton(id) {
  return button(data.notes[id] ? "編輯筆記" : "寫筆記", "note", "secondary small",
    `data-id="${id}" aria-expanded="${noteOpen === id}"${noteOpen === id ? ' aria-controls="note-editor"' : ""}`);
}

function editor(question) {
  if (noteOpen !== question.id) return "";
  return `<div class="note-editor" id="note-editor">
    <label for="note-text">個人筆記</label>
    <textarea id="note-text" rows="5" maxlength="12000" data-id="${question.id}">${escape(data.notes[question.id] || "")}</textarea>
    ${button("完成", "note", "secondary small", `data-id="${question.id}"`)}
  </div>`;
}

function figureList(question) {
  if (!question.images.length) return "";
  return `<div class="figures">${question.images.map((src, index) =>
    `<button class="figure-button" data-action="figure" data-id="${question.id}" data-index="${index}" aria-label="放大原卷附圖"><img src="./${attr(src)}" alt="原卷附圖${question.images.length > 1 ? ` ${index + 1}` : ""}"><span>放大 <span aria-hidden="true">⤢</span></span></button>`
  ).join("")}</div>`;
}

function optionRows(question, choice, locked) {
  const valid = question.creditAll ? [] : question.answers;
  return `<fieldset class="options" ${locked ? "disabled" : ""}>
    <legend class="sr-only">選項 ${question.type === "single" ? "單選" : "複選"}</legend>
    ${question.options.map((option, index) => {
      const letter = letters[index];
      const checked = choice.includes(letter);
      const correct = locked && valid.includes(letter);
      const wrong = locked && checked && !correct && !question.creditAll;
      const state = correct ? " correct" : wrong ? " incorrect" : checked ? " selected" : "";
      const mark = correct ? `<span class="option-result" aria-label="${question.acceptedAnswers ? "可接受答案" : "正確答案"}">✓</span>`
        : wrong ? '<span class="option-result" aria-label="你的選擇有誤">×</span>' : "";
      return `<label class="option${state}">
        <input type="${question.type === "single" ? "radio" : "checkbox"}" name="answer" value="${letter}" ${checked ? "checked" : ""}>
        <span class="letter">${letter}</span><span class="option-text">${escape(option)}</span>${mark}
      </label>`;
    }).join("")}
  </fieldset>`;
}

const sourceLabels = {
  textbook: "教材依據",
  review: "指定綜論",
  named: "題幹原始論文",
  society: "學會／期刊補充",
  supplement: "補充研究",
};
const evidenceLabels = { partial: "部分查證", unresolved: "待核對", verified: "已查證" };

function formalStatusLabel(entry) {
  return entry?.formalStatus === entry?.status ? "" : (evidenceLabels[entry?.formalStatus] || "");
}

function referenceRole(reference) {
  return Object.hasOwn(sourceLabels, reference.role) ? reference.role
    : (reference.supplemental ? "supplement" : (reference.title && !reference.chapter ? "review" : "textbook"));
}

function referenceFragments(reference) {
  const edition = String(reference.edition ?? "").trim();
  const ordinal = /^([0-9]+)(?:st|nd|rd|th)?$/i.exec(edition);
  const chapter = String(reference.chapter ?? "").trim();
  return [
    ordinal ? `第 ${ordinal[1]} 版` : edition,
    /^\d+$/.test(chapter) ? `第 ${chapter} 章` : chapter,
    reference.section,
    reference.year,
    reference.volume ? `卷 ${reference.volume}` : "",
    reference.issue ? `期 ${reference.issue}` : "",
    reference.page ? `${reference.chapter ? "書頁" : "頁"} ${reference.page}` : "",
    reference.pdfPage ? `PDF ${reference.pdfPage}` : "",
  ].filter(Boolean);
}

function referenceURL(reference) {
  try {
    const url = new URL(reference.url);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch {
    // DOI and PubMed remain available when a source has no separate link.
  }
  const doi = String(reference.doi ?? "").replace(/^https?:\/\/doi\.org\//i, "").trim();
  if (/^10\.\d{4,9}\/[^\s<>"\\]+$/i.test(doi)) return `https://doi.org/${doi}`;
  const pmid = String(reference.pmid ?? "");
  return /^\d{1,9}$/.test(pmid) ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : "";
}

function referenceEntries(id) {
  const refs = evidence[id]?.references;
  if (!Array.isArray(refs)) return [];
  const seen = new Map();
  const unique = [];
  refs.forEach((reference, index) => {
    if (!record(reference)) return;
    const key = JSON.stringify([
      referenceRole(reference), reference.book, reference.title, referenceURL(reference),
      reference.support, ...referenceFragments(reference),
    ]);
    const existing = seen.get(key);
    if (existing) {
      existing.indexes.push(index);
      return;
    }
    const entry = { reference, index, indexes: [index] };
    seen.set(key, entry);
    unique.push(entry);
  });
  return unique;
}

function referenceGroups(id) {
  const groups = new Map(Object.keys(sourceLabels).map(role => [role, []]));
  for (const entry of referenceEntries(id)) {
    groups.get(referenceRole(entry.reference)).push(entry);
  }
  return [...groups].filter(([role, entries]) => entries.length || (role === "textbook" && evidence[id]?.textbookSupport));
}

function sourceAnchor(id, index) {
  return `endo-source-${id}-${index}`;
}

function referenceIndexMap(id) {
  return new Map(referenceEntries(id).flatMap(({index, indexes}) =>
    indexes.map(original => [original, index])));
}

function shownIndexes(refs, sourceIndexes) {
  return Array.isArray(refs) ? [...new Set(refs.map(index => sourceIndexes.get(index)).filter(Number.isInteger))] : [];
}

function sourceButtons(id, indexes) {
  return indexes.length ? `<div class="option-review-sources">${indexes.map(index =>
    `<button type="button" class="option-source" data-action="option-source" data-target="${sourceAnchor(id, index)}" aria-controls="${sourceAnchor(id, index)}">來源 ${index + 1}</button>`
  ).join("")}</div>` : "";
}

function optionReviewRows(id) {
  const sourceIndexes = referenceIndexMap(id);
  return letters.map(letter => {
    const item = optionReviews[id]?.[letter];
    if (!record(item) || typeof item.text !== "string" || !item.text.trim()) {
      return { letter, text: "本選項尚待核對。", status: "missing", indexes: [] };
    }
    const indexes = shownIndexes(item.refs, sourceIndexes);
    return { letter, text: item.text, status: item.status, indexes };
  });
}

function supportingNotice(name, label) {
  const status = supportingData[name].status;
  if (status === "pending") return `<p class="source-note" role="status">正在載入${label}…</p>`;
  if (status === "failed") return `<div class="supporting-notice">
    <p class="source-note" role="status">${label}暫時無法載入。</p>
    ${button("重試載入" + label, "retry-support", "text small", `data-name="${name}"`)}
  </div>`;
  return "";
}

function optionReviewContent(id) {
  const notice = supportingNotice("option-reviews", "逐選項詳解");
  return `<h3 id="option-review-heading" tabindex="-1">逐選項詳解</h3>
    ${notice || `<ul class="option-reviews" aria-labelledby="option-review-heading">
      ${optionReviewRows(id).map(({letter, text, status, indexes}) => `<li class="option-review">
        <strong class="option-review-letter">${letter}</strong>
        <div class="option-review-body">
          ${status === "limited" ? '<span class="option-review-limit">證據有限</span>' : ""}
          <p class="option-review-copy">${escape(text)}</p>
          ${sourceButtons(id, indexes)}
        </div>
      </li>`).join("")}
    </ul>`}`;
}

function referenceCard(reference, questionId, index) {
  if (!record(reference)) return "";
  const fragments = referenceFragments(reference);
  const book = reference.book || reference.title || (fragments.length ? "參考資料" : "");
  const url = referenceURL(reference);
  const title = reference.title && reference.title !== book ? reference.title : "";
  const preview = reference.edition === "2" && /seltzer/i.test(book);
  const publication = url
    ? `<a href="${attr(url)}" target="_blank" rel="noopener noreferrer">${escape(title || (preview ? "開啟出版社預覽" : "開啟原文"))}</a>`
    : escape(title);
  if (!book && !publication) return "";
  const bookPage = window.EndoBooks?.pageLink(reference);
  const openBook = bookPage
    ? `<a class="button secondary small" href="${attr(bookPage)}" target="_blank" rel="noopener">開啟課本原文${reference.page ? "（書頁 " + escape(String(reference.page)) + "）" : ""} ↗</a>` : "";
  return `<li id="${sourceAnchor(questionId, index)}" tabindex="-1">
    <span class="source-number">來源 ${index + 1}</span>${book ? `<strong>${escape(book)}</strong>` : ""}${fragments.length ? `<div>${escape(fragments.join(" · "))}</div>` : ""}
    ${publication ? `<div>${publication}</div>` : ""}
    ${reference.support ? `<p class="source-support">${escape(reference.support)}</p>` : ""}${openBook}</li>`;
}

function questionSources(id) {
  return referenceGroups(id).map(([role, entries]) => {
    const support = role === "textbook" && evidence[id]?.textbookSupport;
    return `<div class="source-group">
      <h3>${sourceLabels[role]}</h3>
      ${support ? `<p class="source-support">${escape(support)}</p>` : ""}
      ${entries.length ? `<ul class="references">${entries.map(({reference, index}) => referenceCard(reference, id, index)).join("")}</ul>` : ""}
    </div>`;
  }).join("");
}

function evidenceContent(id) {
  const entry = evidence[id] || {};
  const status = evidenceLabels[entry.status];
  const formalStatus = formalStatusLabel(entry);
  const copy = entry.explanation ? `<p class="explanation-copy">${escape(entry.explanation)}</p>`
    : supportingNotice("evidence", "詳解") || '<p class="explanation-copy">這題的詳解尚待核對。</p>';
  return `<h3 id="evidence-heading" tabindex="-1">詳解 ${status ? `<span class="evidence-status">${formalStatus ? "綜合查證 · " : ""}${status}</span>` : ""}</h3>
    ${formalStatus ? `<p class="source-note formal-status">指定書目查證 · ${formalStatus}</p>` : ""}
      ${entry.dispute ? `<div class="dispute-note"><p class="production"><strong>${escape(disputeTypes[entry.dispute.type])}</strong>　${escape(entry.dispute.note)}</p>
        ${sourceButtons(id, shownIndexes(entry.dispute.refs, referenceIndexMap(id)))}</div>` : ""}
      ${copy}`;
}

function feedbackUrl(question) {
  const form = new URL("https://docs.google.com/forms/d/e/1FAIpQLSeHtCOAziXePk0G5fgNT291evq4yXTxp4BH1VHo0NRV42T9ZA/viewform");
  const permalink = `https://endo.drchiaopa.com/#question/${question.id}`;
  form.searchParams.set("usp", "pp_url");
  form.searchParams.set("entry.2044550060", `${question.year} 年第 ${question.number} 題｜${permalink}`);
  form.searchParams.set("entry.611431596", "整題");
  return form.href;
}

function explanation(question, session) {
  const outcome = session ? assess(question, selected(session, question.id)) : "";
  const labels = { correct: "答對", wrong: "答錯", blank: "未作答" };
  return `<section class="explanation" data-question-id="${question.id}" tabindex="-1" aria-label="官方答案與詳解">
    <p class="answer-line"><strong>${question.creditAll ? offered(question) : `原卷答案 ${escape(offered(question))}`}</strong>
      ${outcome ? `<span class="outcome ${outcome}">${labels[outcome]}</span>` : ""}
      ${!session && data.wrong[question.id]?.lastChoice ? `<span>上次誤選 ${data.wrong[question.id].lastChoice.join("、")}</span>` : ""}</p>
    ${question.sourceNote ? `<p class="source-note">${escape(question.sourceNote)}</p>` : ""}
    <div data-live-evidence>${evidenceContent(question.id)}</div>
    ${relatedPractice(question.id)}
    <section class="option-review-section" data-live-option-reviews aria-labelledby="option-review-heading">${optionReviewContent(question.id)}</section>
    <div data-live-sources>${questionSources(question.id)}</div>
    <footer class="actions source-note">
      <span>原卷第 ${question.printedPage || question.pdfPage} 頁</span>
      <a class="button text small" href="${attr(feedbackUrl(question))}" target="_blank" rel="noopener noreferrer">回報這題</a>
    </footer>
  </section>`;
}

function refreshSupportingContent(name) {
  if (name === "evidence" && location.hash === "#disputes") {
    render();
    return;
  }
  const panel = main.querySelector(".explanation");
  if (!panel) return;
  const id = panel.dataset.questionId;
  const update = (selector, content) => {
    const region = panel.querySelector(selector);
    const active = document.activeElement;
    const previousId = region.contains(active) ? active.id : null;
    region.innerHTML = content;
    if (previousId !== null) {
      const next = (previousId && document.getElementById(previousId)) || region.querySelector("h3");
      (next || panel).focus({ preventScroll: true });
    }
  };
  if (name === "evidence") {
    update("[data-live-evidence]", evidenceContent(id));
    update("[data-live-sources]", questionSources(id));
  }
  update("[data-live-option-reviews]", optionReviewContent(id));
}

function renderQuestion(question, session, inspection = false) {
  const reveal = inspection || session.finished || Boolean(session.revealed[question.id]);
  const choice = session ? (session.choices[question.id] || []) : [];
  const lower = !inspection && !reveal && session.mode === "practice" && question.type === "multiple"
    ? button("確認答案", "confirm-answer", "primary", choice.length ? "" : "disabled")
    : "";
  return `<article class="panel question-card">
    <header class="question-header">
      <div><div class="question-source">${questionNumber(question)}</div><span class="type">${question.type === "single" ? "單選" : "複選"}</span></div>
      <div class="question-actions">${favoriteButton(question.id)}${noteButton(question.id)}</div>
    </header>
    <h1 class="stem" id="question-title" tabindex="-1">${escape(question.stem)}</h1>
    ${figureList(question)}
    ${optionRows(question, choice, reveal)}
    ${lower ? `<div class="answer-action">${lower}</div>` : ""}
    ${reveal ? explanation(question, session) : ""}
    ${editor(question)}
  </article>`;
}
function progressCount(session) {
  return session.ids.filter(id => session.finished ? selected(session, id).length
    : session.mode === "exam" ? session.choices[id]?.length : session.revealed[id]).length;
}

function statusFor(session, id) {
  return assess(questions.get(id), selected(session, id));
}

function navigator(session) {
  const completed = progressCount(session);
  const items = session.ids.map((id, index) => {
    const active = index === session.index;
    const status = session.finished || session.revealed[id] ? statusFor(session, id)
      : session.choices[id]?.length ? "answered" : "blank";
    const labels = { correct: "答對", wrong: "答錯", answered: "已選", blank: "未作答" };
    return `<button data-action="jump" data-index="${index}" class="nav-number ${status}" ${active ? 'aria-current="step"' : ""}
      aria-label="第 ${index + 1} 題，${labels[status]}">${index + 1}</button>`;
  }).join("");
  return `<aside class="question-map">
    <details class="panel map-card" id="question-map" ${navigatorOpen ? "open" : ""}>
      <summary>題目總覽 <span>${completed} / ${session.ids.length}</span></summary>
      <progress max="${session.ids.length}" value="${completed}" aria-label="答題進度"></progress>
      <div class="question-numbers">${items}</div>
    </details>
  </aside>`;
}

function renderSession(session) {
  const question = questions.get(session.ids[session.index]);
  const count = session.ids.length;
  const primaryAction = session.finished
    ? `<a class="button primary" href="#${attr(sessionRoute(session, "result"))}">回到成績</a>`
    : button("交卷", "finish", "secondary");
  return `<div class="session-bar">
    <div class="session-name"><a href="${isThemed(session) ? "#topics" : "#home"}" aria-label="${isThemed(session) ? "回到依主題練習" : "回到題庫"}">‹</a><span>${nameOf(session)}</span><span class="session-mode">${session.finished ? "逐題檢討" : modeName[session.mode]}</span></div>
    ${primaryAction}
  </div>
  <div class="session-layout">
    <div class="session-main">
      ${renderQuestion(question, session)}
      <nav class="question-steps" aria-label="題目切換">
        ${button("‹ 上一題", "jump", "secondary", `data-index="${session.index - 1}" ${session.index === 0 ? "disabled" : ""}`)}
        <span><strong>${session.index + 1}</strong> / ${count}</span>
        ${session.index + 1 < count ? button("下一題 ›", "jump", "primary", `data-index="${session.index + 1}"`)
          : session.finished ? `<a class="button primary" href="#${attr(sessionRoute(session, "result"))}">成績總覽</a>`
            : button("交卷", "finish", "primary")}
      </nav>
    </div>
    ${navigator(session)}
  </div>`;
}

function renderResult(session) {
  const summary = { correct: 0, wrong: 0, blank: 0 };
  for (const id of session.ids) summary[statusFor(session, id)]++;
  const resultRows = session.ids.map((id, index) => ({ id, index, outcome: statusFor(session, id) }))
    .filter(row => resultFilter === "all" || resultFilter === row.outcome);
  const statusLabel = { correct: "答對", wrong: "答錯", blank: "未作答" };
  return `<section class="page-title">
    ${isThemed(session) ? '<a class="back-link" href="#topics">‹ 依主題練習</a>' : '<a class="back-link" href="#home">‹ 題庫</a>'}
    <h1>${nameOf(session)}成績</h1>
  </section>
  <section class="panel score-card">
    <div class="score"><span>得分</span><strong>${summary.correct}<small> / ${session.ids.length}</small></strong></div>
    <dl><div><dt>答錯</dt><dd>${summary.wrong}</dd></div><div><dt>未作答</dt><dd>${summary.blank}</dd></div></dl>
    ${button("逐題檢討", "result-jump", "primary", 'data-index="0"')}
    ${isThemed(session) && decks[session.kind].has(session.scope) ? button("再練一次", "restart-deck") : ""}
  </section>
  <section class="result-list">
    <div class="list-header"><h2>作答結果</h2>
      <div class="pillbar" role="group" aria-label="篩選作答結果">
      ${Object.entries({all: "全部", wrong: "答錯", blank: "未作答"}).map(([key, name]) =>
        button(name, "result-filter", key === resultFilter ? "selected small" : "secondary small",
          `data-filter="${key}" aria-pressed="${key === resultFilter}"`)
      ).join("")}</div>
    </div>
    ${resultRows.length ? `<ul class="panel entry-list">${resultRows.map(row => {
      const question = questions.get(row.id);
      return `<li><button class="entry" data-action="result-jump" data-index="${row.index}">
        <span class="entry-number">${row.index + 1}</span><span class="entry-main">
        <span class="entry-meta">${questionNumber(question)}</span><span class="entry-title">${escape(question.stem)}</span></span>
        <span class="outcome ${row.outcome}">${statusLabel[row.outcome]}</span>
      </button></li>`;
    }).join("")}</ul>` : '<p class="panel empty">這個篩選沒有題目。</p>'}
  </section>`;
}

function pendingWrong() {
  return sortIds(Object.keys(data.wrong).filter(id => !data.wrong[id].resolved));
}

function reviewRows(ids, filter) {
  return `<ul class="panel entry-list">${ids.map(id => {
    const question = questions.get(id);
    const wrong = data.wrong[id];
    return `<li><a href="#question/${id}" class="entry">
      <span class="entry-main"><span class="entry-meta">${questionNumber(question)}</span>
      <span class="entry-title">${escape(question.stem)}</span>
      ${filter === "notes" ? `<span class="entry-note">${escape(data.notes[id])}</span>` : ""}</span>
      ${filter === "wrong" ? `<span class="outcome ${wrong.resolved ? "correct" : "wrong"}">${wrong.resolved ? "已訂正" : `答錯 ${wrong.count} 次`}</span>` : '<span aria-hidden="true">›</span>'}
    </a></li>`;
  }).join("")}</ul>`;
}

function renderWrong() {
  const pending = pendingWrong();
  const resolved = sortIds(Object.keys(data.wrong).filter(id => data.wrong[id].resolved));
  const ids = reviewFilter === "resolved" ? resolved : pending;
  const old = data.sessions["wrong:practice"];
  const label = old && !old.finished ? "繼續錯題重練" : "開始重練";
  return `<section class="page-title inline-title"><h1>錯題本</h1>
    ${button(label, "retry-wrong", "primary", pending.length || old && !old.finished ? "" : "disabled")}
  </section>
  <div class="list-header">
    <div class="pillbar" role="group" aria-label="篩選錯題">
      ${button(`待複習 ${pending.length}`, "review-filter", reviewFilter !== "resolved" ? "selected" : "secondary", `data-filter="wrong" aria-pressed="${reviewFilter !== "resolved"}"`)}
      ${button(`已訂正 ${resolved.length}`, "review-filter", reviewFilter === "resolved" ? "selected" : "secondary", `data-filter="resolved" aria-pressed="${reviewFilter === "resolved"}"`)}
    </div>
    ${ids.length ? button("匯出錯題 Markdown", "export-wrong", "text") : ""}
  </div>
  ${ids.length ? reviewRows(ids, "wrong") : `<p class="panel empty">${reviewFilter === "resolved" ? "還沒有已訂正的錯題。" : "目前沒有待複習的錯題。"}</p>`}`;
}

function sessionRows() {
  return Object.entries(data.sessions).sort((a, b) => b[1].updated.localeCompare(a[1].updated)).map(([key, session]) => {
    const stats = session.finished ? session.ids.filter(id => statusFor(session, id) === "correct").length : progressCount(session);
    return `<li><button class="entry" data-action="resume" data-key="${attr(key)}">
      <span class="entry-main"><span class="entry-meta">${session.finished ? "已交卷" : "作答中"} · ${modeName[session.mode]}</span>
        <span class="entry-title">${nameOf(session)}</span></span>
      <span class="entry-stat">${stats} / ${session.ids.length}</span>
    </button></li>`;
  }).join("");
}

function renderMine() {
  const filters = { favorites: "收藏", notes: "筆記", history: "作答紀錄" };
  const filter = Object.hasOwn(filters, reviewFilter) ? reviewFilter : "favorites";
  const ids = sortIds(Object.keys(data[filter] || {}));
  const history = filter === "history" ? sessionRows() : "";
  const list = filter === "history"
    ? (history ? `<ul class="panel entry-list">${history}</ul>` : '<p class="panel empty">還沒有作答紀錄。</p>')
    : (ids.length ? reviewRows(ids, filter) : `<p class="panel empty">還沒有${filters[filter]}。</p>`);
  return `<section class="page-title"><h1>我的紀錄</h1></section>
    <div class="list-header"><div class="pillbar" role="group" aria-label="紀錄類型">${Object.entries(filters).map(([key, label]) =>
      button(label, "review-filter", key === filter ? "selected" : "secondary",
        `data-filter="${key}" aria-pressed="${key === filter}"`)
    ).join("")}</div></div>
    ${list}
    <section class="panel data-panel">
      <h2>資料管理</h2>
      <p>作答紀錄、錯題、收藏和筆記保存在這個瀏覽器。</p>
      <div class="actions">
        ${button("匯出筆記 Markdown", "export-notes", "secondary", Object.keys(data.notes).length ? "" : "disabled")}
        ${button("下載備份", "download-backup")}
        ${button("還原備份", "restore-backup")}
      </div>
      <p id="backup-status" role="status" hidden></p>
    </section>`;
}

const disputeTypes = {
  credit: "原卷特殊給分",
  alternative: "其他選項也有文獻依據",
  condition: "題意或條件影響判讀",
  edition: "不同版本的建議有別",
};

function renderDisputes() {
  const heading = '<section class="page-title"><h1>爭議題與特殊給分</h1></section>';
  if (supportingData.evidence.status !== "ready") return heading + supportingNotice("evidence", "爭議題");
  const all = [...questions.values()].filter(q => evidence[q.id]?.dispute);
  const counts = new Map();
  for (const q of all) counts.set(q.year, (counts.get(q.year) || 0) + 1);
  const filter = `<div class="list-header"><select name="dispute-year" class="button secondary" aria-label="爭議題年度">
    <option value="">全部年度（${all.length} 題）</option>
    ${years.filter(year => counts.has(year)).map(year => `<option value="${year}" ${String(year) === disputeYear ? "selected" : ""}>${year} 年度（${counts.get(year)} 題）</option>`).join("")}
  </select></div>`;
  const groups = Object.entries(disputeTypes).map(([key, label]) => {
    const rows = all.filter(q => (!disputeYear || String(q.year) === disputeYear) && evidence[q.id].dispute.type === key);
    if (!rows.length) return "";
    return `<section><h2>${label}</h2><ul class="panel entry-list">${rows.map(q =>
      `<li><a href="#disputes/${q.id}" class="entry"><span class="entry-main">
      <span class="entry-meta">${questionNumber(q)}</span><span>${escape(evidence[q.id].dispute.note)}</span>
      </span><span aria-hidden="true">›</span></a></li>`).join("")}</ul></section>`;
  });
  return heading + filter + groups.join("");
}

function renderInspection(id, fromDisputes = false) {
  const question = questions.get(id);
  if (!question) return `<section class="panel empty"><p>找不到這一題。</p><a href="#home">回到題庫</a></section>`;
  const back = fromDisputes ? "disputes" : reviewFilter === "wrong" || reviewFilter === "resolved" ? "review" : "mine";
  const backLabel = { disputes: "爭議題", review: "錯題本", mine: "我的紀錄" }[back];
  return `<div class="inspection"><a class="back-link" href="#${back}">‹ 返回${backLabel}</a>
    ${renderQuestion(question, null, true)}</div>`;
}

function renderAbout() {
  return `<section class="page-title"><h1>關於與版權</h1></section>
    <section class="panel about-panel">
      <p class="production">沈煥喬醫師與ChatGPT 共同製作，祝福全台考生順利通過 Endo 筆試</p>
      <h2>試題來源</h2>
      <p>題目與官方答案整理自牙髓病科專科醫師甄審筆試原卷。113 年採修正版。本站練習計分依題庫所列的可接受答案，未作答記 0 分。</p>
      <h2>詳解與引用</h2>
      <p>詳解由 AI 查閱文獻後整理。計分採當年公布答案。若指定書目和題幹原始論文的查證結果不同，詳解列出兩種查證狀態與差異。書頁為印刷頁碼，PDF 為電子檔頁序。</p>
      <details><summary>112、116 年度參考書目</summary>
        <ul><li>Ingle’s Endodontics，第 7 版</li><li>Endodontics: Principles and Practice，第 6 版</li><li>Cohen’s Pathways of the Pulp，第 12 版</li><li>Textbook and Color Atlas of Traumatic Injuries to the Teeth，第 5 版</li><li>Seltzer and Bender’s Dental Pulp，第 2 版。本站另標示用於補充的 2002 年版。</li></ul>
        <p>兩份書目均列 Journal of Endodontics、International Endodontic Journal 及《牙髓病科學雜誌》的綜論。112 年範圍為 2018–2021，116 年為 2022–2025。</p>
      </details>
    </section>`;
}

function resolveStudyRoute(path) {
  const [kind, encoded, suffix, extra] = path.split("/");
  let scope;
  try { scope = decodeURIComponent(encoded || ""); } catch { return "missing-deck"; }
  if (!scope || extra !== undefined || (suffix !== undefined && suffix !== "result")) return "missing-deck";
  if (!classification) return "topics";
  const key = `${kind}:${scope}`;
  if (!data.sessions[key]) {
    if (!decks[kind].has(scope)) return "missing-deck";
    data.sessions[key] = startDeck(kind, scope);
  }
  if (data.active !== key) {
    data.active = key;
    current().updated = timestamp();
    resultFilter = "all";
    save();
  }
  return suffix === "result" && current().finished ? "result" : "session";
}

function render(focus = false) {
  const path = location.hash.slice(1) || "home";
  const themed = /^(topic|tag)\//.test(path);
  const route = themed ? resolveStudyRoute(path) : path;
  const session = current();
  if (!themed && session && ["session", "result"].includes(route) && history.state?.sessionKey !== data.active) {
    history.replaceState({ sessionKey: data.active }, "");
  }
  const nav = route.startsWith("question/") ? (["wrong", "resolved"].includes(reviewFilter) ? "review" : "mine")
    : ({ session: "home", result: "home", topics: "home", "missing-deck": "home" }[route] || route);
  for (const link of document.querySelectorAll("[data-nav]")) {
    if (link.dataset.nav === nav) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const views = {
    home: renderHome, review: renderWrong, mine: renderMine, about: renderAbout, disputes: renderDisputes,
    topics: renderTopics,
    "missing-deck": () => '<section class="panel empty"><p>找不到這個主題或標籤。</p><a class="button secondary" href="#topics">選擇主題</a></section>',
    session: () => session ? renderSession(session) : renderHome(),
    result: () => session?.finished ? renderResult(session) : session
      ? '<section class="panel empty"><p>這份試卷仍在作答中。</p><a class="button primary" href="#session">繼續作答</a></section>'
      : renderHome(),
  };
  const activeView = Object.hasOwn(views, route) ? views[route]
    : route.startsWith("disputes/") ? () => renderInspection(route.slice(9), true)
    : route.startsWith("question/") ? () => renderInspection(route.slice(9)) : renderHome;
  main.innerHTML = activeView();
  if (focus) {
    (document.querySelector("#question-title") || main).focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

function download(filename, body, type) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function markdownOptionReviews(id) {
  return [
    "### 逐選項詳解",
    optionReviewRows(id).map(({letter, text, status, indexes}) => {
      const sources = indexes.map(index => `[來源 ${index + 1}](#${sourceAnchor(id, index)})`).join("、");
      return [`- **${letter}**${status === "limited" ? "（證據有限）" : ""} ${text.replace(/\r?\n/g, "\n  ")}`, sources]
        .filter(Boolean).join(" · ");
    }).join("\n"),
  ].join("\n\n");
}

async function exportNotes(ids, title, control) {
  if (!ids.length || exportingNotes) return;
  exportingNotes = true;
  const label = control.textContent;
  control.disabled = true;
  if (Object.values(supportingData).some(resource => resource.status !== "ready")) {
    control.textContent = "正在準備 Markdown…";
    announce("正在載入匯出所需的詳解…");
  }
  const available = await Promise.all(Object.keys(supportingData).map(loadSupportingData));
  exportingNotes = false;
  control.disabled = false;
  control.textContent = label;
  if (!available.every(Boolean)) {
    storageError(markdownLoadError);
    return;
  }
  if (document.querySelector("#storage-warning").textContent === markdownLoadError) storageError();
  const blocks = sortIds(ids).map(id => {
    const question = questions.get(id);
    const entry = evidence[id];
    const formalStatus = formalStatusLabel(entry);
    const assessment = formalStatus ? `綜合查證 · ${evidenceLabels[entry.status]}／指定書目查證 · ${formalStatus}` : evidenceLabels[entry.status];
    const citations = referenceGroups(id).map(([role, entries]) => {
      const support = role === "textbook" && evidence[id]?.textbookSupport;
      const sources = entries.map(({ reference, index }) => {
        const url = referenceURL(reference);
        const title = reference.title && reference.title !== reference.book ? reference.title : "";
        const locator = [reference.book || (url ? "" : reference.title), ...referenceFragments(reference)].filter(Boolean).join(" · ");
        const link = url ? `[${(title || "原文").replace(/[\[\]]/g, "\\$&")}](<${url}>)` : title;
        const details = [locator, link, reference.support].filter(Boolean).join(" · ");
        return `<a id="${sourceAnchor(id, index)}"></a>**來源 ${index + 1}** ${details}`;
      }).filter(Boolean);
      return [`### ${sourceLabels[role]}`, support, sources.map(source => `- ${source}`).join("\n")].filter(Boolean).join("\n\n");
    }).map(section => `\n\n${section}`).join("");
    const choices = question.options.map((option, index) => `- ${letters[index]}. ${option}`).join("\n");
    const previous = data.wrong[id]?.lastChoice;
    const note = data.notes[id];
    const images = question.images.map(path => `![原卷附圖](<${new URL(path, document.baseURI).href}>)`);
    return [
      `## ${questionNumber(question)}`, question.stem, ...images, choices,
      previous && `上次誤選 ${previous.join("、")}`, `官方答案 ${offered(question)}`,
      entry.dispute && `**${disputeTypes[entry.dispute.type]}**　${entry.dispute.note}`,
      entry.dispute && shownIndexes(entry.dispute.refs, referenceIndexMap(id)).map(index =>
        `[來源 ${index + 1}](#${sourceAnchor(id, index)})`).join("、"),
      entry.explanation, assessment, markdownOptionReviews(id), note && `### 我的筆記\n\n${note}`, citations.trim(),
    ].filter(Boolean).join("\n\n");
  });
  download(`Endo-${title}.md`, `# Endo ${title}\n\n${blocks.join("\n\n---\n\n")}\n`, "text/markdown;charset=utf-8");
  announce("已準備筆記下載。");
}

function submitSession(session) {
  const unanswered = session.ids.length - progressCount(session);
  confirmed("交卷並查看成績？", unanswered ? `還有 ${unanswered} 題未完成，交卷後會列為未作答。` : "題目都已完成，交卷後可逐題檢討。",
    "確認交卷", () => {
      if (session.mode === "exam") {
        for (const id of session.ids) if (session.choices[id]?.length) recordAnswer(questions.get(id), session.choices[id]);
      }
      session.finished = true;
      session.updated = timestamp();
      noteOpen = "";
      resultFilter = "all";
      save();
      goto(sessionRoute(session, "result"));
    });
}

function revealAnswer(session, question) {
  session.revealed[question.id] = true;
  session.updated = timestamp();
  recordAnswer(question, session.choices[question.id]);
}

function openFigure(id, index) {
  const question = questions.get(id);
  const src = question?.images[index];
  if (!src) return;
  const image = figureDialog.querySelector("img");
  image.src = "./" + src;
  image.alt = questionNumber(question) + "原卷附圖";
  figureDialog.showModal();
}

function openNote(id) {
  noteOpen = noteOpen === id ? "" : id;
  render();
  if (noteOpen) document.querySelector("#note-text").focus();
  else document.querySelector('[data-action="note"]')?.focus();
}

function toggleFavorite(id) {
  if (!questions.has(id)) return;
  if (data.favorites[id]) delete data.favorites[id];
  else data.favorites[id] = true;
  save();
  render();
  document.querySelector('[data-action="favorite"]')?.focus();
  announce(data.favorites[id] ? "已收藏。" : "已移除收藏。");
}

function jump(session, index) {
  if (!Number.isInteger(index) || index < 0 || index >= session.ids.length) return;
  session.index = index;
  session.updated = timestamp();
  noteOpen = "";
  save();
  goto(sessionRoute(session, "session"));
}

function retryWrong() {
  const key = "wrong:practice";
  if (data.sessions[key] && !data.sessions[key].finished) {
    activate(key);
    return;
  }
  const ids = pendingWrong();
  if (ids.length) start("wrong", { key, mode: "practice", deckYears: [], ids: shuffle(ids) });
}

function editChoice(input) {
  const session = current();
  if (!session || session.finished || !main.querySelector(".session-layout")) return;
  const question = questions.get(session.ids[session.index]);
  if (session.revealed[question.id]) return;
  const choice = [...document.querySelectorAll('input[name="answer"]:checked')].map(item => item.value);
  if (!checkedChoice(choice, question)) return;
  if (choice.length) session.choices[question.id] = choice;
  else delete session.choices[question.id];
  if (session.mode === "practice" && question.type === "single") {
    revealAnswer(session, question);
    save();
    render();
    document.querySelector(".explanation")?.setAttribute("tabindex", "-1");
    document.querySelector(".explanation")?.focus();
    return;
  }
  session.updated = timestamp();
  save();
  const control = document.querySelector('[data-action="confirm-answer"]');
  if (control) control.disabled = !choice.length;
  const map = document.querySelector("#question-map");
  if (map) {
    const toggle = map.open;
    map.parentElement.outerHTML = navigator(session);
    document.querySelector("#question-map").open = toggle;
  }
}
dialog.addEventListener("close", () => {
  const callback = confirmAction;
  confirmAction = undefined;
  if (dialog.returnValue === "confirm") callback?.();
});

figureDialog.addEventListener("click", event => {
  if (event.target === figureDialog) figureDialog.close();
});

restore.addEventListener("change", async () => {
  const file = restore.files[0];
  restore.value = "";
  if (!file) return;
  const status = message => {
    const output = document.querySelector("#backup-status");
    if (output) {
      output.hidden = false;
      output.textContent = message;
    } else {
      announce(message);
    }
  };
  try {
    if (file.size > 25 * 1024 * 1024) throw new Error("備份檔超過 25 MB，請選擇題庫匯出的 JSON 檔。");
    let content;
    try { content = JSON.parse(await file.text()); }
    catch { throw new Error("無法讀取這個 JSON 檔。"); }
    const next = validateBackup(content);
    confirmed("還原這份備份？", "這個瀏覽器目前的作答紀錄、錯題、收藏和筆記會替換為備份內容。", "確認還原", () => {
      const previous = data;
      data = next;
      if (!save()) {
        data = previous;
        status("無法儲存備份，這個瀏覽器原有的紀錄已保留。");
        return;
      }
      render();
      status("備份已還原。");
    });
  } catch (error) {
    status(error.message || "備份無法還原。");
  }
});

const actions = {
  "reload-topics": () => location.reload(),
  "restart-deck": () => {
    const session = current();
    if (!session?.finished || !isThemed(session) || !decks[session.kind].has(session.scope)) return;
    data.sessions[data.active] = startDeck(session.kind, session.scope);
    activate(data.active, "session");
  },
  "start-annual": () => start("year", annualSettings()),
  "start-mix": () => { const settings = mixSettings(true); if (settings.valid) start("mix", settings); },
  "toggle-years": () => { prefs.mixYears = prefs.mixYears.length === years.length ? [] : [...years]; render(); },
  "resume": element => { if (Object.hasOwn(data.sessions, element.dataset.key)) activate(element.dataset.key); },
  "jump": element => { if (current()) jump(current(), Number(element.dataset.index)); },
  "result-jump": element => { if (current()?.finished) jump(current(), Number(element.dataset.index)); },
  "finish": () => { if (current() && !current().finished) submitSession(current()); },
  "confirm-answer": () => {
    const session = current();
    if (!session || session.finished || session.mode !== "practice") return;
    const question = questions.get(session.ids[session.index]);
    if (question.type !== "multiple" || !session.choices[question.id]?.length || session.revealed[question.id]) return;
    revealAnswer(session, question);
    session.updated = timestamp();
    save();
    render();
    document.querySelector(".explanation")?.setAttribute("tabindex", "-1");
    document.querySelector(".explanation")?.focus();
  },
  "favorite": element => toggleFavorite(element.dataset.id),
  "note": element => openNote(element.dataset.id),
  "figure": element => openFigure(element.dataset.id, Number(element.dataset.index)),
  "option-source": element => {
    const source = document.getElementById(element.dataset.target);
    if (source) {
      source.focus({ preventScroll: true });
      source.scrollIntoView({ block: "start" });
    }
  },
  "retry-support": element => {
    if (Object.hasOwn(supportingData, element.dataset.name)) loadSupportingData(element.dataset.name);
  },
  "retry-wrong": retryWrong,
  "result-filter": element => {
    resultFilter = element.dataset.filter;
    render();
    document.querySelector('[data-action="result-filter"][aria-pressed="true"]')?.focus();
  },
  "review-filter": element => {
    reviewFilter = element.dataset.filter;
    render();
    document.querySelector(`[data-action="review-filter"][data-filter="${reviewFilter}"]`)?.focus();
  },
  "export-notes": element => exportNotes(Object.keys(data.notes), "個人筆記", element),
  "export-wrong": element => {
    const resolved = reviewFilter === "resolved";
    const ids = Object.keys(data.wrong).filter(id => !!data.wrong[id].resolved === resolved);
    return exportNotes(ids, resolved ? "已訂正錯題" : "待複習錯題", element);
  },
  "download-backup": () => {
    download(`Endo-備份-${timestamp().slice(0, 10)}.json`, JSON.stringify(data, null, 2), "application/json;charset=utf-8");
    announce("已準備備份下載。");
  },
  "restore-backup": () => restore.click(),
};

main.addEventListener("click", event => {
  const control = event.target.closest("[data-action]");
  if (control && !control.disabled && Object.hasOwn(actions, control.dataset.action)) actions[control.dataset.action](control);
});

main.addEventListener("change", event => {
  const input = event.target;
  if (input instanceof HTMLSelectElement && input.name === "dispute-year") {
    disputeYear = input.value;
    render();
    main.querySelector('[name="dispute-year"]')?.focus({ preventScroll: true });
    return;
  }
  if (!(input instanceof HTMLInputElement)) return;
  switch (input.name) {
    case "answer": editChoice(input); return;
    case "annual-mode": prefs.annualMode = input.value; break;
    case "mix-mode": prefs.mixMode = input.value; break;
    case "year-years": prefs.year = Number(input.value); break;
    case "mix-years":
      prefs.mixYears = [...main.querySelectorAll('input[name="mix-years"]:checked')].map(item => Number(item.value)).sort((a, b) => a - b);
      document.querySelector('[data-action="toggle-years"]').textContent = prefs.mixYears.length === years.length ? "取消全選" : "全選年度";
      break;
    default: return;
  }
  refreshSetup();
});

main.addEventListener("input", event => {
  const input = event.target;
  if (input.id === "mix-size") {
    prefs.size = input.value;
    refreshSetup();
  }
  if (input.id === "note-text") {
    if (input.value.trim()) data.notes[input.dataset.id] = input.value;
    else delete data.notes[input.dataset.id];
    save();
  }
});

main.addEventListener("toggle", event => {
  if (event.target.id === "question-map" && event.target.isConnected) navigatorOpen = event.target.open;
}, true);

document.querySelector(".skip").addEventListener("click", event => {
  event.preventDefault();
  main.focus();
});

function restoreHistorySession() {
  const previous = history.state?.sessionKey;
  if (["#session", "#result"].includes(location.hash) && previous && Object.hasOwn(data.sessions, previous) && previous !== data.active) {
    data.active = previous;
    save();
  }
}

window.addEventListener("hashchange", () => {
  noteOpen = "";
  restoreHistorySession();
  if (location.hash === "#review" && !["wrong", "resolved"].includes(reviewFilter)) reviewFilter = "wrong";
  if (location.hash === "#mine" && !["favorites", "notes", "history"].includes(reviewFilter)) reviewFilter = "favorites";
  if (questions.size) render(true);
});

async function readJson(name) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 30000);
  try {
    const url = new URL(`./data/${name}.json`, import.meta.url);
    url.search = new URL(import.meta.url).search;
    const response = await fetch(url, { cache: "no-cache", signal: controller.signal });
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    return await response.json();
  } finally {
    window.clearTimeout(timeout);
  }
}

function loadSupportingData(name) {
  const resource = supportingData[name];
  if (resource.status === "ready") return Promise.resolve(true);
  if (resource.request) return resource.request;
  resource.status = "pending";
  resource.request = readJson(name).then(payload => {
    if (!record(payload)) throw new Error(`${name}: invalid format`);
    if (name === "evidence") evidence = payload;
    else optionReviews = payload;
    resource.status = "ready";
    return true;
  }).catch(() => {
    resource.status = "failed";
    return false;
  }).finally(() => {
    resource.request = null;
    refreshSupportingContent(name);
  });
  refreshSupportingContent(name);
  return resource.request;
}

async function boot() {
  try {
    const [rows, catalog] = await Promise.all([readJson("questions"), readJson("topics").catch(() => null)]);
    if (!Array.isArray(rows) || !rows.length) throw new Error("題庫格式錯誤");
    for (const row of rows) {
      if (!record(row) || !/^\d{3}-\d{2}$/.test(row.id) || questions.has(row.id) ||
          !Number.isInteger(row.year) || !Number.isInteger(row.number) ||
          !["single", "multiple"].includes(row.type) ||
          typeof row.stem !== "string" || !row.stem.trim() ||
          !Array.isArray(row.options) || row.options.length !== letters.length ||
          !row.options.every(option => typeof option === "string" && option.trim()) ||
          !Array.isArray(row.answers) || !row.answers.length || !row.answers.every(letter => letters.includes(letter)) ||
          !Array.isArray(row.images) || !row.images.every(src => typeof src === "string" && /^figures\/[a-z\d-]+\.(?:png|webp|jpe?g)$/i.test(src)) ||
          !Number.isInteger(row.pdfPage) || row.pdfPage < 1) throw new Error("題庫格式錯誤");
      questions.set(row.id, row);
    }
    years = [...new Set(rows.map(row => row.year))].sort((a, b) => a - b);
    if (catalog) {
      try { indexTopics(catalog); } catch { classification = null; }
    }
    prefs.year = years.at(-1);
    prefs.mixYears = [...years];
    loadStorage();
    restoreHistorySession();
    const active = current();
    if (active?.kind === "year") {
      prefs.year = active.years[0];
      prefs.annualMode = active.mode;
    }
    if (active?.kind === "mix") {
      prefs.mixYears = [...active.years];
      prefs.mixMode = active.mode;
      prefs.size = active.ids.length;
    }
    if (location.hash === "#mine") reviewFilter = "favorites";
    render();
  } catch {
    questions.clear();
    main.innerHTML = '<section class="panel empty" role="alert"><h1>題庫暫時無法載入</h1><p>請重新整理頁面。</p><button class="button primary" id="retry-loading">重新載入</button></section>';
    document.querySelector("#retry-loading").addEventListener("click", () => location.reload());
    return;
  }
  await Promise.all(Object.keys(supportingData).map(loadSupportingData));
}

boot();
