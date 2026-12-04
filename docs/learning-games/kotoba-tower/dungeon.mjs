export const DIFFICULTIES = [
  { label: "やさしい", guardianHp: 75, damageScale: .8, ambush: 15 },
  { label: "ふつう", guardianHp: 90, damageScale: 1, ambush: 22 },
  { label: "むずかしい", guardianHp: 105, damageScale: 1.2, ambush: 30 },
];

export const ELEMENTS = [
  ["火", "ファイアマスター", ["火口のサラマンダー|火口|火の中をおよぐ", "火ばなのランタン|暗い道|火花で道をてらす", "はい色のコウモリ|えんとつ|はいを羽に集める", "すみのトカゲ|火の消えたかまど|しっぽに小さな火がともる", "火の花のせい|火の庭|夜に花をさかせる", "ランプのカメ|火山の道|せ中の明かりで旅人をみちびく"]],
  ["水", "ウォーターマスター", ["貝のきし|水の門|貝がらで身を守る", "しずくのせい|いずみ|落ちる水を集める", "深い海の魚|水のそこ|頭の光でえさをさがす", "あわのクラゲ|水中の広場|あわに乗って進む", "水路のカワウソ|地下の川|丸い石で遊ぶ", "雨玉のカエル|雨の庭|雨音に合わせてなく"]],
  ["風", "ウィンドマスター", ["羽のあるヘビ|高い石の橋|風に乗って空をわたる", "雲の子|とうの上|小さな雲を運ぶ", "風車の鳥|風のへや|羽が風車のように回る", "つむじ風のキツネ|風の道|走ると落ち葉がまう", "空とぶマンタ|空の広場|大きなひれで風をつかむ", "風見のカマキリ|風の門|風の向きを見て待つ"]],
  ["土", "アースマスター", ["木の根のゴーレム|根の広場|根を足にして歩く", "水しょうのカニ|石のほらあな|はさみが光る", "穴ぐらのハリネズミ|土の道|丸くなって坂を走る", "岩のモグラ|地下のへや|岩をほって道を広げる", "こけ石のヤギ|ごつごつした坂|頭の石にこけが生える", "きのこの大男|きのこの森|雨の日に大きくなる"]],
];

export const MONSTERS = ELEMENTS.flatMap(([element, , entries], row) =>
  entries.map((entry, column) => {
    const [name, habitat, trait] = entry.split("|");
    return { id: row * 6 + column, row, column, element, name, habitat, trait };
  }),
);

export function chooseMonster(caught, random = Math.random) {
  let ticket = random() * MONSTERS.reduce((sum, monster) => sum + (caught[monster.id] ? 1 : 3), 0);
  return MONSTERS.find(monster => (ticket -= caught[monster.id] ? 1 : 3) < 0);
}

export function earnedTitles(progress) {
  const titles = ELEMENTS.filter((_, row) => MONSTERS.filter(m => m.row === row).every(m => progress.caught[m.id]))
    .map(([, title]) => title);
  if (titles.length === ELEMENTS.length) titles.push("ダンジョンマスター");
  for (const [minutes, title] of [[30, "とうの旅人"], [120, "ダンジョンたんけん家"], [300, "とうのベテラン"]]) {
    if (progress.playMs >= minutes * 60000) titles.push(title);
  }
  const clears = Object.keys(progress.courses).filter(key => !key.startsWith("final:")).length;
  for (const [count, title] of [[4, "とびらの名人"], [8, "とうのたつじん"], [12, "とうのせいは者"]]) {
    if (clears >= count) titles.push(title);
  }
  return titles;
}
