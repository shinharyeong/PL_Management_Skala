
// 냉장고 랜딩 히어로 3D(실사 버전): 닫힌 셀장고 냉장고 → 문이 열리며 안쪽 조명이 켜지고 → 출력한 엑셀 문서들이 회오리치며 쏟아져 → 엑셀 시트 바닥에 흩어져 내려앉는다.
// 냉장고는 Blender로 만든 fridge-landing.glb(scripts/blender/build_fridge_landing.py)에 실사 재질(유광 도장, 고무 패킹, 헤어라인 스테인리스, 유리)을 입힌다.
// 문서는 A4 비율 종이 한 장을 여러 장 찍고, 표·숫자가 인쇄된 시트 4종을 캔버스로 그려 붙인다. 종이는 살짝 휘고, 날 때는 바람에 펄럭인다.
// 실제 실내를 찍은 HDRI를 환경광으로 써서 유광 면에 진짜 창과 방이 비치게 하고, 책상은 오크 무늬목 스캔 소재를, 종이에는 섬유 굴곡을 입히고,
// 접촉 그늘(GTAO) → 얕은 초점(피사계 심도) → 필름 그레인·비네팅으로 사진처럼 보이게 한다. 실패하면 기존 CSS 격자가 남는다.
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import fridgeUrl from '../assets/models/fridge-landing.glb?url'
// 실사 스캔 소재(Poly Haven, CC0): 실내 HDRI와 오크 무늬목 책상 상판(색·노멀·거칠기)
import roomHdrUrl from '../assets/textures/loft-hall-1k.hdr?url'
import oakDiffUrl from '../assets/textures/oak-desk-diff.jpg'
import oakNormalUrl from '../assets/textures/oak-desk-normal.jpg'
import oakRoughUrl from '../assets/textures/oak-desk-rough.jpg'

// 연출 시간표(초)
const T = { doorStart: .7, doorEnd: 1.9, pourStart: 1.35, pourSpread: 1.9, fly: 1.7, cameraStart: .9, cameraEnd: 4.1, copy: 3.6 }
const END = T.pourStart + T.pourSpread + .35 + T.fly

const smooth = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x) }
const easeOut = x => { x = Math.min(1, Math.max(0, x)); return 1 - (1 - x) ** 3 }
let seed = 7
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const FONT = "'Spoqa Han Sans Neo', Pretendard, 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif"

// 인쇄된 엑셀 시트 4종을 한 장의 캔버스(2×2)에 그린다.
const PAGE = { w: 1024, h: 1448 }
const SHEETS = [
  { title: '2026년 11월 손익 마감', sub: '전사 · 단위 백만원', cols: ['계정', '계획', '실적', '차이', '달성률'],
    rows: ['매출액', '매출원가', '매출총이익', '인건비', '감가상각비', '지급수수료', '광고선전비', '판매관리비 계', '영업이익', '영업외수익', '영업외비용', '세전이익', '법인세', '당기순이익'], total: [8, 13], pick: [8, 3] },
  { title: '셀별 매출 실적', sub: '11월 · 셀 12개 · 단위 백만원', cols: ['셀', '전월', '당월', '증감', '비중'],
    rows: ['커머스 1셀', '커머스 2셀', '플랫폼셀', '광고셀', '콘텐츠셀', '데이터셀', '파트너셀', '해외 1셀', '해외 2셀', '신사업셀', 'B2B셀', '운영셀', '합계'], total: [12], pick: [2, 2] },
  { title: '판관비 상세', sub: '계정별 · 전년 동월 대비', cols: ['계정', '전년', '당년', '차이', '증감률'],
    rows: ['급여', '상여', '퇴직급여', '복리후생비', '여비교통비', '통신비', '임차료', '지급수수료', '교육훈련비', '소모품비', '판관비 계'], total: [10], pick: [7, 3], chart: true },
  { title: '영업이익 사유 정리', sub: '셀장 작성 · 승인 대기 3건', cols: ['셀', '목표', '실적', '차이', '사유'],
    rows: ['커머스 1셀', '플랫폼셀', '광고셀', '콘텐츠셀', '데이터셀', '파트너셀', '해외 1셀', '신사업셀', 'B2B셀', '합계'], total: [9], pick: [1, 4], memo: true },
]
const won = n => n.toLocaleString('ko-KR')

