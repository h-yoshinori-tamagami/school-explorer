import { DIFFICULTIES, ELEMENTS, MONSTERS, chooseMonster, earnedTitles } from "./dungeon.mjs";
import { GRADES, LEVELS } from "./questions.mjs";
import {
  DOORS, GUARDIAN_HP, MEDALS, PLAYER_HP, TARGET_MS, chooseBossQuestion, chooseDoors, chooseReview,
  finalUnlocked, poolFor, recentMistake, resolveBattleTurn, shuffle,
} from "./rules.mjs";
import { createSfx } from "./sfx.mjs";
import { createAnswerClock } from "./dialogue-clock.mjs";
import { offlineSupported, prepareOffline, readOfflineState } from "./offline-client.mjs";
import { ITEMS, makeShareResult, parseProgress, recordClear } from "./progress.mjs";
import { challengeText, challengeUrl, makeShareCard, xShareUrl } from "./share.mjs";

const guardians = {
  g3: { name: "こけ石のかめ", art: "guardian-g3.webp" },
  g4: { name: "からくりふくろう", art: "guardian-g4.webp" },
  g5: { name: "月夜のおおかみ", art: "guardian-g5.webp" },
  g6: { name: "むらさきのりゅう", art: "guardian-g6.webp" },
  final: { name: "ししの番人", art: "guardian.webp" },
};

const game = document.querySelector("#game");
const tower = document.querySelector(".tower");
const sound = document.querySelector("#sound");
const offline = document.querySelector("#offline");
const home = document.querySelector("#home");
const offlineStatus = document.querySelector("#offline-status");
const audio = new Audio();
const sfx = createSfx(audio);
const answerClock = createAnswerClock();
audio.loop = true;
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
let difficulty = 0;
const courseKey = () => level + ":" + (level === "final" ? 1 : difficulty);
const enemy = () => view === "midboss" ? run.monster : guardians[level];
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
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { bankPlayTime(); saveProgress(); }
  else if (run && !run.trial && ["doors", "review", "midboss", "boss", "boss-intro", "adventure-book"].includes(view)) run.clockAt = performance.now();
});
answerClock.setPaused("hidden", document.hidden);

function stopEffects() {
  window.clearTimeout(advanceTimer);
  window.clearTimeout(counterTimer);
  window.clearTimeout(strikeTimer);
  sfx.stop();
}

function setMusic() {
  const target = { menu: "stage-explore.wav", doors: "stage-explore.wav", review: "stage-review.wav", boss: "guardian-battle.wav", midboss: "guardian-battle.wav" }[view];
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
    if (track === target) track = "";
  });
}

function makeTurn(question, choices) {
  const alternatives = run.setting === DIFFICULTIES[0] ? question.easyChoices
    : run.setting === DIFFICULTIES[1] ? question.standardChoices : undefined;
  choices ??= shuffle(alternatives ?? question.choices);
  run.used.add(question.id);
  answerClock.reset();
  return { question, choices, selected: null, feedback: null, hint: false, ready: false };
}

function displayTime(ms) {
  return (ms / 1000).toFixed(1) + " 秒";
}

