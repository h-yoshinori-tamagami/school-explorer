import { GRADES, LEVELS } from "./questions.mjs";
import {
  DOORS, GUARDIAN_HP, MEDALS, PLAYER_HP, TARGET_MS, chooseBossQuestion, chooseDoors, chooseReview,
  finalUnlocked, poolFor, recentMistake, resolveBattleTurn, shuffle,
} from "./rules.mjs";
import { createSfx } from "./sfx.mjs";
import { createAnswerClock } from "./dialogue-clock.mjs";
import { offlineSupported, prepareOffline, readOfflineState } from "./offline-client.mjs";
import { ITEMS, makeShareResult, parseProgress, recordClear } from "./progress.mjs";
import { challengeText, challengeUrl, makeShareCard } from "./share.mjs";

const game = document.querySelector("#game");
const tower = document.querySelector(".tower");
const sound = document.querySelector("#sound");
const offline = document.querySelector("#offline");
const home = document.querySelector("#home");
const offlineStatus = document.querySelector("#offline-status");
const audio = new Audio();
const sfx = createSfx();
const answerClock = createAnswerClock();
audio.loop = true;
audio.volume = 0.6;
audio.preload = "none";

const storageKey = "kotoba-tower-record-v1";
let storageFailed = false;
function loadProgress() {
  try {
    return parseProgress(JSON.parse(localStorage.getItem(storageKey) ?? "{}"));
  } catch {
    return parseProgress({});
  }
}
const progress = loadProgress();
function saveProgress() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(progress));
  } catch {
    storageFailed = true;
  }
}

let run = null;
let turn = null;
let view = "menu";
const challenge = new URL(location.href).searchParams.get("challenge");
let level = GRADES.includes(challenge) || (challenge === "final" && finalUnlocked(progress.records)) ? challenge : "g4";
let soundOn = false;
let track = "";
let reviewQueue = [];
let returnTurn = null;
let route = null;
let advanceTimer;
let counterTimer;
let strikeTimer;
let typingFrame;
let guideTimed = false;
let card = null;
let offlineBusy = false;

document.addEventListener("visibilitychange", () => answerClock.setPaused("hidden", document.hidden));
answerClock.setPaused("hidden", document.hidden);

function stopEffects() {
  window.clearTimeout(advanceTimer);
  window.clearTimeout(counterTimer);
  window.clearTimeout(strikeTimer);
  sfx.stop();
}

function setMusic() {
  const target = { doors: "stage-explore.wav", review: "stage-review.wav", boss: "guardian-battle.wav" }[view];
  if (!soundOn || !target) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    track = "";
    return;
  }
  if (target === track) return;
  track = target;
  audio.src = target;
  audio.play().catch(() => {
    if (track !== target) return;
    soundOn = false;
    sound.setAttribute("aria-pressed", "false");
    sound.textContent = "音 オフ";
    void sfx.setEnabled(false);
    setMusic();
  });
}

function makeTurn(question, choices = shuffle(question.choices)) {
  run.used.add(question.id);
  answerClock.reset();
  return { question, choices, selected: null, feedback: null, hint: false, ready: false };
}

function displayTime(ms) {
  return (ms / 1000).toFixed(1) + " 秒";
}

function startRun(timed) {
  stopEffects();
  if (card?.url) URL.revokeObjectURL(card.url);
  card = null;
  run = {
    timed, elapsed: 0, misses: 0, doors: chooseDoors(level), door: 0, secondTry: false,
    guardianHp: GUARDIAN_HP, playerHp: PLAYER_HP, missed: new Map(), latest: null, used: new Set(),
  };
  route = null;
  view = "doors";
  turn = makeTurn(run.doors[0]);
  showView();
}

function newBossQuestion() {
  turn = makeTurn(chooseBossQuestion(level, run.used, [...run.doors.map((q) => q.id), turn?.question.id].filter(Boolean)));
}

