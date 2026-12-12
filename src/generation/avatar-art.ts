import { avatarSpec, type AvatarSpec } from './avatar-spec'
import { rgb } from './vector-edit'

function blend(a: string, b: string, t: number) {
  const end = rgb(b)
  return (
    '#' +
    rgb(a)
      .map((n, i) =>
        Math.round(n + (end[i] - n) * t)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}
const white = '#ffffff'
const glow = (c: string, amount: number) => blend(c, white, amount)
const shade = (c: string, amount: number) => blend(c, '#231738', amount)
const flip = 'translate(640 0) scale(-1 1)'

function ellipse(x: number, y: number, a: number, b = a) {
  return `M${x - a} ${y}a${a} ${b} 0 1 0 ${2 * a} 0a${a} ${b} 0 1 0 ${-2 * a} 0Z`
}
function glint(x: number, y: number, s: number) {
  return `M${x} ${y - s}q1 ${s - 1} ${s * 0.78} ${s}q${-s * 0.78 + 1} 1 ${-s * 0.78} ${s}q-1 ${-s + 1} ${-s * 0.78} ${-s}q${s * 0.78 - 1} -1 ${s * 0.78} ${-s}Z`
}

// Paths are authored here, never supplied by a model. Keep each piece separate
// so the inspector, hit testing and SVG export use the normal free-canvas data.
export function avatarArt(input: AvatarSpec) {
  const s = avatarSpec.parse(input)
  const { hair: h, eyes: iris, skin, outfit: cloth, accent: ribbon } = s
  const ink = shade(h, 0.78),
    deep = shade(h, 0.47),
    shadow = shade(h, 0.23),
    light = glow(h, 0.34)
  const seam = shade(cloth, 0.72),
    trim = shade(ribbon, 0.52),
    lash = shade(h, 0.84)
  const skinShadow = blend(skin, '#c76c82', 0.28),
    blush = blend(skin, '#fa617e', 0.52)
  const snow = '#fffafa',
    periwinkle = blend('#dee1ff', h, 0.13)
  const layers: string[] = [],
    labels: string[] = []
  let role = '背景'
  let rotation = ''
  function path(d: string, fill: string, stroke = 'none', width = 0, transform = '', opacity = 1) {
    layers.push(
      `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width || 1}" transform="${rotation} ${transform}" opacity="${opacity}" stroke-linejoin="round" stroke-linecap="round"/>`,
    )
    labels.push(role)
  }
  function line(d: string, stroke: string, width: number, transform = '') {
    path(d, 'none', stroke, width, transform)
  }
  function pair(d: string, fill: string, stroke = 'none', width = 0) {
    path(d, fill, stroke, width)
    path(d, fill, stroke, width, flip)
  }
  function bow(x: number, y: number, size: number, angle: number) {
    const t = `translate(${x} ${y}) rotate(${angle}) scale(${size})`
    for (const mirror of ['', ' scale(-1 1)']) {
      const tr = t + mirror
      path('M-5 5Q-25 36 -48 51L-20 51L-9 66L4 13Z', shade(ribbon, 0.18), ink, 5, tr)
      path('M-3 -6C-55 -46 -73 -45 -66 -8C-76 32 -60 47 -7 14Z', ribbon, ink, 5, tr)
      path(
        'M-9 1Q-30 -14 -47 -10Q-38 -3 -35 1Q-57 16 -61 25Q-41 30 -9 10Z',
        shade(ribbon, 0.25),
        'none',
        0,
        tr,
      )
      path('M-59 -18Q-62 -38 -31 -18Q-50 -23 -59 -12Z', glow(ribbon, 0.47), 'none', 0, tr)
    }
    path('M0 -19L16 0L0 20L-16 0Z', glow(ribbon, 0.68), ink, 4, t)
    path('M0 -11L9 1L0 12L-9 0Z', iris, 'none', 0, t)
    path('M0 -11L0 1L-9 0Z', white, 'none', 0, t)
  }
  if (s.background !== 'transparent') {
    path('M0 0H640V640H0Z', s.background)
    if (s.sparkles) {
      path(ellipse(320, 310, 284), glow(s.background, 0.25))
      line(ellipse(320, 310, 296), glow(s.background, 0.6), 2)
    }
  }
  if (s.sparkles) {
    for (const [x, y, k] of [
      [70, 135, 25],
      [563, 86, 16],
      [50, 403, 14],
      [590, 314, 26],
      [159, 47, 10],
      [500, 49, 8],
      [52, 505, 9],
      [578, 531, 9],
    ]) {
      path(glint(x, y, k), k > 16 ? '#fff5c7' : white, glow(ribbon, 0.3), 1.8)
      path(ellipse(x + 19, y - 16, 3), glow(ribbon, 0.45))
    }
  }
  const short = s.hairstyle === 'short',
    bob = s.hairstyle === 'bob',
    tails = s.hairstyle === 'twintails',
    waves = s.hairstyle === 'waves'
  role = '头发'
  if (tails) {
    pair(
      'M159 197C57 135 7 224 40 349C65 451 82 509 21 552Q49 557 74 529Q67 566 34 594C115 604 183 548 158 414C122 289 180 284 197 256Z',
      h,
      ink,
      7,
    )
    pair(
      'M108 220Q42 231 61 329C45 253 98 271 114 349C128 437 161 532 65 579C167 554 169 480 147 383Q125 305 174 262Z',
      shadow,
    )
    pair('M54 247Q74 188 116 219L98 247L86 232L80 252Z', light)
    pair('M64 314C73 389 116 485 68 548C138 486 79 369 64 314Z', glow(h, 0.15))
    role = '发饰'
    pair('M113 183Q127 175 163 206L137 253Q104 253 86 235Z', ribbon, ink, 6)
  }
  role = '头发'
  if (short || bob || tails) {
    const bottom = short ? 443 : tails ? 484 : 530
    pair(
      `M330 109C135 67 72 223 108 357Q113 ${bottom - 37} 77 ${bottom - 20}Q100 ${bottom - 12} 121 ${bottom - 23}L110 ${bottom}Q159 ${bottom - 19} 173 ${bottom - 32}Q222 ${bottom + 11} 330 ${bottom + 12}Z`,
      shadow,
      ink,
      7,
    )
  } else {
    pair(
      waves
        ? 'M327 143C89 120 89 227 90 351C91 428 14 433 46 513C79 571 59 595 22 574C30 629 95 612 103 595Q95 626 67 636L331 636Z'
        : 'M328 119C120 115 89 237 96 350Q104 472 44 526Q73 523 96 501Q85 580 41 636L331 636Z',
      shadow,
      ink,
      7,
    )
    pair(
      waves
        ? 'M127 351C143 446 16 449 72 531Q85 489 142 460Q111 526 124 563Q145 602 92 631L195 631L213 414Z'
        : 'M123 337C154 424 111 475 88 497Q111 492 123 477Q104 600 55 632L156 632Q202 557 194 430Z',
      h,
    )
    pair('M183 392C152 462 183 514 121 607C183 568 189 526 208 493L198 620L309 620L317 439Z', deep)
    pair(
      waves
        ? 'M59 491Q76 438 112 433L109 453Q83 458 59 491Z'
        : 'M122 505Q117 560 88 601Q121 576 141 536L139 550L151 512Z',
      light,
    )
  }
  role = '服装'
  path('M255 460L385 460L391 530Q458 540 478 636H162Q177 548 249 530Z', skin, ink, 7)
  path('M250 470H388L385 511Q327 556 249 526Z', skinShadow)
  path('M148 636C152 553 209 514 258 518Q320 581 382 518C441 514 488 548 492 636Z', cloth, seam, 7)
  pair('M157 632Q170 570 213 553Q178 598 193 632Z', glow(cloth, 0.24))
  pair('M216 631Q212 603 222 581L242 632Z', shade(cloth, 0.25))
  if (s.clothing === 'hoodie') {
    pair('M317 579C257 550 252 479 198 503Q119 521 185 587Q227 610 317 600Z', cloth, seam, 7)
    pair('M202 524Q143 534 204 579Q249 579 284 593Z', shade(cloth, 0.32))
    pair('M194 509Q144 519 172 556Q172 531 214 519Z', glow(cloth, 0.49))
    pair('M268 587L262 630', 'none', seam, 10)
    pair('M268 587L262 630', 'none', snow, 5)
    path('M320 574V636', 'none', seam, 4)
    path(ellipse(320, 600, 10), ribbon, seam, 4)
  } else if (s.clothing === 'sweater') {
    path('M230 509Q322 541 410 509L411 563Q323 615 229 563Z', cloth, seam, 7)
    for (let i = 0; i < 11; i++) {
      const x = 242 + i * 15,
        dy = 20 * Math.sin((i * Math.PI) / 10)
      line(`M${x} ${532 + dy}l-2 27`, shade(cloth, 0.23), 4)
    }
    path(glint(320, 609, 17), ribbon, seam, 3)
  } else {
    if (s.clothing === 'maid') {
      pair(
        'M232 514Q180 509 196 538Q167 547 183 572Q154 594 174 610L161 635H213C196 574 248 569 269 533Z',
        snow,
        seam,
        6,
      )
      pair('M191 547L220 548L201 555L187 569L198 550Z M178 594L205 582L187 600Z', periwinkle)
    }
    pair('M317 563Q248 532 244 506L194 537Q213 590 320 606Z', snow, seam, 6)
    if (s.clothing === 'sailor') pair('M209 535Q235 574 314 589', 'none', cloth, 7)
    role = '领结'
    bow(320, 572, 1, 0)
  }
  rotation = `rotate(${s.tilt} 320 347)`
  role = '耳朵'
  if (s.ears === 'elf') {
    pair('M152 369L38 311Q65 397 143 423Z', skin, ink, 6)
    pair('M141 389L68 338Q93 378 141 405Z', skinShadow)
  } else {
    pair(ellipse(134, 386, 33, 39), skin, ink, 6)
    pair('M128 381Q111 370 124 397', 'none', skinShadow, 6)
  }
  role = '脸部'
  path(
    'M320 132C164 132 111 271 132 382C138 469 198 501 300 516Q321 521 340 516C446 503 506 463 512 383C529 230 447 132 320 132Z',
    skin,
    ink,
    7,
  )
  const cast =
    s.bangs === 'parted'
      ? 'Q392 341 332 242Q309 307 242 327L248 304L160 369'
      : s.bangs === 'straight'
        ? 'Q404 325 323 324Q218 325 160 314'
        : 'Q407 335 363 266L376 330L304 324L300 315L296 323Q262 322 236 311L241 278Q215 331 159 369'
  path('M148 322L151 278L297 160L468 226L498 393L478 351' + cast + 'L151 395Z', skinShadow)
  pair('M147 432Q173 486 279 507Q168 476 147 432Z', glow(skin, 0.42))
  role = '腮红'
  for (const m of ['', flip]) {
    path(ellipse(190, 437, 36, 13), blush, 'none', 0, m, 0.35)
    for (const dx of [0, 12, 24]) line(`M${179 + dx} 432l-5 10`, blush, 4.5, m)
    path(ellipse(206, 431, 4, 2.5), snow, 'none', 0, m)
  }
  function eye(m: string, closed: boolean) {
    role = '眉毛'
    const pout = s.expression === 'pout'
    line(pout ? 'M190 292Q218 290 253 309' : 'M190 305Q221 292 249 298', blend(deep, skin, 0.24), 6, m)
    if (closed) {
      role = '睫毛'
      path('M166 374Q213 328 274 375Q220 347 178 388L157 373L178 377Z', lash, lash, 3, m)
      line('M179 372L166 357', lash, 4, m)
      return
    }
    const sleepy = s.expression === 'sleepy'
    const frame = sleepy
      ? 'M164 351Q235 346 279 361Q283 428 221 429Q165 430 164 351Z'
      : 'M163 355Q186 307 265 329C285 352 285 418 236 428Q170 446 163 355Z'
    role = '眼白'
    path(frame, snow, 'none', 0, m)
    role = '眼睛'
    const sclera = sleepy
      ? 'M182 352Q226 350 263 358C270 399 253 425 221 426Q174 422 182 352Z'
      : 'M182 336Q215 316 255 330C279 372 264 427 222 427C178 426 170 374 182 336Z'
    path(sclera, shade(iris, 0.36), lash, 5, m)
    path('M184 379Q222 399 260 369Q257 422 223 424Q190 424 184 379Z', iris, 'none', 0, m)
    path('M191 397Q226 408 256 390Q248 420 220 421Q201 420 191 397Z', glow(iris, 0.36), 'none', 0, m)
    path(ellipse(223, sleepy ? 373 : 362, 19, sleepy ? 20 : 31), shade(iris, 0.7), 'none', 0, m)
    role = '眼睛高光'
    path('M199 411Q214 394 236 411Q229 423 211 418Z', glow(iris, 0.77), 'none', 0, m)
    const y = sleepy ? 365 : 346
    path(ellipse(202, y, 15, 13), white, 'none', 0, m)
    path(ellipse(244, 388, 6), white, 'none', 0, m)
    path(glint(190, 389, 7), white, 'none', 0, m)
    if (!sleepy) path(ellipse(218, 337, 4.2), snow, 'none', 0, m)
    role = '睫毛'
    path(
      sleepy
        ? 'M155 340C205 345 234 338 279 356L279 366Q234 354 163 359Z'
        : 'M156 330Q167 337 175 331C205 308 256 316 277 331Q287 342 272 340Q206 313 166 366Q158 357 156 330Z',
      lash,
      lash,
      3,
      m,
    )
    line(sleepy ? 'M177 349L164 337' : 'M188 330L177 314', lash, 5, m)
    line('M177 402Q183 414 193 419', shade(iris, 0.52), 3.5, m)
  }
  eye('', false)
  eye(flip, s.expression === 'wink')
  role = '嘴巴'
  const lip = blend(ink, '#b64556', 0.45)
  if (s.expression === 'grin' || s.expression === 'wink') {
    path('M296 444Q321 451 344 444Q339 478 321 477Q302 478 296 444Z', '#923f60', lip, 4)
    path('M304 461Q316 451 336 462Q322 488 304 461Z', '#fc94a5')
  } else if (s.expression === 'surprised') {
    path(ellipse(320, 456, 12, 15), '#a84965', lip, 4)
    path(ellipse(320, 462, 8, 5), '#ff9da7')
  } else if (s.expression === 'pout') line('M303 450Q313 441 326 452M330 442Q322 452 330 458', lip, 4.5)
  else if (s.expression === 'sleepy') line('M306 453Q315 445 331 451', lip, 4)
  else if (s.expression === 'calm') line('M309 450L331 450', lip, 4)
  else line('M299 446Q312 463 321 449Q333 462 344 445', lip, 4.5)
  role = '眼镜'
  if (s.glasses) {
    pair(ellipse(221, 383, 72, 66), 'none', seam, 6)
    pair('M164 376Q168 352 186 346', 'none', white, 4)
    line('M293 377Q320 364 347 377M149 370L119 351M491 370L520 351', seam, 6)
  }

  role = '头发'
  if (s.ahoge && s.headwear !== 'beret') {
    path('M335 122C390 20 290 -6 221 64Q301 28 324 105Z', h, ink, 6)
    path('M254 49Q315 8 342 61Q305 29 254 49Z', light)
  }
  if (s.ears === 'cat') {
    role = '耳朵'
    pair('M108 239C81 174 93 86 117 57Q139 40 249 131Z', h, ink, 7)
    pair('M119 94Q153 103 202 157L123 211Q102 169 119 94Z', blush, deep, 5)
    pair('M124 129L154 157L155 139L177 175L118 199Z', glow(skin, 0.25))
  }
  if (s.ears === 'bunny') {
    role = '耳朵'
    pair('M176 187C71 84 117 3 152 37Q192 58 223 155Z', glow(h, 0.67), ink, 7)
    pair('M179 164Q118 88 142 60Q161 51 205 156Z', blush)
  }
  role = '头发'
  const fringe =
    s.bangs === 'straight'
      ? 'Q458 289 449 302L401 307L392 279L389 309L326 312L322 294L317 312L247 310L236 280L232 307L180 300Q177 293 173 266'
      : s.bangs === 'parted'
        ? 'Q474 339 482 342Q391 322 331 213Q309 283 254 317L265 268Q223 329 154 349L173 266'
        : 'Q471 335 478 347Q413 334 360 233Q355 278 369 319L308 312L294 281L292 313Q263 310 242 300L252 237Q219 309 154 353L173 266'
  path(
    'M173 266Q141 325 93 341L111 310L65 346C73 186 173 96 311 96C452 83 557 188 551 340Q506 325 468 265' +
      fringe +
      'Z',
    h,
    ink,
    7,
  )
  path('M92 293Q122 131 302 111C186 143 127 197 92 293Z', glow(h, 0.14))
  path('M384 121Q534 173 548 332L516 311Q496 177 384 121Z', shadow)
  if (s.bangs === 'straight') {
    path(
      'M177 273L191 236L194 296L227 301L186 295Z M325 308L341 251L338 308Z M408 302L431 236L424 301Z',
      shadow,
    )
    line('M246 306Q241 282 245 261M386 300L378 260', deep, 3)
  } else if (s.bangs === 'parted') {
    path('M210 305Q282 225 303 189Q247 304 210 305Z M338 213Q387 277 443 313Q397 303 338 213Z', shadow)
    line('M307 221Q325 196 327 172M323 200Q342 186 359 177', deep, 4)
  } else {
    path(
      'M255 234Q239 288 187 323Q235 268 255 234Z M351 220Q343 255 359 314L340 310Q335 267 351 220Z M369 235Q396 292 451 330Q393 295 369 235Z',
      shadow,
    )
    line('M249 245Q258 217 273 199M359 238Q363 215 371 199M291 308Q286 285 290 266', deep, 4)
  }
  // Curved temple locks frame the cheeks in front of the fringe.
  const ends = short
    ? 'C130 363 170 374 173 404L138 383L141 418Q89 391 110 306'
    : bob
      ? 'C140 392 163 447 192 464L160 458L174 490Q83 460 106 310'
      : 'C116 402 167 469 208 476Q172 483 145 453Q157 487 181 508C100 492 76 375 111 310'
  pair('M182 246Q169 275 152 317' + ends + 'Q130 267 182 246Z', h)
  pair('M152 317' + ends, 'none', ink, 7)
  if (!short) {
    pair('M110 321Q94 409 147 452Q122 419 129 350Q118 363 110 321Z', shadow)
    pair('M132 346Q130 399 153 435', 'none', deep, 3)
  }
  path(
    'M131 245Q144 210 163 205C175 201 171 223 193 211Q201 208 192 224Q185 237 166 247Q155 253 155 238Q124 262 131 245Z',
    light,
  )
  path(
    'M232 202Q241 166 257 179Q282 193 304 179C327 162 318 210 306 212Q296 198 271 210Q219 241 232 202Z',
    light,
  )
  path('M384 186Q390 199 411 193C429 187 449 234 430 221L417 215Q410 232 398 219Q379 205 384 186Z', light)
  path(ellipse(340, 198, 6, 10) + ellipse(211, 218, 5, 7), glow(h, 0.56))
  line('M155 186Q193 141 247 133', glow(h, 0.42), 4)
  role = '头饰'
  if (s.headwear === 'lace') {
    path('M102 248Q121 97 274 81Q448 46 545 232L520 253Q448 102 302 115Q171 119 119 262Z', periwinkle, ink, 6)
    path(
      'M103 232Q80 184 129 170Q115 128 174 122Q174 85 232 90Q250 53 295 74Q342 43 373 76Q433 64 442 108Q498 99 498 155Q549 165 539 213L521 232Q449 91 312 108Q166 114 119 247Z',
      snow,
      ink,
      6,
    )
    path(
      'M130 171L155 190L139 162Z M174 122L197 150L184 116Z M232 91L248 121L244 86Z M295 75L307 103L310 70Z M373 79L358 106L387 78Z M442 109L416 131L448 118Z M498 156L472 168L509 164Z',
      periwinkle,
    )
    line('M120 249Q194 94 324 111Q449 98 521 232', ink, 6)
  } else if (s.headwear === 'beret') {
    path('M96 227Q50 116 177 73Q300 13 441 66Q552 102 518 192Q352 85 96 227Z', cloth, ink, 7)
    path('M109 193Q232 104 419 119Q486 127 523 170L514 205Q355 96 106 238Z', shade(cloth, 0.23), ink, 6)
    path('M143 126Q219 52 331 66Q240 73 171 132Z', glow(cloth, 0.26))
    path('M287 48L275 20L297 17L305 48Z', cloth, ink, 5)
    line('M141 203Q244 137 374 143', glow(cloth, 0.52), 3)
  }
  role = '发饰'
  if (s.clip === 'bow') bow(507, 275, 0.72, 20)
  if (s.clip === 'cross') {
    line('M460 235L517 279M510 226L469 291', ink, 17)
    line('M460 235L517 279M510 226L469 291', ribbon, 10)
  }
  if (s.clip === 'stars') {
    for (const [x, y, k] of [
      [487, 235, 1],
      [517, 277, 0.68],
    ]) {
      const tr = `translate(${x} ${y}) scale(${k}) rotate(15)`
      path('M0 -32L10 -10L33 -8L16 9L20 31L0 20L-22 31L-16 8L-33 -8L-10 -11Z', ribbon, ink, 5, tr)
      path('M0 -20L4 -4L-18 -4L-7 -8Z', white, 'none', 0, tr)
    }
  }
  if (s.clip === 'flower') {
    for (let i = 0; i < 5; i++) {
      const tr = `rotate(${i * 72} 491 262)`
      path('M491 262C447 228 476 204 491 220C510 201 537 230 491 262Z', ribbon, trim, 4, tr)
      path('M490 256L484 233L493 242L499 235Z', glow(ribbon, 0.52), 'none', 0, tr)
    }
    path(ellipse(491, 262, 13), '#ffce67', ink, 4)
  }
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640">${layers.join('')}</svg>`,
    labels,
  }
}
