"""냉장고 랜딩(FridgeLanding) 히어로의 실사형 냉장고.

실행: blender -b --factory-startup -P frontend/scripts/blender/build_fridge_landing.py -- <출력.glb>
기본 출력: frontend/src/assets/models/fridge-landing.glb

실제 가전처럼 보이도록: 작은 반경의 둥근 모서리, 문 뒤 고무 패킹, 스테인리스 막대 손잡이,
문 안쪽 수납 칸, 아래 통풍 그릴, 투명 야채 칸, 유리 선반 앞 테두리, 천장 LED 띠를 넣는다.
칸 안은 셀장고 콘셉트대로 라벨 붙은 서류철로 채운다.

fridge-landing-scene.js가 기대하는 이름
- 오브젝트 DoorMain, DoorTop: 원점이 왼쪽 경첩. three.js Y축으로 돌려 문을 연다.
- 재질 Body, Inside, Shelf, Steel, Green, Lime, Cream, Ink, Rubber, Grille, Led, Paper, Logo
"""
import math
import os
import sys

import bpy

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
here = os.path.dirname(os.path.abspath(__file__))
out = argv[0] if argv else os.path.join(here, '..', '..', 'src', 'assets', 'models', 'fridge-landing.glb')
font_path = os.path.join(here, '..', '..', 'public', 'assets', 'noto-sans-kr-variable.ttf')

bpy.ops.wm.read_factory_settings(use_empty=True)


def srgb(hex_):
    c = [int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c) + (1,)


def material(name, color, roughness=.4, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = srgb(color)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    return mat


M = {n: material(n, *a) for n, a in {
    'Body': ('#f3f4f1', .2), 'Inside': ('#f4f6f5', .45), 'Shelf': ('#ffffff', .05),
    'Steel': ('#cfd3d1', .3, 1.0), 'Green': ('#0e7a42', .3), 'Lime': ('#9fd9b1', .4),
    'Cream': ('#eef2ee', .5), 'Ink': ('#28453b', .45), 'Rubber': ('#3a3f3d', .75),
    'Grille': ('#2d3230', .6), 'Led': ('#ffffff', .3), 'Paper': ('#fbfbf7', .85),
    'Logo': ('#d9dddf', .62, .6), 'Cap': ('#e9ecea', .35),
}.items()}


def smooth(obj, angle=35):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    if hasattr(bpy.ops.object, 'shade_smooth_by_angle'):
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle))
    else:
        bpy.ops.object.shade_smooth()


def apply_all(obj):
    bpy.context.view_layer.objects.active = obj
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)


def box(name, size, loc, mat, round_=0.0, segments=4):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(M[mat])
    if round_:
        mod = obj.modifiers.new('Bevel', 'BEVEL')
        mod.width = round_
        mod.segments = segments
        mod.limit_method = 'ANGLE'
        apply_all(obj)
        smooth(obj)
    return obj


def cylinder(name, radius, depth, loc, mat, rot=(0, 0, 0), verts=32):
    bpy.ops.mesh.primitive_cylinder_add(radius=radius, depth=depth, location=loc, rotation=rot, vertices=verts)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(M[mat])
    smooth(obj, 50)
    return obj


def set_origin(obj, point):
    bpy.context.scene.cursor.location = point
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
    bpy.context.scene.cursor.location = (0, 0, 0)


def parent(child, owner):
    child.parent = owner
    child.matrix_parent_inverse = owner.matrix_world.inverted()


def label(name, text, loc, size, mat, owner=None, extrude=.004, bevel=0, thin=0):
    """앞(-Y)을 보는 얇은 글자. 한글 글꼴을 못 읽으면 건너뛴다."""
    try:
        font = bpy.data.fonts.load(os.path.abspath(font_path))
    except Exception as error:  # noqa: BLE001 - 글자는 장식이라 없어도 된다
        print('글꼴을 읽지 못해 글자를 뺍니다:', error)
        return None
    curve = bpy.data.curves.new(name, 'FONT')
    curve.body = text
    curve.font = font
    curve.size = size
    curve.extrude = extrude
    curve.bevel_depth = bevel  # 양각 글자: 모서리를 둥글려 빛이 맺히게 한다
    curve.bevel_resolution = 3
    curve.offset = -thin  # 획을 안쪽으로 깎아 글씨를 가늘게
    curve.align_x = 'CENTER'
    curve.align_y = 'CENTER'
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = (math.pi / 2, 0, 0)
    obj.data.materials.append(M[mat])
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target='MESH')
    if owner:
        parent(obj, owner)
    return obj