function openBoss(retry = false) {
  run.guardianHp = GUARDIAN_HP;
  run.playerHp = PLAYER_HP;
  if (retry) run.timed = false;
  if (!retry && !progress.bossSeen) {
    view = "boss-intro";
    progress.bossSeen = true;
    saveProgress();
    return showView();
  }
  beginBoss();
}

function beginBoss() {
  view = "boss";
  newBossQuestion();
  showView();
}

function complete() {
  if (run.latest) return;
  run.latest = recordClear(progress, { level, timed: run.timed, elapsed: run.elapsed, misses: run.misses });
  saveProgress();
  view = "ending";
  sfx.play("victory");
  showView();
}

function submit(selected) {
  if (!turn || turn.feedback) return;
  const { question } = turn;
  turn.selected = selected;
  const elapsed = answerClock.finish();
  if (run.timed) run.elapsed += elapsed;
  const correct = turn.choices[selected] === question.answer;
  if (!correct) {
    run.misses++;
    run.missed.set(question.id, question);
    progress.history = recentMistake(progress.history, question.id);
    saveProgress();
  }
  turn.feedback = { correct };

  if (view === "doors" && (correct || !run.secondTry)) route = { selected, detour: !correct };
  if (view === "boss") return battleTurn(correct);
  render("dialog-message");
  const answeredTurn = turn;
  advanceTimer = window.setTimeout(() => {
    if (turn !== answeredTurn) return;
    if (correct) next();
    else { turn.ready = true; render("continue-turn"); }
  }, correct ? (route ? 1350 : 900) : (route ? 1100 : 400));
}

function battleTurn(correct) {
  const answeredTurn = turn;
  const result = resolveBattleTurn(correct, run.guardianHp, run.playerHp);
  if (result.guardianDamage) {
    turn.battle = { target: "charge" };
    strikeTimer = window.setTimeout(() => {
      if (turn !== answeredTurn) return;
      run.guardianHp = result.guardianHp;
      turn.battle = { target: "guardian", damage: result.guardianDamage };
      sfx.play("attack");
      render();
    }, 260);
  }
  render("dialog-message");
  if (result.playerDamage) {
    counterTimer = window.setTimeout(() => {
      if (turn !== answeredTurn) return;
      turn.battle = { target: "warning" };
      sfx.play("warning");
      render();
      strikeTimer = window.setTimeout(() => {
        if (turn !== answeredTurn) return;
        run.playerHp = result.playerHp;
        turn.battle = { target: "player", damage: result.playerDamage };
        sfx.play("hurt");
        render();
      }, 380);
    }, correct ? 760 : 1050);
  }
  advanceTimer = window.setTimeout(() => {
    if (turn !== answeredTurn) return;
    if (correct) next();
    else { turn.ready = true; render("continue-turn"); }
  }, correct ? (result.playerDamage ? 2180 : 1550) : (result.playerDamage ? 1870 : 500));
}

function next() {
  if (!turn?.feedback) return;
  route = null;
  if (view === "doors") {
    if (turn.feedback.correct || run.secondTry) {
      run.door++;
      run.secondTry = false;
      if (run.door === DOORS) return openBoss();
      turn = makeTurn(run.doors[run.door]);
    } else {
      returnTurn = turn;
      reviewQueue = chooseReview(turn.question, progress.history, new Set([...run.used, ...run.doors.map((q) => q.id)]));
      view = "review";
      turn = makeTurn(reviewQueue.shift());
    }
  } else if (view === "review") {
    if (reviewQueue.length) {
      turn = makeTurn(reviewQueue.shift());
    } else {
      view = "doors";
      run.secondTry = true;
      turn = makeTurn(returnTurn.question, returnTurn.choices);
      returnTurn = null;
    }
  } else if (view === "boss") {
    if (run.guardianHp === 0) return complete();
    if (run.playerHp === 0) {
      view = "defeat";
      sfx.play("defeat");
      return showView();
    }
    newBossQuestion();
  }
  showView();
}

