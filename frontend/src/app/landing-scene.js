import {
  ACESFilmicToneMapping, AmbientLight, CanvasTexture, Color,
  DirectionalLight, Group, Mesh, MeshBasicMaterial, MeshPhysicalMaterial,
  MeshStandardMaterial, OrthographicCamera, PCFSoftShadowMap, PlaneGeometry,
  PMREMGenerator, Raycaster, Scene, SRGBColorSpace, TubeGeometry,
  CatmullRomCurve3, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'

const palette = { ink: '#28453b', green: '#0e8448', lime: '#91dfa6', cream: '#edf7ef', line: '#cee5d5', white: '#ffffff' }

/**
 * 소개 화면 전용 3D 일러스트. 업무 데이터/API와 연결하지 않는 화면 예시다.
 * DOM을 벗어나면 렌더링을 멈추고, 로그인 이동 시 GPU 리소스와 이벤트를 해제한다.
 */
export function createLandingScene(host, { reducedMotion = false, onContextLost = () => {} } = {}) {
  const scene = new Scene()
  const geometries = new Set(), materials = new Set(), textures = new Set()
  const floaters = [], cells = [], shadows = []
  let renderer, environmentTarget, frame = 0, disposed = false, visible = true
  let enabled = !reducedMotion, lastTime = 0, elapsed = 0
  let scrollPosition = 0, scrollTarget = 0
  const pointer = new Vector2(), target = new Vector2()
  let hovered = -1
  const camera = new OrthographicCamera(-4, 4, 4, -4, .1, 60)
  camera.position.set(4.8, 3.6, 12)
  camera.lookAt(0, -.15, 0)
  const assembly = new Group()
  assembly.rotation.set(.02, -.16, -.07)
  scene.add(assembly)
  const raycaster = new Raycaster()

  const keepGeometry = geometry => { geometries.add(geometry); return geometry }
  const keepMaterial = material => { materials.add(material); return material }
  const surface = (color, extra = {}) => keepMaterial(new MeshStandardMaterial({ color, roughness: .42, metalness: .02, ...extra }))
  const ceramic = keepMaterial(new MeshPhysicalMaterial({ color: '#fcfdf8', roughness: .28, metalness: .03, clearcoat: .55, clearcoatRoughness: .3 }))
  const moss = surface(palette.green, { roughness: .34 })
  const lime = surface(palette.lime, { roughness: .31 })
  const paper = surface(palette.cream)
  const white = surface(palette.white)
  const dark = surface(palette.ink)

  function box(parent, width, height, depth, material, x = 0, y = 0, z = 0, radius = .1) {
    const geometry = keepGeometry(new RoundedBoxGeometry(width, height, depth, 3, Math.min(radius, depth / 2)))
    const mesh = new Mesh(geometry, material)
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }

  /** 로컬 폰트로 고정된 디자인 예시를 그린다. 업무 숫자를 계산하거나 파싱하지 않는다. */
  function label(parent, text, x, y, z, width, height, { color = palette.ink, weight = 500, align = 'center' } = {}) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(128, Math.round(width * 240))
    canvas.height = Math.max(64, Math.round(height * 240))
    const context = canvas.getContext('2d')
    if (!context) return
    context.font = `${weight} ${Math.round(canvas.height * .58)}px 'Spoqa Han Sans Neo', 'Noto Sans KR', sans-serif`
    context.fillStyle = color
    context.textBaseline = 'middle'
    context.textAlign = align
    context.fillText(text, align === 'left' ? 4 : canvas.width / 2, canvas.height / 2, canvas.width - 8)
    const texture = new CanvasTexture(canvas)
    texture.colorSpace = SRGBColorSpace
    texture.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 4)
    textures.add(texture)
    const material = keepMaterial(new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false }))
    const mesh = new Mesh(keepGeometry(new PlaneGeometry(width, height)), material)
    mesh.position.set(x, y, z)
    parent.add(mesh)
    return mesh
  }

  function check(parent, x, y, z, size, material) {
    const points = [new Vector3(-.34 * size, 0, 0), new Vector3(-.08 * size, -.24 * size, 0), new Vector3(.38 * size, .3 * size, 0)]
    const geometry = keepGeometry(new TubeGeometry(new CatmullRomCurve3(points, false, 'catmullrom', .1), 20, .052 * size, 8, false))
    const mesh = new Mesh(geometry, material)
    mesh.position.set(x, y, z)
    parent.add(mesh)
  }

  function float(group, x, y, z, phase, amplitude = .06) {
    group.position.set(x, y, z)
    assembly.add(group)
    floaters.push({ group, x, y, z, phase, amplitude, rotation: group.rotation.z })
  }

  function makeWorkbook() {
    const board = new Group()
    board.rotation.z = .015
    assembly.add(board)
    box(board, 5.25, 3.55, .35, ceramic, 0, 0, 0, .18)
    box(board, 5.12, 3.45, .13, paper, 0, -.035, -.22, .06)
    box(board, 5.0, 3.35, .1, moss, 0, -.08, -.33, .05)
    label(board, '전사 손익', -1.22, 1.3, .2, 1.65, .35, { weight: 600, align: 'left' })
    label(board, '11월', 2.0, 1.3, .2, .55, .28, { color: '#7d9b89' })
    const xs = [-1.8, -.6, .6, 1.8]
    for (const [index, text] of ['항목', '계획', '실적', '차액'].entries()) {
      label(board, text, xs[index], .79, .2, 1.0, .23, { color: '#73917f' })
    }
    const rows = [
      ['매출', '220.0', '240.0', '+20.0'],
      ['영업비용', '180.0', '184.0', '+4.0'],
      ['영업이익', '40.0', '56.0', '+16.0'],
    ]
    rows.forEach((row, rowIndex) => row.forEach((text, columnIndex) => {
      const tile = new Group()
      const selected = columnIndex === 2
      const baseZ = selected ? .35 : .22
      tile.position.set(xs[columnIndex], .29 - rowIndex * .61, baseZ)
      const mesh = box(tile, 1.1, .52, selected ? .22 : .065, selected ? (rowIndex === 2 ? moss : lime) : paper, 0, 0, 0, .07)
      const color = selected && rowIndex === 2 ? '#ffffff' : columnIndex === 0 ? '#6c8c79' : palette.ink
      label(tile, text, 0, 0, (selected ? .11 : .0325) + .009, 1.0, columnIndex === 0 ? .23 : .31, { color, weight: columnIndex === 0 ? 400 : 600 })
      mesh.userData.cellIndex = cells.length
      cells.push({ group: tile, mesh, baseZ, selected })
      board.add(tile)
    }))
    label(board, '단위 억원 · 화면 예시', -1.08, -1.4, .2, 2, .2, { align: 'left', color: '#91af9c' })
  }

  function makeFiles() {
    const files = new Group()
    files.rotation.set(.06, -.16, -.2)
    box(files, 1.32, 1.65, .16, paper, .09, -.04, -.18, .08)
    box(files, 1.32, 1.65, .13, white, .04, -.02, -.06, .06)
    box(files, 1.32, 1.65, .17, moss, 0, 0, .07, .08)
    box(files, .1, 1.46, .04, lime, -.51, 0, .18, .02)
    label(files, 'X', .08, .1, .17, .73, .82, { color: '#edf8f0', weight: 600 })
    label(files, 'XLSX', .08, -.54, .17, .67, .2, { color: '#b4e4c4' })
    float(files, -2.65, 1.6, -.15, 1.1, .09)
  }

  function makeApproval() {
    const approval = new Group()
    approval.rotation.set(-.1, .14, .16)
    box(approval, 1.12, 1.12, .4, lime, 0, 0, 0, .16)
    check(approval, 0, -.02, .24, .83, dark)
    float(approval, 2.45, 1.77, .85, 3.0, .1)
  }

  function makeReply() {
    const reply = new Group()
    reply.rotation.set(.06, -.06, -.06)
    box(reply, 3.65, .93, .16, ceramic, 0, 0, 0, .08)
    box(reply, .49, .49, .085, lime, -1.34, 0, .11, .04)
    label(reply, '조', -1.34, 0, .165, .3, .29, { weight: 600 })
    label(reply, '소명 회신', -.05, .19, .091, 1.84, .19, { color: '#6b977b', align: 'left' })
    label(reply, '신규 제휴 계약 매출을 반영했습니다.', .25, -.1, .091, 2.46, .22, { color: '#3a594c', align: 'left' })
    float(reply, .66, -1.97, 1.25, 4.2, .075)
  }

  function resize() {
    if (disposed) return
    const width = Math.max(1, host.clientWidth), height = Math.max(1, host.clientHeight)
    const aspect = width / height
    const halfHeight = Math.max(3.3, 3.8 / aspect)
    camera.left = -halfHeight * aspect
    camera.right = halfHeight * aspect
    camera.top = halfHeight
    camera.bottom = -halfHeight
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, width < 500 ? 1.5 : 2))
    renderer.setSize(width, height)
    draw(0)
  }

  function draw(delta) {
    elapsed += delta
    const ease = delta ? 1 - Math.exp(-delta * 5) : 1
    pointer.lerp(target, ease)
    scrollPosition += (scrollTarget - scrollPosition) * ease
    assembly.rotation.y = -.16 + pointer.x * .13 - scrollPosition * .18
    assembly.rotation.x = .02 - pointer.y * .07 + scrollPosition * .09
    assembly.rotation.z = -.07 - scrollPosition * .035
    assembly.scale.setScalar(1 - scrollPosition * .035)
    for (const item of floaters) {
      item.group.position.x = item.x + Math.sign(item.x) * scrollPosition * .18
      item.group.position.y = item.y + (enabled ? Math.sin(elapsed * .85 + item.phase) * item.amplitude : 0) + Math.sign(item.y) * scrollPosition * .15
      item.group.position.z = item.z + scrollPosition * .12
      item.group.rotation.z = item.rotation + (enabled ? Math.sin(elapsed * .6 + item.phase) * .014 : 0)
    }
    cells.forEach((cell, index) => {
      const z = cell.baseZ + (index === hovered ? .16 : 0) + (cell.selected ? scrollPosition * .12 : 0)
      cell.group.position.z += (z - cell.group.position.z) * ease
    })
    renderer.render(scene, camera)
  }

  function tick(time) {
    if (disposed) return
    const delta = lastTime ? Math.min((time - lastTime) / 1000, .05) : 0
    lastTime = time
    draw(delta)
    frame = requestAnimationFrame(tick)
  }
  function syncLoop() {
    cancelAnimationFrame(frame)
    frame = 0
    lastTime = 0
    if (disposed) return
    if (enabled && visible && !document.hidden) frame = requestAnimationFrame(tick)
    else draw(0)
  }
  function onVisibility() { syncLoop() }
  function onLost(event) {
    event.preventDefault()
    dispose()
    onContextLost()
  }
  function setPointer(x = 0, y = 0) {
    if (disposed || !enabled) return
    target.set(Math.max(-1, Math.min(1, x)), Math.max(-1, Math.min(1, y)))
    raycaster.setFromCamera(target, camera)
    hovered = raycaster.intersectObjects(cells.map(cell => cell.mesh), false)[0]?.object.userData.cellIndex ?? -1
  }
  function resetPointer() { target.set(0, 0); hovered = -1 }
  function setScroll(value = 0) {
    if (disposed || !enabled) return
    scrollTarget = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
  }
  function setEnabled(value) {
    enabled = value
    if (!enabled) { resetPointer(); scrollTarget = 0 }
    syncLoop()
  }
  let observer, sizeObserver
  function dispose() {
    if (disposed) return
    disposed = true
    cancelAnimationFrame(frame)
    observer?.disconnect()
    sizeObserver?.disconnect()
    document.removeEventListener('visibilitychange', onVisibility)
    renderer?.domElement.removeEventListener('webglcontextlost', onLost)
    for (const geometry of geometries) geometry.dispose()
    for (const material of materials) material.dispose()
    for (const texture of textures) texture.dispose()
    for (const shadow of shadows) shadow.dispose()
    environmentTarget?.dispose()
    renderer?.dispose()
    renderer?.forceContextLoss()
    renderer?.domElement.remove()
  }

  try {
    renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
    renderer.setClearColor(new Color('#e9f4ec'), 0)
    renderer.outputColorSpace = SRGBColorSpace
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.16
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFSoftShadowMap
    renderer.domElement.setAttribute('aria-hidden', 'true')
    renderer.domElement.addEventListener('webglcontextlost', onLost)
    host.appendChild(renderer.domElement)

    const environment = new RoomEnvironment()
    const pmrem = new PMREMGenerator(renderer)
    environmentTarget = pmrem.fromScene(environment, .04)
    scene.environment = environmentTarget.texture
    scene.environmentIntensity = .55
    environment.dispose()
    pmrem.dispose()

    scene.add(new AmbientLight('#ffffff', 1.8))
    const key = new DirectionalLight('#fffbed', 3.4)
    key.position.set(-3, 7, 8)
    key.castShadow = true
    shadows.push(key.shadow)
    key.shadow.mapSize.set(1024, 1024)
    Object.assign(key.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: .5, far: 30 })
    key.shadow.normalBias = .035
    key.shadow.bias = -.0002
    key.shadow.radius = 4
    scene.add(key)
    const fill = new DirectionalLight('#cbead7', 1.2)
    fill.position.set(6, 2, -4)
    scene.add(fill)
    // 부드러운 접지 그림자만 남겨 캔버스 끝에 날카로운 투사 그림자가 잘리지 않게 한다.
    const shadowCanvas = document.createElement('canvas')
    shadowCanvas.width = 256
    shadowCanvas.height = 256
    const shadowContext = shadowCanvas.getContext('2d')
    if (shadowContext) {
      shadowContext.filter = 'blur(24px)'
      shadowContext.fillStyle = 'rgba(50, 74, 33, .14)'
      shadowContext.beginPath()
      shadowContext.ellipse(128, 128, 68, 39, 0, 0, Math.PI * 2)
      shadowContext.fill()
    }
    const shadowTexture = new CanvasTexture(shadowCanvas)
    textures.add(shadowTexture)
    const floor = new Mesh(keepGeometry(new PlaneGeometry(7, 5)), keepMaterial(new MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false, toneMapped: false })))
    floor.rotation.x = -Math.PI / 2
    floor.position.set(.1, -2.75, .15)
    scene.add(floor)

    makeWorkbook()
    makeFiles()
    makeApproval()
    makeReply()
    sizeObserver = new ResizeObserver(resize)
    sizeObserver.observe(host)
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(entries => { visible = entries[0]?.isIntersecting ?? false; syncLoop() }, { rootMargin: '80px' })
      observer.observe(host)
    }
    document.addEventListener('visibilitychange', onVisibility)
    resize()
    syncLoop()
  } catch (error) {
    dispose()
    throw error
  }
  return { setPointer, resetPointer, setScroll, setEnabled, dispose }
}
