import { GRADES, QUESTIONS } from "./questions.mjs";

export const MEDALS = ["", "どう", "銀", "金"];
export const TARGET_MS = 120000;
export const DOORS = 18;
export const GUARDIAN_HP = 90;
export const PLAYER_HP = 100;

export function shuffle(items, random = Math.random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function poolFor(level) {
  return QUESTIONS.filter((question) => level === "final" || question.grade === level);
}

export function chooseDoors(level, random = Math.random, difficulty = 1) {
  const grades = level === "final" ? shuffle(GRADES, random) : [level];
  const decks = grades.map((grade) => {
    const pool = poolFor(grade);
    const kanji = shuffle(pool.filter((q) => q.kind === "kanji"), random);
    const idioms = shuffle(pool.filter(q => q.kind === "idiom"), random);
    if (difficulty === 0) kanji.sort((a, b) => Number(a.unit === "漢字の書き" && !a.id.startsWith("kanji-")) -
      Number(b.unit === "漢字の書き" && !b.id.startsWith("kanji-")));
    if (difficulty === 0) idioms.sort((a, b) => Number(a.unit.endsWith("使い方")) - Number(b.unit.endsWith("使い方")));
    if (difficulty === 2) idioms.sort((a, b) => Number(b.unit.endsWith("使い方")) - Number(a.unit.endsWith("使い方")));
    return idioms.flatMap((q, i) => shuffle([kanji[i], q], random));
  });
  return shuffle(Array.from({ length: DOORS }, (_, i) =>
    decks[i % decks.length][Math.floor(i / decks.length)]), random);
}

export function chooseReview(question, history, usedIds = []) {
  const used = new Set(usedIds);
  const sameKind = poolFor(question.grade).filter((q) => q.kind === question.kind && q.id !== question.id);
  const unseen = sameKind.filter((q) => !used.has(q.id));
  const candidatePool = unseen.length ? unseen : sameKind;
  const byId = new Map(candidatePool.map((q) => [q.id, q]));
  const prior = [...new Set(history)].filter((id) => byId.has(id)).slice(0, 2).map((id) => byId.get(id));
  if (prior.length) return prior;
  return [candidatePool.find((q) => q.unit === question.unit) ?? candidatePool[0]].filter(Boolean);
}

// A long battle can exhaust its pool. In that case keep the immediately previous
// question excluded if any other question is available.
export function chooseBossQuestion(level, usedIds = [], excludedIds = [], random = Math.random) {
  const pool = poolFor(level);
  const used = new Set(usedIds);
  const excluded = new Set(excludedIds);
  const withoutExcluded = pool.filter((q) => !excluded.has(q.id));
  const fresh = withoutExcluded.filter((q) => !used.has(q.id));
  let candidates = fresh.length ? fresh : withoutExcluded;
  if (candidates.length === 0) candidates = pool;

  if (level === "final") {
    const coveredGrades = new Set(pool.filter((q) => used.has(q.id)).map((q) => q.grade));
    const newGrades = candidates.filter((q) => !coveredGrades.has(q.grade));
    if (newGrades.length) candidates = newGrades;
  }

  const seenKanji = pool.filter((q) => used.has(q.id) && q.kind === "kanji").length;
  const seenIdioms = pool.filter((q) => used.has(q.id) && q.kind === "idiom").length;
  if (seenKanji !== seenIdioms) {
    const lessSeenKind = seenKanji > seenIdioms ? "idiom" : "kanji";
    const balanced = candidates.filter((q) => q.kind === lessSeenKind);
    if (balanced.length) candidates = balanced;
  }
  return candidates[Math.floor(random() * candidates.length)];
}

export function recentMistake(history, id) {
  return [id, ...history.filter((item) => item !== id)].slice(0, 32);
}

export function medalFor(timed, elapsed, misses) {
  if (misses) return 1;
  return timed && elapsed <= TARGET_MS ? 3 : 2;
}

export function resolveBattleTurn(correct, guardianHp, playerHp, random = Math.random, damageScale = 1) {
  const rollDamage = (min, max) => min + Math.floor(random() * (max - min + 1));
  const guardianDamage = correct ? Math.min(guardianHp, rollDamage(28, 36)) : 0;
  const nextGuardianHp = guardianHp - guardianDamage;
  const counters = nextGuardianHp > 0 && random() < (correct ? 0.25 : 0.75);
  const playerDamage = counters ? Math.min(playerHp, Math.round((correct ? rollDamage(9, 16) : rollDamage(26, 35)) * damageScale)) : 0;
  return { guardianHp: nextGuardianHp, playerHp: playerHp - playerDamage, guardianDamage, playerDamage };
}

export function finalUnlocked(records) {
  return GRADES.every((grade) => records[grade]?.medal > 0);
}