function menu() {
  const record = progress.records[level];
  const units = [...new Set(poolFor(level).map((q) => q.unit))].filter(Boolean);
  return `<section class="paper menu">
    <h2>出題レベル</h2>
    <div class="levels">${GRADES.map((grade) =>
      `<button data-level="${grade}" aria-pressed="${grade === level}">${LEVELS[grade]}${progress.records[grade]?.medal ? " ✓" : ""}</button>`).join("")}</div>
    <button data-level="final" aria-pressed="${level === "final"}" ${finalUnlocked(progress.records) ? "" : "disabled"}>さいごのステージ · 全学年</button>
    ${finalUnlocked(progress.records) ? "" : '<p class="meta">4つの学年をクリアすると遊べます</p>'}
    <h2 tabindex="-1" id="view-title">${LEVELS[level]}の冒険</h2>
    ${challenge === level ? '<p class="callout">挑戦状がとどいた！ きみも番人に挑もう。</p>' : ""}
    ${challenge === "final" && level !== "final" ? '<p class="callout">全学年への挑戦状がとどいた！ まず学年ごとのステージをクリアしよう。</p>' : ""}
    <p>出題は ${poolFor(level).length} 問から · ${units.join("、")}</p>
    <p class="meta">慣用句（かんようく）の学年はゲーム内の目安です。</p>
    <div class="actions">
      <button data-action="start">冒険を始める</button>
      <button data-action="timed" ${record?.medal ? "" : "disabled"}>タイムアタック</button>
    </div>
    <p class="meta">${record?.medal ? "金メダルの目安 " + displayTime(TARGET_MS) : "クリアするとタイムアタックで遊べます"}</p>
    ${records(record)}
    <div class="utility-actions"><button class="secondary" data-action="guide">遊び方</button>
      <button class="secondary" data-action="collection">もちもの・記録</button></div>
  </section>`;
}

function records(record) {
  const best = record?.times?.filter(Number.isFinite).slice(0, 5) ?? [];
  return best.length ? `<details><summary>この端末のタイム記録</summary><ol>${best.map((ms) => `<li>${displayTime(ms)}</li>`).join("")}</ol></details>` : "";
}

function guide() {
  return `<section class="paper menu story">
    <img class="story-art" src="doors.webp" alt="" width="768" height="503">
    <h2 tabindex="-1" id="view-title">ことばの塔へようこそ</h2>
    <ol class="guide-list">
      <li>答えをタップすると、そのまま先へ進むよ。</li>
      <li>扉をまちがえたら、<ruby>復習<rt>ふくしゅう</rt></ruby>の道で解き直そう。</li>
      <li>ししの番人には、正解でこうげき。どちらかのHPが0になると決着だ！</li>
      <li>タイムは問題に答える間だけ。演出を見たり、説明を読んだりする時間は入らないよ。</li>
    </ol>
    <div class="actions"><button data-action="guide-start">${guideTimed ? "タイムアタック開始" : "冒険を始める"}</button>
    <button class="secondary" data-action="menu">ステージ選択に戻る</button></div>
  </section>`;
}

function story() {
  const intro = view === "boss-intro";
  const final = level === "final";
  const title = intro ? "ししの番人があらわれた！" : final ? "ことばの塔をすべてクリア！" : "新しい道がひらいた！";
  const line = intro ? "「ことばの力を見せてくれ。正解すれば私のHPがへるぞ。」"
    : final ? "「すべての学年を歩ききったな。きみはことばの塔の勇者だ！」"
      : "「よくぞ答えた。学んだことばが、きみの次の道をひらく。」";
  return `<section class="paper menu story ${intro ? "story-intro" : "story-ending"}">
    <img class="story-art" src="${intro ? "guardian" : "review"}.webp" alt="" width="768" height="503">
    <h2 tabindex="-1" id="view-title">${title}</h2>
    <p class="story-line">${line}</p>
    ${intro ? "<p>番人がこうげきしてくることも。自分のHPが0になる前に、番人のHPを0にしよう。</p>" : ""}
    ${intro ? '<button data-action="boss-start">番人にいどむ</button>' : '<button data-action="results">結果へ進む</button>'}
  </section>`;
}