function drawSheet(g, ox, oy, s) {
  const W = PAGE.w, H = PAGE.h, M = 70
  g.save(); g.translate(ox, oy)
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H)
  // 머리: 엑셀 아이콘 + 제목
  g.fillStyle = '#107c41'; g.beginPath(); g.roundRect(M, M, 64, 64, 10); g.fill()
  g.fillStyle = '#ffffff'; g.font = `700 40px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('X', M + 32, M + 34)
  g.textAlign = 'left'; g.fillStyle = '#111614'; g.font = `700 44px ${FONT}`; g.fillText(s.title, M + 88, M + 22)
  g.fillStyle = '#6b746f'; g.font = `400 24px ${FONT}`; g.fillText(s.sub, M + 90, M + 58)
  g.fillStyle = '#0e8448'; g.fillRect(M, M + 96, W - M * 2, 4)
  // 표: 열 문자 줄 + 행 번호 칸
  const top = M + 130, rowH = s.chart || s.memo ? 58 : 66, numW = 46, colW = [230, 150, 150, 140, W - M * 2 - numW - 670]
  const lettersH = 34, x0 = M + numW
  g.fillStyle = '#f1f3f2'; g.fillRect(M, top, W - M * 2, lettersH); g.fillRect(M, top, numW, lettersH + rowH * (s.rows.length + 1))
  g.fillStyle = '#8a948f'; g.font = `500 20px ${FONT}`; g.textAlign = 'center'
  let cx = x0
  colW.forEach((w, c) => { g.fillText('ABCDE'[c], cx + w / 2, top + lettersH / 2); cx += w })
  for (let r = 0; r <= s.rows.length; r++) g.fillText(String(r + 1), M + numW / 2, top + lettersH + rowH * r + rowH / 2)
  // 머리 행
  const hy = top + lettersH
  g.fillStyle = '#e3f2e8'; g.fillRect(x0, hy, W - M - x0, rowH)
  g.fillStyle = '#1d3a2c'; g.font = `700 25px ${FONT}`
  cx = x0
  colW.forEach((w, c) => { g.textAlign = c ? 'right' : 'left'; g.fillText(s.cols[c], c ? cx + w - 16 : cx + 16, hy + rowH / 2); cx += w })
  // 본문 행
  s.rows.forEach((label, r) => {
    const y = hy + rowH * (r + 1) + rowH / 2, total = s.total.includes(r)
    if (total) { g.fillStyle = '#f6faf7'; g.fillRect(x0, y - rowH / 2, W - M - x0, rowH) }
    const plan = 400 + Math.floor(rand() * 9000), diff = Math.round((rand() - .38) * plan * .22), act = plan + diff
    const cells = [label, won(plan), won(act), (diff > 0 ? '+' : '') + won(diff), s.memo ? ['환율 영향', '신규 고객', '캠페인 지연', '단가 인상', '—', '계약 이월', '물량 감소', '초기 비용', '—', ''][r] : (act / plan * 100).toFixed(1) + '%']
    cx = x0
    cells.forEach((v, c) => {
      g.textAlign = c && !(s.memo && c === 4) ? 'right' : 'left'
      g.font = `${total ? 700 : c ? 500 : 400} ${c === 4 && s.memo ? 22 : 24}px ${FONT}`
      g.fillStyle = c === 3 && diff < 0 ? '#c4372b' : c === 3 ? '#0e7a42' : '#1b2420'
      g.fillText(v, g.textAlign === 'right' ? cx + colW[c] - 16 : cx + 16, y)
      cx += colW[c]
    })
    if (total) { g.strokeStyle = '#1b2420'; g.lineWidth = 2; g.beginPath(); g.moveTo(x0, y - rowH / 2); g.lineTo(W - M, y - rowH / 2); g.stroke() }
  })
  // 칸 줄
  const bottom = hy + rowH * (s.rows.length + 1)
  g.strokeStyle = '#d3dad6'; g.lineWidth = 1.5
  for (let r = 0; r <= s.rows.length + 1; r++) { const y = hy + rowH * r; g.beginPath(); g.moveTo(M, y); g.lineTo(W - M, y); g.stroke() }
  cx = M
  for (const w of [numW, ...colW, 0]) { g.beginPath(); g.moveTo(cx, top); g.lineTo(cx, bottom); g.stroke(); cx += w }
  // 선택된 셀(엑셀의 초록 테두리)
  const [pr, pc] = s.pick
  const px = x0 + colW.slice(0, pc).reduce((a, b) => a + b, 0), py = hy + rowH * (pr + 1)
  g.fillStyle = 'rgba(47,214,123,.16)'; g.fillRect(px, py, colW[pc], rowH)
  g.strokeStyle = '#107c41'; g.lineWidth = 5; g.strokeRect(px, py, colW[pc], rowH)
  g.fillStyle = '#107c41'; g.fillRect(px + colW[pc] - 7, py + rowH - 7, 12, 12)
  // 작은 막대 차트(판관비 시트)
  if (s.chart) {
    const cy = bottom + 70, ch = 230
    g.fillStyle = '#111614'; g.font = `700 26px ${FONT}`; g.textAlign = 'left'; g.fillText('월별 판관비 추이', M, cy)
    for (let i = 0; i < 12; i++) {
      const h = 60 + rand() * (ch - 80), bx = M + 20 + i * 72
      g.fillStyle = i === 10 ? '#107c41' : '#bfe5cd'; g.fillRect(bx, cy + 30 + ch - h, 44, h)
      g.fillStyle = '#8a948f'; g.font = `400 18px ${FONT}`; g.textAlign = 'center'; g.fillText(`${i + 1}월`, bx + 22, cy + ch + 50)
    }
  }
  // 승인 도장(사유 시트)
  if (s.memo) {
    g.save(); g.translate(W - 210, bottom + 130); g.rotate(-.18)
    g.strokeStyle = 'rgba(196,55,43,.78)'; g.lineWidth = 6; g.beginPath(); g.arc(0, 0, 78, 0, Math.PI * 2); g.stroke()
    g.lineWidth = 2.5; g.beginPath(); g.arc(0, 0, 66, 0, Math.PI * 2); g.stroke()
    g.fillStyle = 'rgba(196,55,43,.82)'; g.font = `700 36px ${FONT}`; g.textAlign = 'center'; g.fillText('승 인', 0, -6)
    g.font = `500 18px ${FONT}`; g.fillText('2026.11.28', 0, 30); g.restore()
    g.fillStyle = '#52525b'; g.font = `400 22px ${FONT}`; g.textAlign = 'left'
    g.fillText('※ 차이 10% 이상 셀은 사유 필수 입력', M, bottom + 60)
  }
  // 쪽 번호
  g.fillStyle = '#9aa29e'; g.font = `400 20px ${FONT}`; g.textAlign = 'center'; g.fillText('셀장고 · 1 / 1', W / 2, H - 50)
  g.restore()
}

/** 밝기(높이)로 노멀 맵을 만든다. 어두운 결·홈이 파인 것으로 보인다. */
function normalFrom(source, size, strength) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(source, 0, 0, size, size)
  const px = g.getImageData(0, 0, size, size).data, h = new Float32Array(size * size)
  for (let i = 0; i < h.length; i++) h[i] = (px[i * 4] * .3 + px[i * 4 + 1] * .59 + px[i * 4 + 2] * .11) / 255
  const out = g.createImageData(size, size), o = out.data, at = (x, y) => h[((y + size) % size) * size + (x + size) % size]
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * strength, dy = (at(x, y + 1) - at(x, y - 1)) * strength
    const l = Math.hypot(dx, dy, 1), i = (y * size + x) * 4
    o[i] = (-dx / l * .5 + .5) * 255; o[i + 1] = (dy / l * .5 + .5) * 255; o[i + 2] = (1 / l * .5 + .5) * 255; o[i + 3] = 255
  }
  g.putImageData(out, 0, 0)
  const texture = new THREE.CanvasTexture(c)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  return texture
}

/** 종이 섬유: 짧은 섬유 가닥과 미세한 얼룩을 그린 캔버스. */
function paperFibers(size) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')
  g.fillStyle = '#808080'; g.fillRect(0, 0, size, size)
  for (let i = 0; i < size * 6; i++) {
    const x = rand() * size, y = rand() * size, a = rand() * Math.PI, l = 2 + rand() * 9
    g.strokeStyle = rand() < .5 ? `rgba(255,255,255,${.06 + rand() * .12})` : `rgba(0,0,0,${.05 + rand() * .1})`
    g.lineWidth = .5 + rand()
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke()
  }
  return c
}

/** 필름 그레인·비네팅·살짝 따뜻한 색 보정(출력 뒤 sRGB 단계). */
const FilmShader = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, grain: { value: .03 }, vignette: { value: .16 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float time, grain, vignette; varying vec2 vUv;
    float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      c.rgb += (rnd(gl_FragCoord.xy + fract(time) * 91.7) - .5) * grain;
      vec2 d = vUv - .5;
      c.rgb *= 1. - dot(d, d) * vignette * 2.;
      c.rgb *= vec3(1.012, 1., .985);
      gl_FragColor = c;
    }`,
}

