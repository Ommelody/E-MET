/* ── ไอคอนระบบ (กล่องพัสดุ + เครื่องหมายถูก) สร้างจากสีธีม ──────────────
   ใช้ทั้งตอนรันจริง (favicon / apple-touch-icon เปลี่ยนสีตามธีม)
   และสคริปต์สร้างไฟล์ไอคอน PNG ใน public/ */

function mix(hex: string, to: string, t: number) {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const a = p(hex), b = p(to);
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

/** shape: "round" = มุมมน (แท็บ/Android), "full" = เต็มกรอบ (iOS/maskable) */
export function appIconSvg(color: string, shape: "round" | "full" = "round") {
  const light = mix(color, "#ffffff", 0.22), dark = mix(color, "#000000", 0.5);
  const tape = mix(color, "#ffffff", 0.18), badge = mix(color, "#ffffff", 0.15);
  const face1 = mix(color, "#ffffff", 0.9), face2 = mix(color, "#ffffff", 0.75);
  const rx = shape === "full" ? 0 : 112, sc = shape === "full" ? 0.86 : 1, o = 256 * (1 - sc);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient>
<radialGradient id="h" cx=".3" cy=".2" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".18"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
<rect width="512" height="512" rx="${rx}" fill="url(#g)"/><rect width="512" height="512" rx="${rx}" fill="url(#h)"/>
<g transform="translate(${o} ${o}) scale(${sc})"><g transform="translate(-26 -14) translate(256 260) scale(.98) translate(-256 -260)" stroke-linejoin="round" stroke-width="18">
<ellipse cx="256" cy="430" rx="120" ry="18" fill="#000" opacity=".18" stroke="none"/>
<path d="M128 186 256 258v150l-128-72z" fill="${face1}" stroke="${face1}"/>
<path d="M384 186 256 258v150l128-72z" fill="${face2}" stroke="${face2}"/>
<path d="M256 114 384 186 256 258 128 186z" fill="#fff" stroke="#fff"/>
<path d="M174 160 210 140 338 212 302 232z" fill="${tape}" opacity=".9" stroke="none"/>
<path d="M302 232 338 212v58l-36 20z" fill="${color}" opacity=".55" stroke="none"/></g>
<circle cx="352" cy="352" r="78" fill="#fff"/><circle cx="352" cy="352" r="62" fill="${badge}"/>
<path d="M322 354l22 22 40-42" fill="none" stroke="#fff" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/></g></svg>`;
}

export const appIconDataUrl = (color: string, shape: "round" | "full" = "round") =>
  "data:image/svg+xml," + encodeURIComponent(appIconSvg(color, shape));