function collection() {
  return `<section class="paper menu collection">
    <h2 tabindex="-1" id="view-title">もちもの・記録</h2>
    <ul class="items">${ITEMS.map((item) => {
      const owned = progress.items[item.id];
      const equipped = progress.equipped === item.id;
      return `<li><span class="item-icon" aria-hidden="true">${item.icon}</span><div><strong>${item.name}</strong>
        <p class="meta">${owned ? "手に入れた" : item.requirement + " · " + Math.min(item.target, item.count(progress)) + " / " + item.target}</p></div>
        ${owned ? `<button id="equip-${item.id}" data-equip="${item.id}" aria-label="${item.name}を${equipped ? "はずす" : "そうびする"}" aria-pressed="${equipped}">${equipped ? "はずす" : "そうび"}</button>` : ""}</li>`;
    }).join("")}</ul>
    <h2>学年ごとの記録</h2>
    <dl class="grade-records">${Object.entries(LEVELS).map(([grade, name]) => {
      const record = progress.records[grade];
      return `<div><dt>${name}</dt><dd>${record ? MEDALS[record.medal] + "メダル · " + record.clears + "回クリア" : "これから挑戦"}
        ${record?.times.length ? "<br>自己ベスト " + displayTime(record.times[0]) : ""}</dd></div>`;
    }).join("")}</dl>
    <button class="secondary" data-action="menu">ステージ選択に戻る</button>
  </section>`;
}

function scene() {
  const boss = view === "boss";
  const review = view === "review";
  const selected = view === "doors" ? turn.selected : null;
  const playerClass = route ? "walking route-" + route.selected : "";
  const impact = boss ? turn.battle : null;
  return `<div class="scene ${view}">
    <img src="${boss ? "guardian" : review ? "review" : "doors"}.webp" alt="" width="768" height="${boss ? 436 : 503}">
    ${selected === null ? "" : `<span class="marker door-${selected}${route?.detour ? " detour" : ""}" aria-hidden="true"></span>`}
    <span class="player ${boss && impact?.target === "charge" ? "battle-lunge" : boss && impact?.target === "guardian" ? "battle-recover" : playerClass}" aria-hidden="true"><span class="player-sprite"></span></span>
    ${impact ? `<div class="impact impact-${impact.target}" aria-hidden="true"><i></i>${impact.damage ? `<b>−${impact.damage}</b>` : ""}</div>` : ""}
    ${boss && progress.equipped ? `<span class="equipment">${ITEMS.find((item) => item.id === progress.equipped)?.name ?? ""}</span>` : ""}
  </div>`;
}

function hpStatus(name, hp, max, side) {
  const damage = turn.battle?.target === side ? turn.battle.damage : 0;
  return `<div class="hp hp-${side}">
    <span>${name}</span><strong>${hp} / ${max}</strong>
    <div class="hp-track" role="meter" aria-label="${name}のHP" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${hp}">
      <i class="${damage ? "hp-drop" : ""}" style="--hp-before:${(hp + damage) / max * 100}%;width:${hp / max * 100}%"></i>
    </div>
  </div>`;
}

function battleMessage(feedback) {
  const impact = turn.battle;
  if (impact?.target === "warning") return "ししの番人が身がまえた！";
  if (impact?.target === "player") return "番人のこうげき！　" + impact.damage + " ダメージを受けた。";
  if (impact?.target === "guardian") return "正解！　ししの番人に " + impact.damage + " ダメージ。";
  if (impact?.target === "charge") return "正解！　こうげきだ！";
  return feedback.correct ? "正解！" : "今回はこうげきできなかった。";
}

