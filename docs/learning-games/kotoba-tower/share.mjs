const VALID_CHALLENGES = new Set(["g3", "g4", "g5", "g6", "final"]);

export function challengeUrl(pageUrl, level) {
  const url = new URL(pageUrl);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || host === "localhost" || host.endsWith(".local") ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith("[") || !VALID_CHALLENGES.has(level)) return "";
  url.pathname = "/learning-games/kotoba-tower/index.html";
  url.search = "";
  url.searchParams.set("challenge", level);
  url.hash = "";
  return url.href;
}

export function challengeText(result, url) {
  const title = result.isFinal ? "全学年のさいごの番人をとっぱ！" : result.level + "の番人をとっぱ！";
  const score = result.medal + "メダル" + (result.time ? "・" + result.time : "");
  return "【ことばのとう】" + title + " " + score + "\nきみは何秒でクリアできる？\n#ことばのとう #中学受験" + (url ? "\n" + url : "");
}

export function xShareUrl(text) {
  const url = new URL("https://x.com/intent/tweet");
  url.searchParams.set("text", text);
  return url.href;
}

export async function makeShareCard(result, guardianArt = "guardian.webp") {
  const canvas = document.createElement("canvas");
  canvas.width = 900;
  canvas.height = 510;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Card renderer unavailable");
  const bg = ctx.createLinearGradient(0, 0, 900, 510);
  bg.addColorStop(0, "#0b2329");
  bg.addColorStop(1, "#19615d");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 900, 510);
  const renderText = (text, x, y, size, color = "#fff4db") => {
    ctx.fillStyle = color;
    ctx.font = "bold " + size + "px system-ui, sans-serif";
    ctx.fillText(text, x, y);
  };
  const art = new Image();
  art.src = guardianArt;
  try {
    await art.decode();
    ctx.save();
    ctx.globalAlpha = .45;
    ctx.drawImage(art, 350, 0, 675, 510);
    ctx.restore();
  } catch {
    // A card can still be shared if the optional artwork could not be decoded.
  }
  const shadow = ctx.createLinearGradient(0, 0, 880, 0);
  shadow.addColorStop(0, "#071e26");
  shadow.addColorStop(.58, "#071e26d4");
  shadow.addColorStop(1, "#071e2611");
  ctx.fillStyle = shadow;
  ctx.fillRect(0, 0, 900, 510);
  ctx.strokeStyle = "#e8c47d";
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, 864, 474);
  renderText("中受AI先生ラボ", 54, 85, 25);
  renderText("ことばのとう", 52, 160, 62);
  renderText(result.isFinal ? "全学年クリア！" : result.level + "の番人をとっぱ！", 56, 221, 37);
  renderText(result.medal + "メダル", 56, 315, 52, "#ffdd8c");
  renderText(result.time ? result.time + (result.best ? "　じぶんのベスト" : "") : "きみもとうにちょうせん！", 58, 370, 29);
  renderText(result.equipped ? "そうび " + result.equipped : "#ことばのとう", 58, 442, 23);
  return new Promise((resolve, reject) => canvas.toBlob((blob) =>
    blob ? resolve(blob) : reject(new Error("Card could not be exported")), "image/png"));
}
