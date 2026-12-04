import { GRADES, LEVELS } from "./questions.mjs";
import { medalFor, MEDALS } from "./rules.mjs";

export const ITEMS = [
  { id: "lantern", type: "あかり", icon: "✦", name: "みちびきのランタン", requirement: "2つの学年をクリア",
    count: (p) => GRADES.filter((grade) => p.records[grade]?.medal).length, target: 2 },
  { id: "cape", type: "上着", icon: "◆", name: "月かげのマント", requirement: "どう1・銀2・金3として、メダルの合計が4点",
    count: (p) => Object.values(p.records).reduce((sum, record) => sum + record.medal, 0), target: 4 },
  { id: "crown", type: "かぶりもの", icon: "♛", name: "ことばのおうかん", requirement: "さいごの全学年ステージをクリア",
    count: (p) => Number(Boolean(p.records.final?.medal)), target: 1 },
];

export function unlockedItems(progress) {
  return ITEMS.filter((item) => progress.items[item.id]);
}

function validTimes(times) {
  return Array.isArray(times) ? times.filter((ms) => Number.isFinite(ms) && ms >= 0).sort((a, b) => a - b).slice(0, 5) : [];
}

export function parseProgress(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const records = {};
  for (const level of Object.keys(LEVELS)) {
    const record = source.records?.[level];
    if (!record || !Number.isInteger(record.medal) || record.medal < 1 || record.medal > 3) continue;
    records[level] = {
      medal: record.medal,
      times: validTimes(source.course === 2 ? record.times : []),
      legacyTimes: validTimes(source.course === 2 ? record.legacyTimes : record.times),
      clears: Number.isSafeInteger(record.clears) && record.clears > 0 ? record.clears : 1,
    };
  }
  const progress = {
    caught: Object.fromEntries(Array.from({ length: 24 }, (_, id) => id)
      .filter(id => Number.isSafeInteger(source.caught?.[id]) && source.caught[id] > 0)
      .map(id => [id, source.caught[id]])),
    courses: Object.fromEntries(Object.entries(source.courses ?? {}).filter(([key, value]) =>
      /^(g[3-6]|final):[0-2]$/.test(key) && value?.medal >= 1 && value.medal <= 3)
      .map(([key, value]) => [key, { ...value, times: validTimes(value.times) }])),
    playMs: Number.isFinite(source.playMs) && source.playMs > 0 ? source.playMs : 0,
    course: 2,
    records,
    history: Array.isArray(source.history) ? source.history.filter((id) => typeof id === "string").slice(0, 32) : [],
    items: {},
    equipped: null,
    introduced: source.introduced === true,
    bossSeen: source.bossSeen === true,
  };
  for (const item of ITEMS) {
    const stamp = source.items?.[item.id]?.unlockedAt;
    if (typeof stamp === "string" || item.count(progress) >= item.target || (source.cape && item.id === "cape")) {
      progress.items[item.id] = { unlockedAt: typeof stamp === "string" ? stamp : null };
    }
  }
  const equipped = source.equipped ?? (source.cape === true ? "cape" : null);
  if (typeof equipped === "string" && progress.items[equipped]) progress.equipped = equipped;
  return progress;
}

export function recordClear(progress, { level, timed, elapsed, misses }, now = new Date(), records = progress.records, saveTime = true) {
  const record = records[level] ?? { medal: 0, times: [], clears: 0 };
  const medal = medalFor(timed, elapsed, misses, level);
  const best = timed && elapsed < (record.times[0] ?? Infinity);
  const medalUpgrade = medal > record.medal;
  record.medal = Math.max(record.medal, medal);
  record.clears++;
  if (timed && saveTime) record.times = [...record.times, Math.round(elapsed)].sort((a, b) => a - b).slice(0, 5);
  records[level] = record;
  const awarded = (records === progress.records ? ITEMS : []).filter((item) => !progress.items[item.id] && item.count(progress) >= item.target);
  for (const item of awarded) progress.items[item.id] = { unlockedAt: now.toISOString() };
  return { medal, best, awarded, medalUpgrade };
}

export function makeShareResult(progress, level, run) {
  return {
    level: LEVELS[level],
    medal: MEDALS[run.latest.medal],
    time: run.timed ? (run.elapsed / 1000).toFixed(1) + "秒" : "",
    equipped: ITEMS.find((item) => item.id === progress.equipped)?.name ?? "",
    isFinal: level === "final",
    best: run.latest.best,
  };
}