function questionView() {
  const { question, choices, selected, feedback, hint } = turn;
  const status = view === "boss"
    ? "<span>番人バトル</span>"
    : view === "review" ? "<span>復習（ふくしゅう）の道</span>" : `<span>扉 ${run.door + 1} / ${DOORS}</span>`;
  const response = feedback
    ? view === "boss" ? battleMessage(feedback) :
      (feedback.correct ? "正解！" : route?.detour ? "復習の道で解き直そう。" : "答えを見直そう。")
    : hint ? "ヒント　" + question.hint : "";
  const explanation = feedback && !feedback.correct ? "答え：「" + question.answer + "」。" + question.explanation : "";
  const continueButton = feedback && !feedback.correct
    ? `<button id="continue-turn" data-action="continue-turn" ${turn.ready ? "" : "disabled"}>${route?.detour ? "復習へ" : "次へ"}</button>`
    : `<button id="hint" class="secondary" data-action="hint" aria-expanded="${hint && !feedback}" aria-controls="dialog-message" ${feedback ? "disabled" : ""}>ヒント</button>`;
  return `<div class="play-status">
      <div class="status"><span>${LEVELS[question.grade]} · ${question.unit ?? (question.kind === "kanji" ? "漢字" : "慣用句")}</span>${status}${run.timed ? '<span id="timer" aria-live="off" aria-label="経過時間">' + displayTime(run.elapsed) + '</span>' : ""}</div>
      ${view === "boss" ? `<div class="health" aria-label="HP">${hpStatus("冒険者", run.playerHp, PLAYER_HP, "player")}${hpStatus("ししの番人", run.guardianHp, GUARDIAN_HP, "guardian")}</div>` : ""}
    </div>
    ${scene()}
    <section class="question" aria-labelledby="view-title">
      <div class="dialog">
        <div class="question-heading">
          <h2 tabindex="-1" id="view-title">${question.prompt}</h2>
          ${continueButton}
        </div>
        <p class="dialog-message" id="dialog-message" role="status" tabindex="-1" ${response ? "" : "hidden"}><span class="message-layout" aria-hidden="true">${response}</span><span class="typed-text" aria-hidden="true">${response}</span><span class="screen-reader">${response}</span></p>
        ${explanation ? `<p class="explanation" id="answer-explanation">${explanation}</p>` : ""}
      </div>
      <div class="choices" role="group" aria-label="選択肢">
        ${choices.map((choice, index) => `<button data-choice="${index}" id="choice-${index}" aria-pressed="${selected === index}" ${feedback ? "disabled" : ""} class="${feedback && choice === question.answer ? "correct" : feedback && selected === index ? "wrong" : ""}">${choice}</button>`).join("")}
      </div>
    </section>`;
}

function outcome() {
  const won = view === "result";
  const last = run.latest;
  return `<section class="paper result">
    <h2 tabindex="-1" id="view-title">${won ? "ししの番人に勝った！" : "番人が門を閉じた"}</h2>
    ${won ? `<p>${MEDALS[last.medal]}メダル${last.medalUpgrade ? "を手に入れた！" : ""}</p>` : "<p>開けた扉はそのまま。番人の前からもう一度いどめるよ。</p>"}
    ${won && last.awarded.length ? `<p class="callout" role="status">新しいもちもの！ ${last.awarded.map((item) => item.name).join("、")}</p>` : ""}
    ${won && run.timed ? `<p>クリアタイム <strong>${displayTime(run.elapsed)}</strong>${last.best ? " · 自己ベスト" : ""}</p>` : ""}
    <p>まちがい ${run.misses} 回</p>
    ${run.missed.size ? `<details><summary>まちがえた問題をふり返る</summary><ul>${[...run.missed.values()].map((q) => `<li>${q.prompt} <strong>${q.answer}</strong> <span>${q.explanation}</span></li>`).join("")}</ul></details>` : ""}
    ${won ? records(progress.records[level]) : ""}
    <div class="actions">
      ${won
        ? '<button data-action="timed">タイムアタック</button><button data-action="share">記録カードを作る</button>'
        : '<button data-action="retry">番人に再挑戦</button>'}
    </div>
    <div class="utility-actions"><button class="secondary" data-action="collection">もちもの・記録</button></div>
    <p id="share-status" class="meta" role="status">${storageFailed ? "端末に記録を保存できませんでした。" : ""}</p>
  </section>`;
}