# Blender: Z 위, -Y 앞. glTF로 내보내면 three.js에서 Y 위, +Z 앞.
W, D, H, KICK = 2.0, 1.6, 3.7, .16
FRONT = -D / 2
WALL = .09
SPLIT = 2.62  # 냉동/냉장 칸 나눔 높이

# 몸통: 바깥 상자에서 앞이 뚫린 안쪽을 빼고, 모서리는 작은 반경으로 둥글린다(실제 가전처럼 각이 살아 있게).
body = box('Body', (W, D, H - KICK), (0, 0, KICK + (H - KICK) / 2), 'Body')
cavity = box('Cavity', (W - WALL * 2, D, H - KICK - WALL * 2), (0, -WALL, KICK + (H - KICK) / 2), 'Inside')
cut = body.modifiers.new('Hollow', 'BOOLEAN')
cut.operation = 'DIFFERENCE'
cut.object = cavity
apply_all(body)
bpy.data.objects.remove(cavity, do_unlink=True)
bev = body.modifiers.new('Bevel', 'BEVEL')
bev.width, bev.segments, bev.limit_method = .045, 5, 'ANGLE'
apply_all(body)
smooth(body)

# 안쪽: 흰 플라스틱 내벽(앞 모서리를 살짝 둥글린 판), 냉동/냉장 칸막이, 천장 LED 띠
inner_w, inner_d = W - WALL * 2, D - WALL - .02
box('Liner', (inner_w - .01, .02, H - KICK - WALL * 2 - .01), (0, D / 2 - WALL - .01, KICK + (H - KICK) / 2), 'Inside')
box('Divider', (inner_w, inner_d - .05, .09), (0, .03, SPLIT), 'Inside', .025)
box('DividerTrim', (inner_w, .02, .09), (0, FRONT + .1, SPLIT), 'Steel', .008)
box('LedMain', (inner_w * .7, .12, .015), (0, -.1, SPLIT - .055), 'Led', .005)
box('LedTop', (inner_w * .6, .12, .015), (0, -.1, H - WALL - .01), 'Led', .005)

# 유리 선반 + 앞 테두리(회색 플라스틱 띠)
for i, z in enumerate((1.06, 1.82)):
    box(f'Shelf{i}', (inner_w - .04, inner_d - .3, .025), (0, .12, z), 'Shelf', .006)
    box(f'ShelfTrim{i}', (inner_w - .04, .035, .06), (0, .12 - (inner_d - .3) / 2, z), 'Steel', .01)
box('ShelfTop', (inner_w - .04, inner_d - .3, .025), (0, .12, 3.18), 'Shelf', .006)

# 아래 투명 야채 칸 두 개(손잡이 홈이 있는 앞판)
for i, x in enumerate((-.42, .42)):
    dw = inner_w / 2 - .05
    box(f'Crisper{i}', (dw, inner_d - .35, .5), (x, .1, KICK + WALL + .27), 'Shelf', .02)
    box(f'CrisperLip{i}', (dw * .5, .03, .05), (x, .1 - (inner_d - .35) / 2 - .005, KICK + WALL + .47), 'Steel', .012)
    for k in range(3):  # 안에 담긴 서류 묶음(희미하게 비친다)
        box(f'CrisperFile{i}{k}', (.12, .36, .38), (x - .2 + k * .2, .12, KICK + WALL + .22), ['Green', 'Cream', 'Lime'][(i + k) % 3], .02)

# 칸 안의 서류철: 세워 꽂은 바인더(등에 라벨)
COLORS = ['Green', 'Cream', 'Lime', 'Ink']
for level, floor in enumerate((1.085, 1.845, 2.68, 3.205)):
    if floor > 3.1:
        continue
    count = 9 if level < 2 else 8
    x = -inner_w / 2 + .1
    for k in range(count):
        thick = .085 + ((level * 3 + k) % 3) * .02
        tall = .5 - ((level + k) % 4) * .05 if level < 2 else .4 - (k % 3) * .04
        if (level + k) % 5 == 4:
            x += .06  # 군데군데 빈자리
        if x + thick > inner_w / 2 - .06:
            break
        lean = .12 if (level, k) in ((0, 3), (1, 6), (2, 2)) else 0
        col = COLORS[(level * 2 + k) % 4]
        b = box(f'Binder_{level}_{k}', (thick, .36, tall), (x + thick / 2, -.1, floor + tall / 2 + .005), col, .012)
        lab = box(f'BinderLabel_{level}_{k}', (thick * .62, .004, tall * .34), (x + thick / 2, -.282, floor + tall * .62), 'Paper', .002)
        parent(lab, b)
        b.rotation_euler = (0, lean, 0)
        x += thick + .012