/** 냉장고 히어로를 holder 안에 그린다.
 * Args: hero 히어로 구역, holder 캔버스 자리, gate 인트로가 끝나면 풀리는 Promise,
 *       onReady 장면 준비 완료 알림, onDive 줌인 진행도(0~1)를 매 프레임 알림, onPacked 줌인이 끝났을 때 알림.
 * Returns: { packUp 문서를 냉장고에 다시 넣고 문으로 줌인, dispose 정리 }. 실패하면 예외를 던진다.
 * Side Effects: WebGL 캔버스·관찰자·이벤트를 붙인다(dispose로 해제).
 */
export async function mountFridgeHero({ hero, holder, gate, onReady = () => {}, onDive = () => {}, onPacked = () => {} }) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  await document.fonts.ready
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = .86
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#ffffff')
  scene.fog = new THREE.Fog('#ffffff', 30, 66)
  // 방 안 환경광: 유광 냉장고와 유리 선반에 창·조명이 비친다
  const pmrem = new THREE.PMREMGenerator(renderer)
  // 실내 HDRI(창이 큰 로프트): 반사·간접광. 배경은 흰 페이지에 맞춰 그대로 흰색
  const [roomHdr, oakDiff, oakNormal, oakRough] = await Promise.all([
    new HDRLoader().loadAsync(roomHdrUrl),
    ...[oakDiffUrl, oakNormalUrl, oakRoughUrl].map(url => new THREE.TextureLoader().loadAsync(url)),
  ])
  const envMap = pmrem.fromEquirectangular(roomHdr).texture
  roomHdr.dispose()
  scene.environment = envMap
  scene.environmentRotation = new THREE.Euler(0, 2.1, 0) // 창이 햇빛 방향(왼쪽 앞)에 오도록 돌린다
  scene.environmentIntensity = .55
  const camera = new THREE.PerspectiveCamera(30, 1, .1, 200)
  scene.add(new THREE.HemisphereLight('#ffffff', '#dfe5e1', .35))
  const sun = new THREE.DirectionalLight('#fff1df', 3.4) // 창으로 드는 오후 햇빛
  sun.position.set(-15, 17, 13) // 조금 낮은 해: 종이 모서리·냉장고 그림자가 길게 진다
  sun.castShadow = true
  sun.shadow.mapSize.set(4096, 4096)
  Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 90 })
  sun.shadow.bias = -.0003
  sun.shadow.normalBias = .02
  scene.add(sun)
  const glow = new THREE.PointLight('#bdf2d2', 0, 9, 1.6)
  scene.add(glow)
  const cold = new THREE.PointLight('#e6f2ff', 0, 7, 1.5)   // 냉장고 안쪽 전등
  scene.add(cold)

  // 바닥: 오크 무늬목 책상 상판(스캔 소재). 1단위 ≈ 30cm, 소재 한 장 ≈ 1m라 64단위 판에 14번 반복한다.
  oakDiff.colorSpace = THREE.SRGBColorSpace
  const maxAniso = renderer.capabilities.getMaxAnisotropy()
  for (const map of [oakDiff, oakNormal, oakRough]) {
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    map.repeat.set(14, 14)
    map.anisotropy = maxAniso
  }
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(64, 64), new THREE.MeshPhysicalMaterial({
    map: oakDiff, normalMap: oakNormal, normalScale: new THREE.Vector2(1, 1), roughnessMap: oakRough, roughness: .85,
    clearcoat: .55, clearcoatRoughness: .18, // 상판 바니시
  }))
  // 바니시에 햇빛(직사광)이 한 점으로 하얗게 맺히는 것만 뺀다. 방 조명(HDRI) 반사와 광택은 그대로 둔다.
  ground.material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment
      .replace('clearcoatSpecularDirect += ccIrradiance * BRDF_GGX_Clearcoat', 'clearcoatSpecularDirect += 0.0 * ccIrradiance * BRDF_GGX_Clearcoat'))
  }
  ground.material.customProgramCacheKey = () => 'desk-no-sun-glint'
  ground.rotation.x = -Math.PI / 2
  ground.rotation.z = .12 // 널 방향을 화면에 살짝 비스듬히
  ground.position.set(-4, 0, -4)
  ground.receiveShadow = true
  scene.add(ground)

  const fridgeModel = await new GLTFLoader().loadAsync(fridgeUrl)

  // 냉장고 자리·크기·방향. 문 앞(입구)에서 문서가 쏟아져 나온다.
  const FRIDGE = { x: 6.5, z: -2.5, scale: 1.7, turn: -.35 }
  const front = new THREE.Vector3(Math.sin(FRIDGE.turn), 0, Math.cos(FRIDGE.turn))
  const mouth = new THREE.Vector3(FRIDGE.x, 0, FRIDGE.z).addScaledVector(front, 1.45).setY(2.9)
  const nearFridge = (x, z) => Math.abs(x - FRIDGE.x) < 3.0 && Math.abs(z - FRIDGE.z) < 2.6
  const DOC = 1.9 // 문서 한 장 크기(배)

  // 실사 재질: 유광 흰 도장(클리어코트), 안쪽 무광 + 전등에 밝아지는 면, 유리 선반, 금속 받침, 플라스틱 서류철
  const inside = new THREE.MeshStandardMaterial({ color: '#f1f4f3', roughness: .5, emissive: '#e6f2ff', emissiveIntensity: 0 })
  const led = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#eef6ff', emissiveIntensity: 0 })
  const plastic = c => new THREE.MeshPhysicalMaterial({ color: c, roughness: .42, clearcoat: .35, clearcoatRoughness: .3 })
  // 헤어라인: 한 방향으로 긴 가는 줄을 촘촘히 그어 스테인리스 결을 만든다
  const brush = document.createElement('canvas')
  brush.width = brush.height = 512
  { const g2 = brush.getContext('2d'); g2.fillStyle = '#808080'; g2.fillRect(0, 0, 512, 512); for (let i = 0; i < 2400; i++) { const y = rand() * 512; g2.fillStyle = `rgba(${rand() < .5 ? '255,255,255' : '0,0,0'},${.04 + rand() * .1})`; g2.fillRect(rand() * 512 - 200, y, 120 + rand() * 500, .6 + rand()) } }
  const brushNormal = normalFrom(brush, 512, 1.4)
  brushNormal.repeat.set(3, 3)
  const finish = {
    // 실버 스테인리스 몸통·문: 헤어라인 결(노멀 맵) + 결 방향으로 늘어나는 반사(anisotropy) + 지문 방지 코팅 한 겹
    Body: new THREE.MeshPhysicalMaterial({
      color: '#c8d1d8', metalness: .72, roughness: .36, normalMap: brushNormal, normalScale: new THREE.Vector2(.12, .12),
      anisotropy: .6, anisotropyRotation: Math.PI / 2, clearcoat: .35, clearcoatRoughness: .2,
    }),
    Inside: inside,
    Led: led,
    Shelf: new THREE.MeshPhysicalMaterial({ color: '#f3fbf7', roughness: .04, transmission: 1, thickness: .08, ior: 1.5, metalness: 0 }),
    Steel: new THREE.MeshPhysicalMaterial({ color: '#dfe2e3', metalness: 1, roughness: .18, anisotropy: .5, anisotropyRotation: Math.PI / 2 }), // 손잡이: 몸통보다 매끈한 광택 스테인리스
    Rubber: new THREE.MeshStandardMaterial({ color: '#3a3f3d', roughness: .82 }),
    Grille: new THREE.MeshStandardMaterial({ color: '#2b302e', roughness: .55 }),
    Paper: new THREE.MeshStandardMaterial({ color: '#fbfbf7', roughness: .9 }),
    Green: new THREE.MeshPhysicalMaterial({ color: '#0e7a42', roughness: .28, clearcoat: .8, clearcoatRoughness: .1 }),
    Lime: plastic('#9fd9b1'), Cream: plastic('#eef4ef'), Ink: plastic('#28453b'),
    Logo: new THREE.MeshStandardMaterial({ color: '#d9dddf', metalness: .6, roughness: .62 }), // 문에 붙인 '경영팀을 부탁해' 양각 엠블럼(무광 금속)
  }
  const frosted = new THREE.MeshPhysicalMaterial({ color: '#f2f7f4', roughness: .38, transmission: .7, thickness: .12, ior: 1.45 })
  const fridge = fridgeModel.scene
  fridge.scale.setScalar(FRIDGE.scale)
  fridge.position.set(FRIDGE.x, 0, FRIDGE.z)
  fridge.rotation.y = FRIDGE.turn
  fridge.traverse(o => {
    if (!o.isMesh) return
    o.castShadow = !['Shelf', 'Led'].includes(o.material.name); o.receiveShadow = true
    if (/^Door(Main|Top)Bin\d$/.test(o.name)) o.material = frosted // 문 수납 칸은 반투명 젖빛 플라스틱
    else if (finish[o.material.name]) o.material = finish[o.material.name]
  })
  scene.add(fridge)
  const doorMain = fridge.getObjectByName('DoorMain'), doorTop = fridge.getObjectByName('DoorTop')
  // 줌인 도착점: 아래 문 한가운데 겉면(문이 화면을 꽉 채울 만큼 바짝)
  fridge.updateMatrixWorld(true)
  const doorFace = new THREE.Box3().setFromObject(doorMain || fridge).getCenter(new THREE.Vector3())
  {
    const hits = new THREE.Raycaster(doorFace.clone().addScaledVector(front, 6), front.clone().negate()).intersectObject(doorMain || fridge, true)
    if (hits.length) doorFace.copy(hits[0].point)
  }
  const diveEye = doorFace.clone().addScaledVector(front, .12)
  cold.position.copy(mouth).addScaledVector(front, -1.1).setY(3.4)

  // 문서가 내려앉을 자리: 냉장고 가까이는 촘촘하게, 멀수록 듬성듬성. 몇 군데는 2~3장씩 겹쳐 쌓인다.
  const docs = []
  for (let gx = -16; gx <= 16; gx += 2.1) {
    for (let gz = -14; gz <= 14; gz += 2.1) {
      const x = gx + (rand() - .5) * 1.4, z = gz + (rand() - .5) * 1.4
      if (nearFridge(x, z)) continue
      const radius = Math.hypot(x - FRIDGE.x, z - FRIDGE.z)
      if (rand() > .75 * Math.exp(-radius / 11) + .25) continue
      const pile = rand() > .82 ? 2 + Math.floor(rand() * 2) : 1
      for (let level = 0; level < pile; level++) {
        docs.push({
          x: x + (rand() - .5) * .25, z: z + (rand() - .5) * .25, y: .012 + level * .03,
          yaw: rand() * Math.PI * 2, radius, angle: Math.atan2(z - FRIDGE.z, x - FRIDGE.x),
          turns: 1.1 + rand() * .9, rise: 2.4 + rand() * 2.6, flutter: rand() * Math.PI * 2,
          spin: [(rand() - .5) * 16, (rand() - .5) * 10, (rand() - .5) * 16], jitter: rand() + level * .25,
          page: Math.floor(rand() * 4), curl: .09 + rand() * .22, shade: rand(),
          lift: [(rand() - .5) * .09, (rand() - .5) * .09], // 바닥에 놓인 종이도 한쪽 모서리가 살짝 들린다
        })
      }
    }
  }
  const farthest = Math.max(...docs.map(d => d.radius))
  for (const d of docs) d.delay = T.pourStart + (d.radius / farthest) * T.pourSpread + d.jitter * .35

  // 인쇄된 시트 텍스처
  const atlas = document.createElement('canvas')
  atlas.width = PAGE.w * 2; atlas.height = PAGE.h * 2
  const ag = atlas.getContext('2d')
  SHEETS.forEach((s, i) => drawSheet(ag, (i % 2) * PAGE.w, Math.floor(i / 2) * PAGE.h, s))
  // 인쇄 종이 결: 아주 옅은 얼룩과 토너 번짐을 덮는다
  const speck = document.createElement('canvas')
  speck.width = speck.height = 256
  { const g2 = speck.getContext('2d'); for (let i = 0; i < 9000; i++) { g2.fillStyle = `rgba(${rand() < .5 ? '120,110,95' : '255,255,250'},${rand() * .5})`; g2.fillRect(rand() * 256, rand() * 256, 1, 1) } }
  ag.save(); ag.globalAlpha = .18; ag.fillStyle = ag.createPattern(speck, 'repeat'); ag.fillRect(0, 0, atlas.width, atlas.height); ag.restore()
  const paperTexture = new THREE.CanvasTexture(atlas)
  paperTexture.colorSpace = THREE.SRGBColorSpace
  paperTexture.anisotropy = renderer.capabilities.getMaxAnisotropy()

  // A4 종이 한 장(잘게 나눠 휘게 한다). 앞면엔 시트, 뒷면은 빈 종이.
  const paperGeometry = new THREE.PlaneGeometry(.8, .8 * Math.SQRT2, 12, 16)
  paperGeometry.rotateX(-Math.PI / 2)
  const cell = new Float32Array(docs.length * 2), curl = new Float32Array(docs.length)
  docs.forEach((d, i) => { cell[i * 2] = d.page % 2; cell[i * 2 + 1] = 1 - Math.floor(d.page / 2) })
  paperGeometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 2))
  const curlAttr = new THREE.InstancedBufferAttribute(curl, 1).setUsage(THREE.DynamicDrawUsage)
  paperGeometry.setAttribute('aCurl', curlAttr)
  // 종이: 섬유 굴곡(노멀 맵) + 결이 고운 천처럼 빛을 머금는 광택(sheen)
  const fiberNormal = normalFrom(paperFibers(512), 512, 1.6)
  fiberNormal.repeat.set(2, 2)
  const paperMaterial = new THREE.MeshPhysicalMaterial({
    map: paperTexture, roughness: .86, side: THREE.DoubleSide,
    normalMap: fiberNormal, normalScale: new THREE.Vector2(.35, .35), sheen: .35, sheenRoughness: .85, sheenColor: new THREE.Color('#ffffff'),
  })
  paperMaterial.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aCell;\nattribute float aCurl;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = (vMapUv + aCell) * .5;')
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(vec3(-2.0 * aCurl * position.x, 1.0, -.6 * aCurl * position.z));')
      .replace('#include <begin_vertex>', 'vec3 transformed = vec3(position);\ntransformed.y += aCurl * (position.x * position.x + .3 * position.z * position.z);')
    s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>',
      'vec4 sampledDiffuseColor = gl_FrontFacing ? texture2D(map, vMapUv) : vec4(.93, .93, .92, 1.);\ndiffuseColor *= sampledDiffuseColor;')
  }
  const papers = new THREE.InstancedMesh(paperGeometry, paperMaterial, docs.length)
  papers.castShadow = papers.receiveShadow = true
  papers.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  papers.frustumCulled = false
  scene.add(papers)
  const tones = ['#ffffff', '#fcfbf7', '#f7f8f5'].map(c => new THREE.Color(c))
  docs.forEach((d, i) => papers.setColorAt(i, tones[Math.floor(d.shade * tones.length)]))

  // 마우스 위치를 시트 바닥에 비춘다(문서가 다 내려앉은 뒤에만)
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
  const hit = new THREE.Vector3(999, 0, 999), aim = new THREE.Vector3(999, 0, 999)
  let pull = 0, pullTarget = 0
  hero.addEventListener('pointermove', e => {
    if (clock < END) return
    const r = holder.getBoundingClientRect()
    ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    ray.setFromCamera(ndc, camera)
    if (ray.ray.intersectPlane(floor, aim)) pullTarget = 1
    if (still) draw(0)
  })
  hero.addEventListener('pointerleave', () => { pullTarget = 0; if (still) draw(0) })

  // 후처리: 접촉 그늘(GTAO) → 톤 매핑. 멀티샘플 렌더 타깃으로 계단 현상을 없앤다.
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }))
  composer.addPass(new RenderPass(scene, camera))
  const ao = new GTAOPass(scene, camera, 1, 1)
  ao.updateGtaoMaterial({ radius: .7, distanceExponent: 1.5, thickness: 1, scale: 1.1, samples: 12 })
  ao.blendIntensity = .85
  composer.addPass(ao)
  // 얕은 초점: 냉장고(줌인 땐 문)에 초점을 맞추고 앞뒤 종이는 살짝 흐리게
  const bokeh = new BokehPass(scene, camera, { focus: 30, aperture: .0005, maxblur: .005 })
  composer.addPass(bokeh)
  composer.addPass(new OutputPass())
  const film = new ShaderPass(FilmShader)
  composer.addPass(film)
  const focusAt = new THREE.Vector3()

  // 카메라: 처음엔 냉장고 문 정면에 바짝, 문서가 쏟아지는 동안 뒤로 빠져 히어로 구도로 간다. 다 내려앉으면 손에 든 듯 아주 조금 흔들린다.
  const wideTarget = new THREE.Vector3(), wideEye = new THREE.Vector3(), closeTarget = new THREE.Vector3(), closeEye = new THREE.Vector3(), look = new THREE.Vector3()
  function frame(scroll, reveal) {
    const aspect = camera.aspect, narrow = holder.clientWidth < 900
    const dist = (aspect < 1 ? 30 + (1 - aspect) * 8 : 44 / Math.min(1.25, aspect * .72)) + scroll * 10
    wideTarget.set(narrow ? FRIDGE.x - 1 : 3.5, 0, narrow ? FRIDGE.z + 1 : .5)
    const elev = THREE.MathUtils.degToRad(33 + scroll * 16), azim = THREE.MathUtils.degToRad(38)
    wideEye.set(wideTarget.x + dist * Math.cos(elev) * Math.sin(azim), dist * Math.sin(elev), wideTarget.z + dist * Math.cos(elev) * Math.cos(azim))
    closeTarget.set(FRIDGE.x, 3.1, FRIDGE.z)
    closeEye.copy(closeTarget).addScaledVector(front, aspect < 1 ? 15 / aspect : 14).setY(3.6)
    const k = smooth(reveal)
    camera.position.lerpVectors(closeEye, wideEye, k)
    if (!still) camera.position.add(look.set(Math.sin(t * .31) * .25, Math.sin(t * .23) * .15, Math.cos(t * .27) * .2).multiplyScalar(k))
    look.lerpVectors(closeTarget, wideTarget, k)
    if (dive) { camera.position.lerp(diveEye, dive); look.lerp(doorFace, Math.min(1, dive * 1.6)) } // 문 닫힌 뒤 문 겉면까지 빨려 들어간다
    camera.lookAt(look)
    scene.fog.near = THREE.MathUtils.lerp(20, dist * .95, k)
    scene.fog.far = THREE.MathUtils.lerp(40, dist * 2.1, k)
  }

  function resize() {
    const w = Math.max(1, holder.clientWidth), h = Math.max(1, holder.clientHeight)
    renderer.setSize(w, h, false)
    composer.setPixelRatio(renderer.getPixelRatio())
    composer.setSize(w, h)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    draw(0)
  }

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), p = new THREE.Vector3(), sv = new THREE.Vector3(), one = new THREE.Vector3(DOC, DOC, DOC)
  const liftNow = new Float32Array(docs.length)
  let clock = still ? END : 0, t = 0, last = 0, running = false, disposed = false, landed = false, packing = false, packedAt = 0, dive = 0, shown = false
  const PACK_SPEED = 1.9 // 정리(역재생)는 쏟아질 때보다 빠르게
  function draw(dt) {
    if (packing) {
      // 되감기: 먼 문서부터 떠올라 회오리를 거꾸로 타고 냉장고로 빨려 들어가고, 문이 닫힌 뒤 로그인으로 넘어간다
      clock = Math.max(0, clock - dt * PACK_SPEED)
      if (clock === 0) {
        // 문이 닫히면 카메라가 점점 빨라지며 문 쪽으로 줌인하고, 그 사이 로그인 화면이 서서히 덮는다
        packedAt += dt
        const z = Math.min(1, Math.max(0, (packedAt - .1) / 1.5))
        dive = z * z * (1.6 - .6 * z) // 천천히 출발해 끝에서 확 빨려 든다
        onDive(z) // 빨려 드는 만큼 문 색이 로그인 바탕색으로 바뀐다(끊기지 않게 같은 진행도로)
        if (!shown && z >= 1) { shown = true; packing = false; setRunning(false); onPacked() }
      }
    } else clock = still ? END : clock + dt
    t += dt
    const k = still || !dt ? 1 : 1 - Math.exp(-dt * 7)
    pull += (pullTarget - pull) * (still ? 1 : 1 - Math.exp(-dt * 4))
    hit.lerp(aim, still ? 1 : 1 - Math.exp(-dt * 10))
    const scroll = Math.min(1, Math.max(0, scrollY / innerHeight))
    frame(scroll, (clock - T.cameraStart) / (T.cameraEnd - T.cameraStart))

    // 문: 살짝 덜컹 → 활짝. 문이 벌어지면 안쪽 전등이 깜빡이며 켜진다.
    const opening = smooth((clock - T.doorStart) / (T.doorEnd - T.doorStart))
    const knock = clock < T.doorStart && clock > T.doorStart - .3 ? Math.sin((clock - T.doorStart + .3) * 40) * .015 : 0
    if (doorMain) doorMain.rotation.y = -(opening * (1.35 + scroll * .4) + knock)
    if (doorTop) doorTop.rotation.y = -smooth((clock - T.doorStart - .15) / (T.doorEnd - T.doorStart)) * 1.2
    const on = smooth((clock - T.doorStart - .12) / .2) * (clock > T.doorStart + .12 && clock < T.doorStart + .42 && Math.sin(clock * 95) < -.2 ? .25 : 1)
    renderer.toneMappingExposure = .86 + 1.1 * smooth(dive) // 문에 다가갈수록 조금씩 밝아져 로그인 바탕색에 가까워진다
    cold.intensity = 22 * on
    inside.emissiveIntensity = .5 * on
    led.emissiveIntensity = 2.4 * on

    const idle = clock >= END
    docs.forEach((d, i) => {
      const u = (clock - d.delay) / T.fly
      if (u <= 0) { papers.setMatrixAt(i, m.makeScale(0, 0, 0)); return } // 아직 냉장고 안
      if (u < 1) {
        // 회오리: 각도를 되감으며 반지름을 넓히고, 포물선으로 떠올랐다가 종이처럼 펄럭이며 내려앉는다
        const v = easeOut(u), rest = 1 - v
        const ang = d.angle - rest * d.turns * Math.PI * 2
        const r = THREE.MathUtils.lerp(.3, d.radius, Math.pow(v, .85))
        const sway = Math.sin(u * Math.PI * 5 + d.flutter) * .35 * rest
        p.set(FRIDGE.x + Math.cos(ang) * r + sway, THREE.MathUtils.lerp(mouth.y, d.y + .035, v) + Math.sin(Math.PI * v) * d.rise, FRIDGE.z + Math.sin(ang) * r - sway * .6)
        p.addScaledVector(front, (1 - smooth(u / .25)) * 1.2)
        e.set(d.spin[0] * rest + Math.sin(u * 9 + d.flutter) * .5 * rest, d.yaw + d.spin[1] * rest, d.spin[2] * rest)
        curl[i] = d.curl + rest * .9 * Math.sin(u * 22 + d.flutter)
        const size = DOC * (.4 + .6 * smooth(u / .35))
        papers.setMatrixAt(i, m.compose(p, q.setFromEuler(e), sv.set(size, size, size)))
        return
      }
      // 내려앉은 뒤: 마우스 근처 문서는 바람에 날리듯 들썩인다
      const near = idle ? pull * Math.exp(-((d.x - hit.x) ** 2 + (d.z - hit.z) ** 2) / 9) : 0
      liftNow[i] += (near - liftNow[i]) * k
      const l = liftNow[i]
      p.set(d.x, d.y + .035 + l * (.9 + .25 * Math.sin(t * 3 + d.flutter)), d.z)
      e.set(d.lift[0] + l * .55 * Math.sin(t * 4 + d.flutter), d.yaw + l * .4, d.lift[1] + l * .45 * Math.cos(t * 3.4 + d.flutter))
      curl[i] = d.curl + l * .5 * Math.sin(t * 6 + d.flutter)
      papers.setMatrixAt(i, m.compose(p, q.setFromEuler(e), one))
    })
    papers.instanceMatrix.needsUpdate = true
    curlAttr.needsUpdate = true
    glow.position.set(hit.x, 2.2, hit.z)
    glow.intensity = pull * 10
    if (!landed && clock >= T.copy) { landed = true; hero.classList.add('landed') }
    focusAt.copy(dive ? doorFace : mouth)
    bokeh.uniforms.focus.value = camera.position.distanceTo(focusAt)
    film.uniforms.time.value = t
    composer.render()
  }
  function loop(time) {
    if (!running || disposed) return
    const dt = last ? Math.min((time - last) / 1000, .05) : 0
    last = time
    draw(dt)
    requestAnimationFrame(loop)
  }
  function setRunning(on) {
    if (still || on === running) return
    running = on; last = 0
    if (on) requestAnimationFrame(loop)
  }
  // 다시 보기: 맨 위로 올라가 냉장고 문을 닫고 처음부터
  hero.querySelector('.replay')?.addEventListener('click', () => {
    scrollTo({ top: 0, behavior: 'instant' })
    clock = 0; pull = pullTarget = 0
    hero.classList.remove('landed'); landed = false
    if (still) draw(0)
  })

  // 시작하기: 맨 위로 올린 뒤 내려앉은 문서를 냉장고에 다시 넣고 문을 닫는다
  function packUp() {
    scrollTo({ top: 0, behavior: 'instant' })
    pull = pullTarget = 0
    hero.classList.remove('landed'); landed = true // 정리 중엔 문구를 다시 띄우지 않는다
    clock = Math.min(clock, END); packing = true; packedAt = 0; dive = 0; shown = false
    setRunning(true)
  }

  // 정리: 라우트를 떠나면 그리기·관찰·GPU 자원을 모두 놓는다
  const watchers = []
  function dispose() {
    disposed = true; running = false
    watchers.forEach(off => off())
    composer.dispose?.(); renderer.dispose(); pmrem.dispose()
    paperTexture.dispose(); oakDiff.dispose(); oakNormal.dispose(); oakRough.dispose(); envMap.dispose()
    renderer.domElement.remove()
  }

  holder.appendChild(renderer.domElement)
  holder.classList.add('ready')
  const sizer = new ResizeObserver(resize)
  sizer.observe(holder)
  watchers.push(() => sizer.disconnect())
  resize()
  onReady()
  gate.then(() => {
    if (disposed) return
    const seen = new IntersectionObserver(entries => setRunning(entries[0].isIntersecting))
    seen.observe(hero)
    watchers.push(() => seen.disconnect())
    const redraw = () => draw(0)
    if (still) { addEventListener('scroll', redraw, { passive: true }); watchers.push(() => removeEventListener('scroll', redraw)) }
    const visible = () => setRunning(!document.hidden && hero.getBoundingClientRect().bottom > 0)
    document.addEventListener('visibilitychange', visible)
    watchers.push(() => document.removeEventListener('visibilitychange', visible))
  })
  return { packUp, dispose }
}