function shareView() {
  return `<section class="paper menu share-card">
    <h2 tabindex="-1" id="view-title">記録カード</h2>
    ${card.url ? `<img src="${card.url}" alt="ことばの塔のクリア記録" width="900" height="510">` : "<p>カード画像を作れませんでした。本文はコピーできます。</p>"}
    <label for="share-text">シェアする本文</label>
    <textarea id="share-text" readonly rows="4"></textarea>
    <div class="utility-actions">${card.url ? `<a class="button" href="${card.url}" download="kotoba-tower.png">画像を保存</a>` : ""}
    <button data-action="copy-share">本文をコピー</button>
    ${card.url && navigator.canShare?.({ files: [card.file] }) ? '<button data-action="native-share">画像を共有</button>' : ""}</div>
    <p id="share-status" class="meta" role="status">${card.challenge ? "" : "この環境では公開用の挑戦リンクは付きません。"}</p>
    <button class="secondary" data-action="results">結果に戻る</button>
  </section>`;
}

function render(focusId) {
  cancelAnimationFrame(typingFrame);
  tower.classList.toggle("playing", ["doors", "review", "boss"].includes(view));
  const screens = { menu, guide, collection, "boss-intro": story, ending: story, result: outcome, defeat: outcome, share: shareView };
  game.innerHTML = (screens[view] ?? questionView)();
  if (view === "share") document.getElementById("share-text").value = card.text;
  home.hidden = view === "menu";
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  const typing = game.querySelector(".typed-text");
  if (typing?.textContent && !turn.ready && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const message = Array.from(typing.textContent);
    const interval = Math.min(27, 730 / message.length);
    const start = performance.now();
    typing.textContent = "";
    function type(now) {
      const count = Math.min(message.length, 1 + Math.floor((now - start) / interval));
      typing.textContent = message.slice(0, count).join("");
      if (count < message.length) typingFrame = requestAnimationFrame(type);
    }
    typingFrame = requestAnimationFrame(type);
  }
}

function showView() {
  render();
  setMusic();
  document.getElementById("view-title")?.focus({ preventScroll: true });
}

async function shareResult() {
  const current = run;
  const button = game.querySelector('[data-action="share"]');
  button.disabled = true;
  const result = makeShareResult(progress, level, run);
  const url = challengeUrl(location.href, level);
  let blob;
  try {
    blob = await makeShareCard(result);
  } catch { /* Text sharing is still available. */ }
  if (run !== current || view !== "result") return;
  if (card?.url) URL.revokeObjectURL(card.url);
  card = { challenge: url, text: challengeText(result, url), file: blob ? new File([blob], "kotoba-tower.png", { type: "image/png" }) : null, url: blob ? URL.createObjectURL(blob) : "" };
  view = "share";
  showView();
}

async function copyShare() {
  const status = document.getElementById("share-status");
  try {
    await navigator.clipboard.writeText(card.text);
    status.textContent = "本文をコピーしました。";
  } catch {
    const input = document.getElementById("share-text");
    input.focus();
    input.select();
    status.textContent = "選んだ本文をコピーできます。";
  }
}

async function nativeShare() {
  try {
    await navigator.share({ title: "ことばの塔", text: card.text, files: [card.file] });
  } catch (error) {
    if (error.name !== "AbortError") document.getElementById("share-status").textContent = "画像を保存してから共有できます。";
  }
}

function requestRun(timed) {
  if (progress.introduced) return startRun(timed);
  guideTimed = timed;
  view = "guide";
  showView();
}

function showMenu() {
  stopEffects();
  if (card?.url) URL.revokeObjectURL(card.url);
  card = null;
  view = "menu";
  run = null;
  turn = null;
  route = null;
  showView();
}

