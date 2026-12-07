/**
 * Sinh ảnh minh họa SVG cho dữ liệu mẫu (public/seed/*.svg).
 * Vẽ bằng code: không cần mạng, không dính bản quyền ảnh thật.
 * Chạy: npx tsx scripts/gen-seed-images.ts   (kết quả đã được commit — chỉ chạy lại khi muốn đổi kiểu)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const outDir = resolve(import.meta.dirname, "../public/seed");
mkdirSync(outDir, { recursive: true });

interface Theme {
  slug: string;
  label: string;
  hue: number; // 0–360, màu chủ đạo của nền
  floor: string; // màu sàn
  courts: number;
}

const THEMES: Theme[] = [
  { slug: "xanh-cau-giay", label: "Xanh Cầu Giấy", hue: 150, floor: "#1f8a4c", courts: 6 },
  { slug: "xanh-thanh-xuan", label: "Xanh Thanh Xuân", hue: 160, floor: "#2a9d6b", courts: 4 },
  { slug: "xanh-ha-dong", label: "Xanh Hà Đông", hue: 35, floor: "#b9783b", courts: 5 },
  { slug: "phuong-hoang-dong-da", label: "Phượng Hoàng Đống Đa", hue: 215, floor: "#2b5fa8", courts: 4 },
  { slug: "phuong-hoang-long-bien", label: "Phượng Hoàng Long Biên", hue: 200, floor: "#2f7fb5", courts: 3 },
  { slug: "phuong-hoang-my-dinh", label: "Phượng Hoàng Mỹ Đình", hue: 225, floor: "#3a63b8", courts: 4 },
  { slug: "sai-gon-xanh-q7", label: "Sài Gòn Xanh Quận 7", hue: 140, floor: "#1a7f5a", courts: 6 },
  { slug: "sai-gon-xanh-binh-thanh", label: "Sài Gòn Xanh Bình Thạnh", hue: 170, floor: "#23957a", courts: 4 },
  { slug: "sai-gon-xanh-thu-duc", label: "Sài Gòn Xanh Thủ Đức", hue: 120, floor: "#2d8f45", courts: 3 },
];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** Một sân nhìn từ trên xuống, kích thước theo tỉ lệ thật (13,4m × 6,1m cho đánh đôi) */
function court(x: number, y: number, w: number, floor: string): string {
  const h = w * (6.1 / 13.4);
  const line = `stroke="#ffffff" stroke-width="2" fill="none"`;
  const sx = w / 13.4;
  const sy = h / 6.1;
  const singlesInset = 0.46 * sy;
  const shortService = 1.98 * sx;
  const backDoubles = 0.76 * sx;
  return `<g transform="translate(${x} ${y})">
    <rect width="${w}" height="${h}" fill="${floor}" rx="2"/>
    <rect width="${w}" height="${h}" ${line}/>
    <line x1="0" y1="${singlesInset}" x2="${w}" y2="${singlesInset}" ${line}/>
    <line x1="0" y1="${h - singlesInset}" x2="${w}" y2="${h - singlesInset}" ${line}/>
    <line x1="${w / 2}" y1="0" x2="${w / 2}" y2="${h}" stroke="#fff" stroke-width="3"/>
    <line x1="${w / 2 - shortService}" y1="0" x2="${w / 2 - shortService}" y2="${h}" ${line}/>
    <line x1="${w / 2 + shortService}" y1="0" x2="${w / 2 + shortService}" y2="${h}" ${line}/>
    <line x1="${backDoubles}" y1="0" x2="${backDoubles}" y2="${h}" ${line}/>
    <line x1="${w - backDoubles}" y1="0" x2="${w - backDoubles}" y2="${h}" ${line}/>
    <line x1="${backDoubles}" y1="${h / 2}" x2="${w / 2 - shortService}" y2="${h / 2}" ${line}/>
    <line x1="${w / 2 + shortService}" y1="${h / 2}" x2="${w - backDoubles}" y2="${h / 2}" ${line}/>
  </g>`;
}

function shuttlecock(cx: number, cy: number, s: number, fill: string): string {
  return `<g transform="translate(${cx} ${cy}) rotate(-35) scale(${s})" fill="${fill}">
    <circle cx="0" cy="22" r="9"/>
    <path d="M-9 18 L-24 -20 Q0 -30 24 -20 L9 18 Z" opacity="0.92"/>
    <path d="M-5 -24 L-3 16 M5 -24 L3 16 M0 -26 L0 16" stroke="#fff" stroke-width="1.6" fill="none" opacity="0.7"/>
  </g>`;
}

