import type { Postcard } from "./story"

// The reader animates these paths directly. The printable version always uses their resting positions.
export const sunlight =
  "M286 357h274l-96 6 21 4-72 5 83 3-100 3 78 5-101 6 121 6-121 2 84 9-107 4 45-12-23-7 22-9-43-4 65-9-58-4z"
export const trail = "M104 68C222 21 214 194 408 145S362 12 367 94q1 44 137 3"
export const plane = [
  ["#ffdbb0", "M0 0L127-16 32 51 38 14Z"],
  ["#fffbea", "M0 0L127-16 43 12ZM127-16L85 53 43 23Z"],
  ["#db866a", "M32 51L43 23 62 34Z"],
] as const
export const planePosition = "translate(480 91) rotate(-12)"

function coast(print: boolean) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 800 600">
<defs>
 <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#6488be"/><stop offset=".39" stop-color="#efaba1"/><stop offset=".69" stop-color="#ffce84"/></linearGradient>
 <linearGradient id="water" x2="1" y2=".2"><stop stop-color="#768cb6"/><stop offset=".52" stop-color="#f9ae84"/><stop offset="1" stop-color="#977ba0"/></linearGradient>
 <pattern id="win" width="24" height="28" patternUnits="userSpaceOnUse"><path fill="#644357" d="M4 3h12v17H4z"/><path fill="#ffb16a" d="M5 4h4v13H5z"/></pattern>
 <pattern id="grain" width="3" height="3" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".6" fill="#4a3052" opacity=".26"/></pattern>
 <g id="pine"><path fill="#273753" d="M-3 0l1-85 7 85z"/><path d="M-32-44q-8-9 4-14-4-16 9-17-3-12 10-14 15-23 30 6 18 0 14 22 20 25-18 22z" fill="#354263"/><path d="M-13-87q12-24 32 2 15-1 16 20L21-74 7-71 0-85z" fill="#9b5962"/></g>
 <g id="petal"><path d="M0 0Q-8-45-19-45Q-26-64-12-57Q-2-72 2-59Q17-56 3-45L4 0" fill="#ff9753"/><circle cy="-52" r="5" fill="#ffd27c"/></g>