# 아래 통풍 그릴(어두운 플라스틱 판 + 가로 틈)
box('Kick', (W - .12, .05, KICK - .03), (0, FRONT + .06, KICK / 2 + .01), 'Grille', .01)
for i in range(5):
    box(f'KickSlot{i}', (W - .5, .012, .012), (0, FRONT + .033, .04 + i * .022), 'Rubber')
for x in (-.85, .85):
    for y in (-.6, .6):
        cylinder('Foot', .05, .05, (x, y, .025), 'Rubber')


def door(name, z0, z1):
    t = .17
    h = z1 - z0
    d = box(name, (W, t, h), (0, FRONT - t / 2 - .012, (z0 + z1) / 2), 'Body')
    # 앞 모서리는 둥글게, 뒷면 모서리는 작게
    bev = d.modifiers.new('Bevel', 'BEVEL')
    bev.width, bev.segments, bev.limit_method = .055, 6, 'ANGLE'
    apply_all(d)
    smooth(d)
    parts = []
    # 문 뒤 고무 패킹(둘레를 도는 둥근 띠)과 안쪽 내판
    g = .045
    back = FRONT - .006
    for side, (sx, sz, px, pz) in {
        'L': (g, h - .1, -W / 2 + .07, 0), 'R': (g, h - .1, W / 2 - .07, 0),
        'T': (W - .14, g, 0, h / 2 - .07), 'B': (W - .14, g, 0, -h / 2 + .07),
    }.items():
        parts.append(box(f'{name}Gasket{side}', (sx, .03, sz), (px, back, (z0 + z1) / 2 + pz), 'Rubber', .014, 3))
    parts.append(box(f'{name}Liner', (W - .3, .03, h - .3), (0, back - .002, (z0 + z1) / 2), 'Inside', .04))
    # 문 안쪽 수납 칸(투명 통 + 담긴 서류)
    bins = 3 if h > 1.5 else 1
    for i in range(bins):
        bz = z0 + .32 + i * (h - .5) / max(bins, 1) if bins > 1 else z0 + h * .35
        parts.append(box(f'{name}Bin{i}', (W - .4, .16, .2), (0, back + .09, bz), 'Shelf', .02))
        for k in range(4):  # 병(원통 + 뚜껑)과 종이팩을 번갈아
            ix = -.6 + k * .38
            if (i + k) % 2:
                parts.append(box(f'{name}Carton{i}{k}', (.12, .11, .3), (ix, back + .09, bz + .14), ['Cream', 'Lime'][k % 2], .012))
                parts.append(box(f'{name}CartonTop{i}{k}', (.12, .02, .05), (ix, back + .09, bz + .31), 'Cream', .008))
            else:
                parts.append(cylinder(f'{name}Bottle{i}{k}', .05, .34, (ix, back + .09, bz + .16), ['Green', 'Ink'][k % 2 == 0 and i % 2]))
                parts.append(cylinder(f'{name}Cap{i}{k}', .03, .06, (ix, back + .09, bz + .36), 'Cap'))
    # 스테인리스 막대 손잡이: 문 오른쪽 끝에 세로로, 받침 두 개로 띄운다
    hl = min(1.2, h * .6)
    hz = (z0 + z1) / 2 + (h * .12 if h > 1.5 else -h * .1)
    hx = W / 2 - .17
    hy = FRONT - t - .1
    parts.append(cylinder(f'{name}Handle', .03, hl, (hx, hy, hz), 'Steel'))
    for s in (-1, 1):
        parts.append(cylinder(f'{name}HandlePost{s}', .022, .1, (hx, hy + .05, hz + s * (hl / 2 - .06)), 'Steel', rot=(math.pi / 2, 0, 0)))
    set_origin(d, (-W / 2 + .02, FRONT - t / 2 - .012, (z0 + z1) / 2))
    for p in parts:
        parent(p, d)
    return d, t


door_main, t = door('DoorMain', KICK + .02, SPLIT - .02)
door_top, _ = door('DoorTop', SPLIT + .02, H)
face = FRONT - t - .012

# 아래 문: 가전 브랜드 엠블럼 자리(문 위쪽 가운데)에 '경영팀을 부탁해'를 무광 금속 양각 글자로 붙인다
label('BrandText', '경영팀을 부탁해', (0, face - .012, SPLIT - .52), .25, 'Logo', door_main, extrude=.013, bevel=.0018, thin=.0043)

os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=os.path.abspath(out), export_format='GLB', export_apply=True,
    export_yup=True, export_cameras=False, export_lights=False, export_extras=False,
)
print('wrote', os.path.abspath(out))