function frame(t: Theme, body: string, variant: number): string {
  const c1 = `hsl(${t.hue} 55% 18%)`;
  const c2 = `hsl(${t.hue} 60% 32%)`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" role="img" aria-label="${esc(t.label)} — ảnh minh họa">
  <defs>
    <linearGradient id="bg${variant}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${c2}"/><stop offset="1" stop-color="${c1}"/>
    </linearGradient>
    <radialGradient id="glow${variant}" cx="0.5" cy="0.35" r="0.7">
      <stop offset="0" stop-color="#fff" stop-opacity="0.28"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="800" height="500" fill="url(#bg${variant})"/>
  <rect width="800" height="500" fill="url(#glow${variant})"/>
  ${body}
  <rect y="430" width="800" height="70" fill="#000" opacity="0.38"/>
  <text x="32" y="474" font-family="system-ui, 'Segoe UI', Arial, sans-serif" font-size="28" font-weight="700" fill="#fff">${esc(t.label)}</text>
  <text x="768" y="474" text-anchor="end" font-family="system-ui, sans-serif" font-size="14" fill="#fff" opacity="0.8">Ảnh minh họa dữ liệu mẫu</text>
</svg>
`;
}

function variantSingle(t: Theme): string {
  const w = 600;
  return frame(t, court(100, 110, w, t.floor) + shuttlecock(690, 90, 1.3, "#fff"), 1);
}

function variantRows(t: Theme): string {
  const cols = t.courts > 4 ? 2 : 1;
  const rows = Math.ceil(t.courts / cols);
  const w = cols === 2 ? 330 : 520;
  const h = w * (6.1 / 13.4);
  const gap = 18;
  const totalW = cols * w + (cols - 1) * gap;
  const totalH = rows * h + (rows - 1) * gap;
  const x0 = (800 - totalW) / 2;
  const y0 = (430 - totalH) / 2;
  let body = "";
  for (let i = 0; i < t.courts; i++) {
    body += court(x0 + (i % cols) * (w + gap), y0 + Math.floor(i / cols) * (h + gap), w, t.floor);
  }
  return frame(t, body, 2);
}

function variantAmbience(t: Theme): string {
  let beams = "";
  for (let i = 0; i < 6; i++) {
    const x = 90 + i * 125;
    beams += `<polygon points="${x},0 ${x - 55},430 ${x + 55},430" fill="#fff" opacity="0.07"/>`;
    beams += `<rect x="${x - 22}" y="14" width="44" height="9" rx="4" fill="#fff" opacity="0.85"/>`;
  }
  return frame(t, beams + shuttlecock(400, 235, 4.2, "#ffffff") + shuttlecock(150, 330, 1.6, "#d7f5e0") + shuttlecock(660, 150, 1.2, "#d7f5e0"), 3);
}

for (const t of THEMES) {
  writeFileSync(resolve(outDir, `${t.slug}-1.svg`), variantSingle(t));
  writeFileSync(resolve(outDir, `${t.slug}-2.svg`), variantRows(t));
  writeFileSync(resolve(outDir, `${t.slug}-3.svg`), variantAmbience(t));
}

// Banner trang chủ
const banner = (title: string, sub: string, hue: number, file: string) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 600" role="img" aria-label="${esc(title)}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 65% 30%)"/><stop offset="1" stop-color="hsl(${hue + 20} 60% 14%)"/></linearGradient></defs>
  <rect width="1600" height="600" fill="url(#g)"/>
  ${court(860, 150, 640, "hsl(" + hue + " 60% 36%)")}
  ${shuttlecock(1380, 110, 1.6, "#fff")}
  <text x="80" y="270" font-family="system-ui, sans-serif" font-size="64" font-weight="800" fill="#fff">${esc(title)}</text>
  <text x="80" y="330" font-family="system-ui, sans-serif" font-size="30" fill="#fff" opacity="0.9">${esc(sub)}</text>
</svg>
`;
  writeFileSync(resolve(outDir, file), svg);
};
banner("Đặt sân cầu lông nhanh chóng", "Xem lịch trống thật, giá rõ ràng, xác nhận tức thì", 150, "banner-1.svg");
banner("Ưu đãi giờ thấp điểm", "Giảm đến 15% cho khung giờ sáng các ngày trong tuần", 200, "banner-2.svg");

// Ảnh đại diện mặc định
writeFileSync(
  resolve(outDir, "avatar-default.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img" aria-label="Ảnh đại diện mặc định"><rect width="120" height="120" fill="#1f8a4c"/><circle cx="60" cy="46" r="22" fill="#fff" opacity="0.92"/><path d="M18 112c4-28 22-38 42-38s38 10 42 38z" fill="#fff" opacity="0.92"/></svg>\n`,
);

console.log(`✔ Đã sinh ${THEMES.length * 3 + 3} ảnh SVG vào ${outDir}`);