</defs>
<path fill="url(#sky)" d="M0 0H800V600H0z"/>
<g fill="#fff1c9"><circle cx="432" cy="318" r="94" opacity=".17"/><circle cx="432" cy="318" r="74"/>
<path opacity=".84" d="M0 142q34-27 79-22 42-48 111 0 32-8 59 18l59 6-106 5L0 155ZM800 200q-33-35-90-29-49-63-113-7-28-20-80 19l-164 18 220-3 227 18z"/>
<path d="M0 228l130-7 90 5 121-2-72 10H0zM497 95l172-8 103 10-133 3zM201 300l146-11 84 9-140 2z" opacity=".6"/></g>
<path d="M0 334l142-21 94 17 67 17 57 11H0ZM800 331l-88-40-135 44-51 15-54 9h328" fill="#a86775"/>
<path fill="url(#water)" d="M0 356h800v125H0z"/>
${print ? `<path fill="#ffe499" d="${sunlight}"/>` : ""}
<path stroke="#ffe1ad" stroke-width="2" d="M254 367h59m213 8h83m-69 20h48m-327-7h89m166-24h9"/>
<g fill="#863f54"><path d="M-50 257l72-25h108l92 45v136H0z"/><path fill="#e37452" d="M0 252h130v159H0zM148 300h124v120H148z"/><path d="M125 302l34-24h91l38 24z"/><path fill="url(#win)" d="M0 262h122v117H0zM164 308h101v92H164z"/><path d="M78 282v-79l27-33 27 33v79"/><path fill="#ed8856" d="M78 207h39v80H78z"/><path d="M75 207l23-39 22 39z"/><circle cx="98" cy="226" r="11" fill="#ffe1a1"/><path stroke="#774451" stroke-width="3" d="M98 218v9l6 4"/></g>
<g stroke="#3c3858" fill="none" stroke-width="4" stroke-linecap="round"><path d="M295 209q11-3 20 7 1-8 16-14m-71-19q11 0 14 7 6-10 18-10m232 81q9-4 16 6 5-10 17-11"/></g>
<path fill="#ca705e" d="M0 390l310 9 210 36 280-7v172H0z"/>
<path fill="#f29860" d="M0 424q245 0 414-12 200 0 386-24v212H0z"/>
<path fill="#ffcb80" d="M326 403q208 20 91 48C268 489 186 495 162 600h373c-157-74-30-99 2-146 26-39-67-51-211-51"/>
<path fill="#fff2b8" d="M414 418c185 33-119 44-144 182h15c10-109 327-153 129-182"/>
<use href="#pine" transform="translate(44 462)scale(2)"/><use href="#pine" transform="translate(168 440)scale(1.3)"/><use href="#pine" transform="translate(238 426)scale(.76)"/><use href="#pine" transform="translate(275 414)scale(.43)"/><use href="#pine" transform="translate(760 421)scale(2.4)"/><use href="#pine" transform="translate(701 426)scale(1.1)"/>
<path fill="#3a3658" d="M0 443q78-60 161 8l104 16Q82 513 134 600H0zM800 400q-51 43-119 34l-115 79-95 37 38 50h291z"/>
<g transform="translate(574 284) rotate(3)"><path fill="#38344d" d="M40 94h32v151H40z"/><path fill="#933547" d="M0 117V30q0-54 75-43 41 0 41 43v87z"/><path fill="#ec5242" d="M0 116V26q0-79 84-28v118z"/><path d="M-6 5q5-30 46-27 61-2 78 30z" fill="#ff8651"/><path fill="#5c3045" d="M10 26h63v12H10z"/><path stroke="#ffbc71" stroke-width="4" d="M9 24h65"/><path fill="#fff1bc" d="M23 58h38v25H23z"/><path fill="none" stroke="#ed7049" stroke-width="3" d="M23 58l19 15 19-15"/><path fill="#a5353c" d="M-5 108h127v11H-5z"/></g>
${
  print
    ? `<path fill="none" stroke="#fff3ce" stroke-width="2" stroke-dasharray="8 8" d="${trail}"/>
<g transform="${planePosition}">${plane.map(([fill, d]) => `<path fill="${fill}" d="${d}"/>`).join("")}</g>`
    : ""
}
<path fill="#243250" d="M0 498l55 31-9-25 72 47-14-45 36 40 28-24-6 44 51-18-31 52H0ZM800 470l-54 42 2-35-37 58-8-48-51 56-12-15-22 25-23-27-39 46-49-12-7 40h300z"/>
<use href="#petal" transform="translate(55 555)rotate(-9)scale(1.1)"/><use href="#petal" transform="translate(151 589)rotate(26)scale(.7)"/><use href="#petal" transform="translate(710 566)rotate(25)scale(1.4)"/><use href="#petal" transform="translate(674 563)rotate(-20)"/><use href="#petal" transform="translate(621 588)rotate(-10)scale(.7)"/>
<path fill="url(#grain)" d="M0 0H800V600H0z"/></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export const art = coast(false)

export async function printCard({ badges, stats }: Postcard, title: string, brand: string) {
  const image = new Image()
  image.src = coast(true)
  await image.decode()
  const canvas = new OffscreenCanvas(1080, 1440)
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("Canvas unavailable")
  ctx.fillStyle = "#fff6e5"
  ctx.fillRect(0, 0, 1080, 1440)
  ctx.drawImage(image, 48, 48, 984, 738)
  ctx.textAlign = "center"
  ctx.fillStyle = "#a4442e"
  ctx.font = "bold 34px sans-serif"
  ctx.fillText(title, 540, 878)
  ctx.fillStyle = "#293554"
  ctx.font = "bold 84px serif"
  ctx.fillText(badges[0], 540, 994, 960)
  ctx.font = "36px sans-serif"
  ctx.fillText(badges.slice(1).join("  /  "), 540, 1065, 940)
  stats.forEach(([label, value], i) => {
    const x = ((i + 0.5) * 960) / stats.length + 60
    ctx.font = "bold 60px sans-serif"
    ctx.fillText(String(value), x, 1190, 300)
    ctx.font = "32px sans-serif"
    ctx.fillText(label, x, 1248, 300)
  })
  ctx.setLineDash([8, 8])
  ctx.strokeStyle = "#c27e60"
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(58, 1304)
  ctx.lineTo(1022, 1304)
  ctx.stroke()
  ctx.font = "bold 30px sans-serif"
  ctx.fillStyle = "#a4442e"
  ctx.fillText(brand, 540, 1380)
  return canvas.convertToBlob({ type: "image/png" })
}