game.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  if (button.dataset.level) {
    level = button.dataset.level;
    render("view-title");
  } else if (button.dataset.choice !== undefined) {
    submit(Number(button.dataset.choice));
  } else if (ITEMS.some((item) => item.id === button.dataset.equip) && progress.items[button.dataset.equip]) {
    const id = button.dataset.equip;
    progress.equipped = progress.equipped === id ? null : id;
    saveProgress();
    render("equip-" + id);
  } else switch (button.dataset.action) {
    case "start": requestRun(false); break;
    case "timed": requestRun(true); break;
    case "guide": guideTimed = false; view = "guide"; showView(); break;
    case "guide-start": progress.introduced = true; saveProgress(); startRun(guideTimed); break;
    case "boss-start": beginBoss(); break;
    case "continue-turn": if (turn.ready) next(); break;
    case "results":
      if (view === "ending" && run.latest.awarded.length) sfx.play("reward");
      view = "result"; showView(); break;
    case "collection": view = "collection"; showView(); break;
    case "menu": showMenu(); break;
    case "hint": turn.hint = !turn.hint; render("hint"); break;
    case "retry": openBoss(true); break;
    case "share": void shareResult(); break;
    case "copy-share": void copyShare(); break;
    case "native-share": void nativeShare(); break;
  }
});

home.addEventListener("click", () => {
  if (["doors", "review", "boss", "boss-intro"].includes(view)) {
    answerClock.setPaused("confirm", true);
    try {
      if (!window.confirm("この挑戦を終えて、ステージ選択に戻りますか？")) return;
    } finally {
      answerClock.setPaused("confirm", false);
    }
  }
  showMenu();
});

sound.addEventListener("click", () => {
  soundOn = !soundOn;
  sound.setAttribute("aria-pressed", String(soundOn));
  sound.textContent = soundOn ? "音 オン" : "音 オフ";
  void sfx.setEnabled(soundOn);
  setMusic();
});

function displayOffline(state) {
  offline.disabled = state.status === "unsupported" || !navigator.onLine;
  offline.textContent = state.status === "ready" ? "オフライン用データを更新" : "オフラインで遊ぶ準備";
  offlineStatus.textContent = state.status === "ready" ? "保存済み。この画面のアドレスをブックマークすると、通信なしでも開けます。"
    : state.status === "unsupported" ? "この環境ではオフライン保存を利用できません。"
      : state.missing ? "保存の一部が足りません。通信があるときにもう一度保存してください。"
        : !navigator.onLine ? "通信が戻ってからオフライン用データを保存できます。" : "";
}

async function refreshOffline() {
  if (offlineBusy) return;
  const state = await readOfflineState();
  if (!offlineBusy) displayOffline(state);
}
if (offlineSupported()) {
  for (const event of ["online", "offline", "focus"]) window.addEventListener(event, refreshOffline);
  offline.addEventListener("click", async () => {
    offlineBusy = true;
    offline.disabled = true;
    offlineStatus.textContent = "ゲームと音を端末に保存しています…";
    try {
      displayOffline(await prepareOffline());
    } catch {
      displayOffline(await readOfflineState());
      offlineStatus.textContent += " 保存に失敗しました。通信や端末の空き容量を確認してください。";
    } finally {
      offlineBusy = false;
    }
  });
  void refreshOffline();
} else displayOffline({ status: "unsupported" });

document.querySelector("#site-return").addEventListener("click", async (event) => {
  event.preventDefault();
  const link = event.currentTarget;
  const status = document.querySelector("#site-status");
  if (link.getAttribute("aria-busy") === "true") return;
  const controller = new AbortController();
  let timeout;
  try {
    if (!navigator.onLine) throw new Error("Offline");
    link.setAttribute("aria-busy", "true");
    timeout = window.setTimeout(() => controller.abort(), 2500);
    const response = await fetch(link.href, { method: "HEAD", cache: "no-store", signal: controller.signal });
    if (!response.ok) throw new Error("Page unavailable");
    location.assign(link.href);
  } catch {
    status.textContent = "学習ラボを開けません。通信がつながってから戻ってください。このままゲームで遊べます。";
  } finally {
    window.clearTimeout(timeout);
    link.removeAttribute("aria-busy");
  }
});

render();

window.setInterval(() => {
  const timer = document.getElementById("timer");
  if (timer && !turn.feedback) timer.textContent = displayTime(run.elapsed + answerClock.elapsed());
}, 200);