function startRun(timed, trial = false) {
  bankPlayTime();
  stopEffects();
  if (card?.url) URL.revokeObjectURL(card.url);
  card = null;
  const setting = DIFFICULTIES[trial ? 0 : level === "final" ? 1 : difficulty];
  if (trial) { level = "g4"; difficulty = 0; }
  run = {
    trial, setting, initialTitles: earnedTitles(progress), midAt: trial ? 2 : 7, clockAt: performance.now(),
    timed, elapsed: 0, misses: 0, doors: chooseDoors(level, Math.random, DIFFICULTIES.indexOf(setting)).slice(0, trial ? 7 : DOORS), door: 0, secondTry: false,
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
  run.guardianHp = run.setting.guardianHp;
  if (retry) run.playerHp = run.bossEntryHp;
  else run.bossEntryHp = run.playerHp;
  if (retry) { run.timed = false; run.clockAt = performance.now(); }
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
  if (run.trial) run.latest = { medal: run.misses ? 1 : 2, awarded: [] };
  else {
    const input = { timed: run.timed, elapsed: run.elapsed, misses: run.misses };
    run.latest = recordClear(progress, { ...input, level }, undefined, progress.records, false);
    const courseResult = recordClear(progress, { ...input, level: courseKey() }, undefined, progress.courses);
    run.latest.best = courseResult.best;
    bankPlayTime();
  }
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
    if (!run.trial) progress.history = recentMistake(progress.history, question.id);
    if (!run.trial) saveProgress();
  }
  turn.feedback = { correct };
  sfx.play(correct ? "correct" : "wrong");

  if (view === "doors" && (correct || !run.secondTry)) {
    route = { selected, detour: !correct && !run.trial };
    const walkingTurn = turn;
    for (const delay of [240, 480, 720, 960]) {
      window.setTimeout(() => {
        if (turn === walkingTurn && view === "doors" && route && !document.hidden) sfx.play("step");
      }, delay);
    }
  }
  if (view === "boss" || view === "midboss") return battleTurn(correct);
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
  const mid = view === "midboss";
  const result = mid || run.trial
    ? { guardianDamage: correct ? (mid ? 30 : run.guardianHp) : 0,
        guardianHp: correct ? (mid ? run.guardianHp - 30 : 0) : run.guardianHp,
        playerDamage: correct ? 0 : run.setting.ambush,
        playerHp: correct ? run.playerHp : Math.max(0, run.playerHp - run.setting.ambush) }
    : resolveBattleTurn(correct, run.guardianHp, run.playerHp, Math.random, run.setting.damageScale);
  if (result.guardianDamage) {
    turn.battle = { target: "charge" };
    sfx.play("swing", 0.17);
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
    if (turn.feedback.correct || run.secondTry || run.trial) {
      return nextSlot();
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
  } else if (view === "midboss") {
    if (!turn.feedback.correct) return nextSlot();
    if (run.guardianHp === 0) {
      return showMonsterReward();
    }
    run.door++;
    turn = makeTurn(run.doors[run.door]);
  } else if (view === "boss") {
    if (run.guardianHp === 0) return complete();
    if (run.playerHp === 0 || run.trial) {
      bankPlayTime();
      saveProgress();
      view = "defeat";
      sfx.play("defeat");
      return showView();
    }
    newBossQuestion();
  }
  showView();
}

function showMonsterReward() {
  if (turn.reward) return;
  const { id } = run.monster;
  const previous = progress.caught[id] ?? 0;
  if (!run.trial) {
    progress.caught[id] = previous + 1;
    saveProgress();
  }
  turn.reward = run.trial ? "モンスターをたおした！"
    : previous ? "ずかんにきろく！ · " + (previous + 1) + "回目"
      : "モンスターをゲット！";
  view = "adventure-book";
  sfx.play("reward");
  render("view-title");
}

function adventureBook() {
  const { monster } = run;
  return `<section class="book-screen" aria-labelledby="view-title">
    <h2 id="view-title" tabindex="-1">ぼうけんの書</h2>
    <div class="open-book">
      <div class="book-page book-notes">
        <span class="book-element">✦ ${monster.element}</span>
        <p>${monster.habitat}にすむ。<br>${monster.trait}。</p>
      </div>
      <div class="book-page book-entry">
        ${monsterPortrait(monster)}
        <strong>${monster.name}</strong>
      </div>
      <div class="book-cover" aria-hidden="true">✦</div>
    </div>
    <p class="book-stamp" role="status">${turn.reward}</p>
    ${run.trial ? "<p>おためしのきろく</p>" : ""}
    <button data-action="book-next">つぎへ進む</button>
  </section>`;
}

function nextSlot() {
  run.door++;
  run.secondTry = false;
  if (run.door === run.doors.length) return openBoss();
  view = "doors";
  if (run.door === run.midAt) {
    run.monster = chooseMonster(run.trial ? {} : progress.caught);
    run.guardianHp = 60;
    view = "midboss";
  } else if (run.trial && run.door === 6) {
    run.guardianHp = run.setting.guardianHp;
    view = "boss";
  }
  turn = makeTurn(run.doors[run.door]);
  showView();
}

function bankPlayTime() {
  if (!run || run.trial || run.clockAt === null) return;
  progress.playMs += performance.now() - run.clockAt;
  run.clockAt = null;
}

function monsterPortrait(monster) {
  return `<span class="monster-portrait" style="--monster-flash:${["#ff8135", "#72dfff", "#d3fff4", "#dfb170"][monster.row]};--strike-angle:${(monster.column - 2.5) * 6}deg;--column:${monster.column};--row:${monster.row}" aria-hidden="true"></span>`;
}

function bestiary() {
  const titles = earnedTitles(progress);
  return `<section class="paper menu"><h2 id="view-title">モンスターずかん</h2>
    ${ELEMENTS.map(([element], row) => {
      const group = MONSTERS.filter(monster => monster.row === row);
      const caught = group.filter(monster => progress.caught[monster.id]).length;
      return `<h3>${element} · ${caught} / 6</h3><ul class="monster-list">${group.map(monster => {
        const count = progress.caught[monster.id];
        return `<li class="${count ? "" : "unseen"}">${monsterPortrait(monster)}
          <strong>${count ? monster.name : "？？？"}</strong>
          ${count ? `<p>${monster.habitat}にすむ。${monster.trait}。<br>たおした数 ${count}</p>` : ""}</li>`;
      }).join("")}</ul>`;
    }).join("")}
    <h3>しょうごう</h3><p>${titles.join("・") || "まだありません"}</p>
    <p>遊んだ時間 ${Math.floor(progress.playMs / 60000)}分</p>
    <button data-action="menu">ステージえらびへ</button></section>`;
}

function menu() {
  const record = progress.courses[courseKey()];
  return `<section class="paper menu">
    <img class="stage-art" src="doors.webp" alt="石のかべに三つのとびらがならぶ、とうの中">
    <h2>ステージをえらぼう</h2>
    <div class="levels">
      ${GRADES.map((grade) => stageButton(grade, LEVELS[grade])).join("")}
      ${stageButton("final", "さいごのステージ · 全学年")}
    </div>
    ${finalUnlocked(progress.records) ? "" : '<p class="meta">4つの学年をクリアすると遊べます</p>'}
    <h2 tabindex="-1" id="view-title">${LEVELS[level]}のぼうけん</h2>
    <div class="difficulty" aria-label="むずかしさ">${DIFFICULTIES.map((setting, index) =>
      `<button data-difficulty="${index}" aria-pressed="${(level === "final" ? 1 : difficulty) === index}" ${level === "final" ? "disabled" : ""}>${setting.label}</button>`).join("")}</div>
    <button data-action="trial">おためし · 小4 · 7問</button>
    ${challenge === level ? '<p class="callout">ちょうせんじょうがとどいた！ きみも番人にいどもう。</p>' : ""}
    ${challenge === "final" && level !== "final" ? '<p class="callout">全学年へのちょうせんじょうがとどいた！ まず学年ごとのステージをクリアしよう。</p>' : ""}
    <p>目安は6分。とびら${DOORS}問と番人バトル。<br>漢字の読み書き・かんようく<br>全${poolFor(level).length}問から出題します。</p>
    <p class="meta">漢字は学年ごとの全ての字から出ます。かんようくはゲームでえらんだ言い方から出ます。</p>
    <div class="start-actions">
      <button class="start-adventure" data-action="start">ぼうけんを始める</button>
      <button data-action="timed" ${record?.medal ? "" : "disabled"}>タイムアタックモードで<ruby>挑戦<rt>ちょうせん</rt></ruby></button>
    </div>
    <p class="meta">${record?.medal ? "金メダルの目安 " + displayTime(TARGET_MS) : "クリアするとタイムアタックで遊べます"}</p>
    ${records(record)}
    <div class="utility-actions"><button class="secondary" data-action="guide">遊び方</button>
      <button class="secondary" data-action="collection">もちもの・きろく</button><button class="secondary" data-action="bestiary">モンスターずかん</button></div>
  </section>`;
}

function stageButton(grade, label) {
  const cleared = Boolean(progress.records[grade]?.medal);
  const locked = grade === "final" && !finalUnlocked(progress.records);
  return `<button data-level="${grade}" aria-pressed="${grade === level}" ${locked ? "disabled" : ""}>
    <span>${label}</span>
    ${cleared ? '<span class="clear-mark">✓ クリア</span>' : ""}
  </button>`;
}

function records(record) {
  const best = record?.times?.filter(Number.isFinite).slice(0, 5) ?? [];
  return best.length ? `<details><summary>ここで出したタイム</summary><ol>${best.map((ms) => `<li>${displayTime(ms)}</li>`).join("")}</ol></details>` : "";
}

function guide() {
  return `<section class="paper menu story">
    <img class="story-art" src="doors.webp" alt="" width="768" height="503">
    <h2 tabindex="-1" id="view-title">ことばのとうへようこそ</h2>
    <ol class="guide-list">
      <li>答えをタップすると、そのまま先へ進むよ。</li>
      <li>とびらをまちがえたら、ふくしゅうの道でとき直そう。</li>
      <li>番人には、せいかいでこうげき。どちらかのHPが0になると決着だ！</li>
      <li>タイムは問題に答える間だけ。ゲームの動きを見たり、せつめいを読んだりする時間は入らないよ。</li>
    </ol>
    <div class="actions"><button data-action="guide-start">${guideTimed ? "タイムアタック開始" : "ぼうけんを始める"}</button>
    <button class="secondary" data-action="menu">ステージをえらび直す</button></div>
  </section>`;
}

function story() {
  const intro = view === "boss-intro";
  const final = level === "final";
  const title = intro ? guardians[level].name + "があらわれた！" : final ? "ことばのとうをすべてクリア！" : "新しい道がひらいた！";
  const line = intro ? "「ことばの力を見せてくれ。せいかいすればわたしのHPがへるぞ。」"
    : final ? "「すべての学年を歩ききったな。きみはことばのとうのゆうしゃだ！」"
      : "「よくぞ答えた。学んだことばが、きみの次の道をひらく。」";
  return `<section class="paper menu story ${intro ? "story-intro" : "story-ending"}">
    <img class="story-art" src="${intro ? guardians[level].art : "review.webp"}" alt="" width="768" height="503">
    <h2 tabindex="-1" id="view-title">${title}</h2>
    <p class="story-line">${line}</p>
    ${intro ? "<p>番人がこうげきしてくることも。自分のHPが0になる前に、番人のHPを0にしよう。</p>" : ""}
    ${intro ? '<button data-action="boss-start">番人にいどむ</button>' : '<button data-action="results">けっかへ進む</button>'}
  </section>`;
}

function collection() {
  return `<section class="paper menu collection">
    <h2 tabindex="-1" id="view-title">もちもの・きろく</h2>
    <p>集めたもちもの　${Object.keys(progress.items).length} / ${ITEMS.length}</p>
    <ul class="items">${ITEMS.map((item) => {
      const owned = progress.items[item.id];
      const equipped = progress.equipped === item.id;
      return `<li class="${owned ? "owned" : "locked"}"><span class="item-icon" aria-hidden="true">${item.icon}</span><div><small>${item.type} · ${equipped ? "そうび中" : owned ? "手に入れた" : "まだ"}</small><strong>${item.name}</strong>
        <p class="meta">${item.requirement + " · " + Math.min(item.target, item.count(progress)) + " / " + item.target}</p></div>
        ${owned ? `<button id="equip-${item.id}" data-equip="${item.id}" aria-label="${item.name}を${equipped ? "はずす" : "そうびする"}" aria-pressed="${equipped}">${equipped ? "はずす" : "そうび"}</button>` : ""}</li>`;
    }).join("")}</ul>
    <h2>学年ごとのきろく</h2>
    <p>学年クリア　${GRADES.filter(g => progress.records[g]).length} / 4</p>
    <dl class="grade-records">${Object.entries(LEVELS).map(([grade, name]) => {
      const record = progress.records[grade];
      return `<div><dt>${name}</dt><dd>${record ? MEDALS[record.medal] + "メダル · " + record.clears + "回クリア" : "これからちょうせん"}
        ${record?.legacyTimes?.length ? "<br>前の短いコース " + displayTime(record.legacyTimes[0]) : ""}
        ${record?.times.length ? "<br>じぶんのベスト " + displayTime(record.times[0]) : ""}</dd></div>`;
    }).join("")}</dl>
    <h2>むずかしさごとのきろく</h2>
    <dl class="grade-records">${Object.entries(progress.courses).map(([key, record]) => {
      const [grade, index] = key.split(":");
      return `<div><dt>${LEVELS[grade]} · ${DIFFICULTIES[index].label}</dt><dd>
        ${record.clears}回クリア${record.times.length ? " · " + displayTime(record.times[0]) : ""}</dd></div>`;
    }).join("")}</dl>
    <button class="secondary" data-action="menu">ステージをえらび直す</button>
  </section>`;
}

function scene() {
  const boss = view === "boss" || view === "midboss";
  const review = view === "review";
  const selected = view === "doors" ? turn.selected : null;
  const playerClass = route ? (turn.ready ? "arrived route-" : "walking route-") + route.selected : "";
  const impact = boss ? turn.battle : null;
  return `<div class="scene ${boss ? "boss" : view} ${view === "midboss" ? "monster-scene" : ""}">
    <img src="${view === "boss" ? guardians[level].art : review || view === "midboss" ? "review.webp" : "doors.webp"}" alt="" width="768" height="${boss && level === "final" ? 436 : 503}">
    ${view === "midboss" ? monsterPortrait(run.monster) : ""}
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
  if (impact?.target === "warning") return enemy().name + "が身がまえた！";
  if (impact?.target === "player") return "番人のこうげき！　" + impact.damage + " ダメージを受けた。" + (view === "midboss" ? " モンスターはにげた！" : "");
  if (impact?.target === "guardian") return "せいかい！　" + enemy().name + "に " + impact.damage + " ダメージ。";
  if (impact?.target === "charge") return "せいかい！　こうげきだ！";
  return feedback.correct ? "せいかい！" : "今回はこうげきできなかった。";
}

function questionView() {
  const { question, choices, selected, feedback, hint } = turn;
  const battling = view === "boss" || view === "midboss";
  const status = view === "boss" && run.trial ? "<span>7 / 7 · 番人</span>" : view === "midboss" ? `<span>中ボス · ${run.door + 1}</span>` : view === "boss"
    ? "<span>番人バトル</span>"
    : view === "review" ? "<span>ふくしゅうの道</span>" : `<span>とびら ${run.door + 1} / ${run.doors.length}</span>`;
  const response = feedback
    ? battling ? battleMessage(feedback) :
      (feedback.correct ? "せいかい！" : route?.detour ? "ふくしゅうの道でとき直そう。" : "答えを見直そう。")
    : hint ? "ヒント　" + question.hint : "";
  const explanation = feedback && !feedback.correct ? "答え：「" + question.answer + "」。" + question.explanation : "";
  const continueButton = feedback && !feedback.correct
    ? `<button id="continue-turn" data-action="continue-turn" ${turn.ready ? "" : "disabled"}>${route?.detour ? "ふくしゅうへ" : "次へ"}</button>`
    : `<button id="hint" class="secondary" data-action="hint" aria-expanded="${hint && !feedback}" aria-controls="dialog-message" ${feedback ? "disabled" : ""}>ヒント</button>`;
  return `<div class="play-status">
      <div class="status"><span>${LEVELS[question.grade]} · ${question.unit ?? (question.kind === "kanji" ? "漢字" : "かんようく")}</span>${status}${run.timed ? '<span id="timer" aria-live="off" aria-label="かかった時間">' + displayTime(run.elapsed) + '</span>' : ""}</div>
      ${battling ? `<div class="health" aria-label="HP">${hpStatus("ぼうけん者", run.playerHp, PLAYER_HP, "player")}${hpStatus(enemy().name, run.guardianHp, view === "midboss" ? 60 : run.setting.guardianHp, "guardian")}</div>` : ""}
    </div>
    ${scene()}
    <section class="question" aria-labelledby="view-title">
      <div class="dialog" tabindex="0" aria-label="問題とヒント">
        <div class="question-heading">
          <h2 tabindex="-1" id="view-title">${question.prompt}</h2>
          ${continueButton}
        </div>
        <p class="dialog-message" id="dialog-message" role="status" tabindex="-1" ${response ? "" : "hidden"}><span class="message-layout" aria-hidden="true">${response}</span><span class="typed-text" aria-hidden="true">${response}</span><span class="screen-reader">${response}</span></p>
        ${explanation ? `<p class="explanation" id="answer-explanation">${explanation}</p>` : ""}
      </div>
      <div class="choices" role="group" aria-label="答えのこうほ">
        ${choices.map((choice, index) => `<button data-choice="${index}" id="choice-${index}" aria-pressed="${selected === index}" ${feedback ? "disabled" : ""} class="${feedback && choice === question.answer ? "correct" : feedback && selected === index ? "wrong" : ""}">${choice}</button>`).join("")}
      </div>
    </section>`;
}

function outcome() {
  const won = view === "result";
  const last = run.latest;
  return `<section class="paper result">
    <h2 tabindex="-1" id="view-title">${won ? guardians[level].name + "に勝った！" : "番人が門をとじた"}</h2>
    ${run.trial ? "<p>おためしはここまで！</p>" : won ? `<p>${MEDALS[last.medal]}メダル${last.medalUpgrade ? "を手に入れた！" : ""}</p>` : "<p>開けたとびらはそのまま。番人の前からもう一度いどめるよ。</p>"}
    ${won && last.awarded.length ? `<p class="callout" role="status">新しいもちもの！ ${last.awarded.map((item) => item.name).join("、")}</p>` : ""}
    ${won && run.timed ? `<p>クリアタイム <strong>${displayTime(run.elapsed)}</strong>${last.best ? " · じぶんのベスト" : ""}</p>` : ""}
    <p>まちがい ${run.misses} 回</p>
    ${run.missed.size ? `<details><summary>まちがえた問題をふり返る</summary><ul>${[...run.missed.values()].map((q) => `<li>${q.prompt} <strong>${q.answer}</strong> <span>${q.explanation}</span></li>`).join("")}</ul></details>` : ""}
    ${won && !run.trial ? records(progress.courses[courseKey()]) : ""}
    ${run.trial ? "" : earnedTitles(progress).filter(title => !run.initialTitles.includes(title))
      .map(title => `<p class="callout">新しいしょうごう · ${title}</p>`).join("")}
    <div class="actions">
      ${run.trial ? "" : won
        ? '<button data-action="timed">タイムアタック</button><button data-action="share">きろくカードを作る</button>'
        : '<button data-action="retry">番人にもう一度いどむ</button>'}
    </div>
    <div class="utility-actions"><button class="secondary" data-action="collection">もちもの・きろく</button><button class="secondary" data-action="bestiary">モンスターずかん</button></div>
    ${won ? `<aside class="callout" aria-labelledby="kanji-book-title">
      <p class="meta">広告 · おうちの方へ</p>
      <h3 id="kanji-book-title">マイクラ好きの小学生に。書く練習も、冒険しながら。</h3>
      <h4 class="kanji-book-name">マインクラフトでおぼえる 小学漢字 全1026字</h4>
      <a class="button" href="https://link.amazon/B08NFY3uP" target="_blank" rel="sponsored noopener">Amazonで見る（広告）</a>
      <p class="meta">Amazonのアソシエイトとして、中受AI先生は適格販売により収入を得ています。</p>
    </aside>` : ""}
    <p id="share-status" class="meta" role="status">${storageFailed ? "このブラウザにきろくをほぞんできませんでした。" : ""}</p>
  </section>`;
}

function shareView() {
  return `<section class="paper menu share-card">
    <h2 tabindex="-1" id="view-title">きろくカード</h2>
    ${card.url ? `<img src="${card.url}" alt="ことばのとうのクリアきろく" width="900" height="510">` : "<p>カードがぞうを作れませんでした。本文はコピーできます。</p>"}
    <label for="share-text">シェアする本文</label>
    <textarea id="share-text" readonly rows="4"></textarea>
    <div class="utility-actions">${card.url ? `<a class="button" href="${card.url}" download="kotoba-tower.png">がぞうをほぞん</a>` : ""}
    <a id="x-share" class="button" target="_blank" rel="noopener noreferrer">Xで投稿</a>
    <button data-action="copy-share">本文をコピー</button>
    ${card.url && navigator.canShare?.({ files: [card.file] }) ? '<button data-action="native-share">がぞうをシェア</button>' : ""}</div>
    <p id="share-status" class="meta" role="status">${card.challenge ? "" : "このブラウザでは公開用のちょうせんリンクはつきません。"}</p>
    <button class="secondary" data-action="results">けっかにもどる</button>
  </section>`;
}

function render(focusId) {
  cancelAnimationFrame(typingFrame);
  tower.dataset.stage = level;
  tower.classList.toggle("playing", ["doors", "review", "boss", "midboss"].includes(view));
  const screens = { menu, guide, collection, bestiary, "adventure-book": adventureBook, "boss-intro": story, ending: story, result: outcome, defeat: outcome, share: shareView };
  game.innerHTML = (screens[view] ?? questionView)();
  if (view === "share") {
    document.getElementById("share-text").value = card.text;
    document.getElementById("x-share").href = xShareUrl(card.text);
  }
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
    blob = await makeShareCard(result, guardians[level].art);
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
    status.textContent = "えらんだ本文をコピーできます。";
  }
}

async function nativeShare() {
  try {
    await navigator.share({ title: "ことばのとう", text: card.text, files: [card.file] });
  } catch (error) {
    if (error.name !== "AbortError") document.getElementById("share-status").textContent = "がぞうをほぞんしてからシェアできます。";
  }
}

function requestRun(timed) {
  if (progress.introduced) return startRun(timed);
  guideTimed = timed;
  view = "guide";
  showView();
}

function showMenu() {
  bankPlayTime();
  saveProgress();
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
  } else if (button.dataset.difficulty !== undefined) {
    difficulty = Number(button.dataset.difficulty);
    render("view-title");
  } else if (button.dataset.choice !== undefined) {
    submit(Number(button.dataset.choice));
  } else if (ITEMS.some((item) => item.id === button.dataset.equip) && progress.items[button.dataset.equip]) {
    const id = button.dataset.equip;
    progress.equipped = progress.equipped === id ? null : id;
    saveProgress();
    render("equip-" + id);
  } else switch (button.dataset.action) {
    case "book-next": if (view === "adventure-book") nextSlot(); break;
    case "trial": startRun(false, true); break;
    case "bestiary": view = "bestiary"; showView(); break;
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
  if (["doors", "review", "boss", "boss-intro", "midboss", "adventure-book"].includes(view)) {
    bankPlayTime();
    answerClock.setPaused("confirm", true);
    try {
      if (!window.confirm("このちょうせんを終えて、ステージえらびにもどりますか？")) return;
    } finally {
      answerClock.setPaused("confirm", false);
      if (run && !run.trial) run.clockAt = performance.now();
    }
  }
  showMenu();
});

sound.addEventListener("click", () => {
  soundOn = !soundOn;
  sound.setAttribute("aria-checked", String(soundOn));
  document.getElementById("sound-label").textContent = soundOn ? "オン" : "オフ";
  void sfx.setEnabled(soundOn);
  setMusic();
});
sound.disabled = false;

function displayOffline(state) {
  offline.disabled = state.status === "unsupported" || !navigator.onLine;
  offline.textContent = state.status === "ready" ? "オフライン用データをこうしん" : "オフラインで遊ぶじゅんび";
  offlineStatus.textContent = state.status === "ready" ? "ほぞんできました。この画面のアドレスをブックマークすると、つうしんなしでも開けます。"
    : state.status === "unsupported" ? "このブラウザではオフラインほぞんをりようできません。"
      : state.missing ? "ほぞんの一部が足りません。つうしんがあるときにもう一度ほぞんしてください。"
        : !navigator.onLine ? "つうしんがもどってからオフライン用データをほぞんできます。" : "";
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
    offlineStatus.textContent = "ゲームと音をこのブラウザにほぞんしています…";
    try {
      displayOffline(await prepareOffline());
    } catch {
      displayOffline(await readOfflineState());
      offlineStatus.textContent += " ほぞんにしっぱいしました。ネットにつながっているか、空きがあるか見てください。";
    } finally {
      offlineBusy = false;
    }
  });
  void refreshOffline();
} else displayOffline({ status: "unsupported" });

document.querySelectorAll("#site-return, #math-star-guard-link").forEach((navigationLink) => navigationLink.addEventListener("click", async (event) => {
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
    status.textContent = link.id === "math-star-guard-link"
      ? "算数スターガードを開けません。つうしんがつながってから遊んでね。このままゲームで遊べます。"
      : "学習ラボを開けません。つうしんがつながってからもどってください。このままゲームで遊べます。";
  } finally {
    window.clearTimeout(timeout);
    link.removeAttribute("aria-busy");
  }
}));

render();

window.setInterval(() => {
  const timer = document.getElementById("timer");
  if (timer && !turn.feedback) timer.textContent = displayTime(run.elapsed + answerClock.elapsed());
}, 200);
