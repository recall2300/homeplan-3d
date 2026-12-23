# HomePlan 3D → Blender 장면 v2 (실제 제품 모양 가구)
#
# 사용법 (백그라운드):
#   blender -b -P build_blender_scene_v2.py -- scene.json furniture-exact.json 출력폴더 [--render] [--samples 128] [--only 이름]
#
# - 집 구조(벽·문·창·설비·바닥)는 scene.json (export_scene.ts 가 HomePlan 3D 저장소 코드로 만든 것)
# - 가구 위치·크기는 furniture-exact.json (공유 도면 저장값), 모양은 furniture_models.py (제품 사진·치수 기준)
# 단위: json 은 mm, 블렌더는 m. 평면 x → 블렌더 X, 평면 y(아래쪽) → 블렌더 -Y, 높이 → Z.
# 가구 모양·색을 고치려면 furniture_models.py 의 해당 함수만 고치고 다시 실행하면 된다.
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import furniture_models as fm  # noqa: E402

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
scene_path, furn_path, out_dir = argv[0], argv[1], argv[2]
do_render = "--render" in argv
samples = int(argv[argv.index("--samples") + 1]) if "--samples" in argv else 128
only = argv[argv.index("--only") + 1] if "--only" in argv else None
suffix = argv[argv.index("--suffix") + 1] if "--suffix" in argv else ""
os.makedirs(out_dir, exist_ok=True)
S = 0.001

with open(scene_path, encoding="utf-8") as f:
    data = json.load(f)
with open(furn_path, encoding="utf-8") as f:
    furniture = json.load(f)
# --extra 가전.json : 메일에서 찾은 삼성 가전 (가구와 같은 형식)
if "--extra" in argv:
    with open(argv[argv.index("--extra") + 1], encoding="utf-8") as f:
        furniture = furniture + json.load(f)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"
scene.unit_settings.length_unit = "MILLIMETERS"
rgba = fm.rgba


def collection(path, parent=None):
    parent = parent or scene.collection
    col = None
    for part in path.split("/"):
        col = bpy.data.collections.get(part)
        if col is None:
            col = bpy.data.collections.new(part)
            parent.children.link(col)
        parent = col
    return col


def layer_col(col, root=None):
    root = root or bpy.context.view_layer.layer_collection
    if root.collection == col:
        return root
    for c in root.children:
        r = layer_col(col, c)
        if r:
            return r
    return None


# ── 재질 (구조) ──
materials = {}


def floor_texture(nt, bsdf, base, kind):
    """마루: 판(1200×190)마다 색이 조금씩 다르고 판 길이 방향 나뭇결. 타일: 600 격자"""
    tc = nt.nodes.new("ShaderNodeTexCoord")
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 1.0
    r, g, b, _ = base
    if kind == "wood":
        # 동욱님 사진: 밝은 오크색 좁은 마루 (폭 약 95mm)
        base = rgba("#dacbb6")
        r, g, b, _ = base
        brick.offset = 0.37
        brick.offset_frequency = 1
        brick.inputs["Brick Width"].default_value = 0.9
        brick.inputs["Row Height"].default_value = 0.095
        brick.inputs["Mortar Size"].default_value = 0.0012
        brick.inputs["Bias"].default_value = 0.0
        brick.inputs["Color1"].default_value = (r * 1.03, g * 1.0, b * 0.96, 1)
        brick.inputs["Color2"].default_value = (r * 0.86, g * 0.81, b * 0.74, 1)
        brick.inputs["Mortar"].default_value = (r * 0.6, g * 0.55, b * 0.5, 1)
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (1.0, 30.0, 1.0)
        nz = nt.nodes.new("ShaderNodeTexNoise")
        nz.inputs["Scale"].default_value = 3.0
        nz.inputs["Detail"].default_value = 8.0
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].position = 0.3
        ramp.color_ramp.elements[0].color = (0.82, 0.8, 0.77, 1)
        ramp.color_ramp.elements[1].position = 0.75
        ramp.color_ramp.elements[1].color = (1, 1, 1, 1)
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
        nt.links.new(mp.outputs["Vector"], nz.inputs["Vector"])
        nt.links.new(nz.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(brick.outputs["Color"], mix.inputs[6])
        nt.links.new(ramp.outputs["Color"], mix.inputs[7])
        nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.3
        bump.invert = True
        nt.links.new(brick.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    else:
        brick.offset = 0.0
        brick.inputs["Brick Width"].default_value = 0.6
        brick.inputs["Row Height"].default_value = 0.6
        brick.inputs["Mortar Size"].default_value = 0.003
        brick.inputs["Color1"].default_value = base
        brick.inputs["Color2"].default_value = (r * 0.96, g * 0.96, b * 0.96, 1)
        brick.inputs["Mortar"].default_value = (r * 0.8, g * 0.8, b * 0.8, 1)
        nt.links.new(brick.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tc.outputs["Object"], brick.inputs["Vector"])


def get_mat(name):
    if name in materials:
        return materials[name]
    spec = data["materials"][name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    alpha = spec.get("alpha", 1) or 1
    base = rgba(spec["color"])
    bsdf.inputs["Base Color"].default_value = base
    bsdf.inputs["Roughness"].default_value = spec.get("rough", 0.8)
    bsdf.inputs["Metallic"].default_value = spec.get("metal", 0) or 0
    if alpha < 1:
        bsdf.inputs["Alpha"].default_value = alpha
        m.blend_method = "BLEND"
    if spec.get("kind") in ("wood", "tile"):
        floor_texture(nt, bsdf, base, spec["kind"])
    if name == "trim":  # 사진: 가는 베이지 걸레받이·천장 몰딩
        bsdf.inputs["Base Color"].default_value = rgba("#d9c9ac")
    if name.startswith("wall_"):  # 사진: 연한 짜임무늬 벽지
        bsdf.inputs["Base Color"].default_value = rgba("#efede8")
        tc = nt.nodes.new("ShaderNodeTexCoord")
        wv = nt.nodes.new("ShaderNodeTexWave")
        wv.inputs["Scale"].default_value = 260.0
        wv.inputs["Distortion"].default_value = 3.0
        wv2 = nt.nodes.new("ShaderNodeTexWave")
        wv2.bands_direction = "Y"
        wv2.inputs["Scale"].default_value = 260.0
        wv2.inputs["Distortion"].default_value = 3.0
        add = nt.nodes.new("ShaderNodeMath")
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.08
        bump.inputs["Distance"].default_value = 0.0005
        nt.links.new(tc.outputs["Object"], wv.inputs["Vector"])
        nt.links.new(tc.outputs["Object"], wv2.inputs["Vector"])
        nt.links.new(wv.outputs["Fac"], add.inputs[0])
        nt.links.new(wv2.outputs["Fac"], add.inputs[1])
        nt.links.new(add.outputs[0], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    m.diffuse_color = base[:3] + (alpha,)
    materials[name] = m
    return m


# ── 구조 상자 (벽·몰딩·문·창·설비). 가구 상자는 쓰지 않음 ──
# 렌더 잡티 방지: 겹치는 상자의 면이 같은 평면에 오면 검은 줄·점이 생기므로
# 상자마다 크기·높이를 0.2~1.6mm 씩 다르게 한다 (눈에 보이지 않는 크기).
prims = [p for p in data["prims"] if not p["group"].startswith("가구/")]


def merge_trims(ps):
    """한 줄로 이어지며 겹치는 몰딩(천장몰딩·걸레받이)을 하나로 합침. 겹친 면이 검은 점을 만들기 때문"""
    keep, buckets = [], {}
    for q in ps:
        if q["group"] != "몰딩" or q["shape"] != "box":
            keep.append(q)
            continue
        a = q["angle"]
        ca, sa = math.cos(a), math.sin(a)
        cx, cy, cz = q["center"]
        sc = cx * ca + cy * sa
        pc = -cx * sa + cy * ca
        key = (q["name"].split("_")[0], round(math.degrees(a)) % 180, round(pc), round(cz), round(q["size"][1]), round(q["size"][2]), q["mat"])
        buckets.setdefault(key, []).append((sc - q["size"][0] / 2, sc + q["size"][0] / 2, q, a, pc))
    for key, items in buckets.items():
        items.sort(key=lambda t: t[0])
        runs = []
        for it in items:
            if runs and it[0] <= runs[-1][1] + 2.0:
                runs[-1][1] = max(runs[-1][1], it[1])
            else:
                runs.append([it[0], it[1], it[2], it[3], it[4]])
        for s0, s1, q, a, pc in runs:
            ca, sa = math.cos(a), math.sin(a)
            sc = (s0 + s1) / 2
            nq = dict(q)
            nq["size"] = [s1 - s0, q["size"][1], q["size"][2]]
            nq["center"] = [sc * ca - pc * sa, sc * sa + pc * ca, q["center"][2]]
            keep.append(nq)
    return keep


n0 = len(prims)
prims = merge_trims(prims)
print("몰딩 합침:", n0, "->", len(prims))
for i, p in enumerate(prims):
    sx, sy, sz = p["size"]
    cx, cy, cz = p["center"]
    if p["group"] == "벽":
        drop = 0.3 * (i % 5 + 1)
        p["size"] = [sx + 0.2 * (i % 3), sy + 0.08 * (i % 4 + 1), sz - drop]
        p["center"] = [cx, cy, cz - drop / 2]
    elif p["group"] in ("몰딩", "설비"):
        # 몰딩·설비는 조금 키워 이음새 틈(검은 점)을 막고, 상자마다 깊이를 달리해 같은 평면을 피함
        p["size"] = [sx + 1 + 0.3 * (i % 4), sy + 0.6 + 0.3 * (i % 5), sz + 0.6 + 0.25 * (i % 3)]
        p["center"] = [cx, cy, cz + 0.15 * (i % 4)]
    else:
        p["size"] = [max(sx - 1 + 0.3 * (i % 4), 0.5), max(sy - 1 + 0.35 * (i % 5), 0.5), max(sz - 1 + 0.25 * (i % 3), 0.5)]
        p["center"] = [cx, cy, cz + 0.15 * (i % 4)]

groups = {}
for p in prims:
    groups.setdefault(p["group"], []).append(p)
GROUP_COLLECTION = {"벽": "구조", "몰딩": "구조", "창문": "개구부", "문": "개구부", "설비": "설비"}
for gname, gp in groups.items():
    bm = bmesh.new()
    mat_index, mats_list = {}, []
    for p in gp:
        if p["mat"] not in mat_index:
            mat_index[p["mat"]] = len(mats_list)
            mats_list.append(get_mat(p["mat"]))
        sx, sy, sz = (v * S for v in p["size"])
        cx, cy, cz = p["center"]
        geom = bmesh.ops.create_cube(bm, size=1.0) if p["shape"] == "box" else \
            bmesh.ops.create_cone(bm, cap_ends=True, segments=24, radius1=0.5, radius2=0.5, depth=1.0)
        verts = geom["verts"]
        M = Matrix.Translation((cx * S, -cy * S, cz * S)) @ Matrix.Rotation(-p["angle"], 4, "Z") @ Matrix.Diagonal((sx, sy, sz, 1))
        bmesh.ops.transform(bm, matrix=M, verts=verts)
        for fc in {f for v in verts for f in v.link_faces}:
            fc.material_index = mat_index[p["mat"]]
    me = bpy.data.meshes.new(gname)
    bm.to_mesh(me)
    bm.free()
    for m in mats_list:
        me.materials.append(m)
    obj = bpy.data.objects.new(gname, me)
    collection(GROUP_COLLECTION.get(gname, "기타")).objects.link(obj)

# 벽이 만나는 꼭짓점 위 덮개: 맞물린 벽 윗면의 검은 점 방지 (벽보다 0.6mm 높음)
vm = {}
for p in prims:
    pass
cap_bm = bmesh.new()
wall_mat_name = "wall_exterior"
seen = set()
seen_pts = []
for w_ in data.get("wall_nodes", []):
    pass
tall_walls = [q for q in prims if q["group"] == "벽" and q["center"][2] + q["size"][2] / 2 >= 2200]


def _inside(q, x, y, tol=8.0):
    qx, qy, _ = q["center"]
    qa = q["angle"]
    dx, dy = x - qx, y - qy
    u = dx * math.cos(qa) + dy * math.sin(qa)
    v = -dx * math.sin(qa) + dy * math.cos(qa)
    return abs(u) <= q["size"][0] / 2 + tol and abs(v) <= q["size"][1] / 2 + tol


for p in tall_walls:
    cx_, cy_, cz_ = p["center"]
    L, T, Hh = p["size"]
    a = p["angle"]
    top = cz_ + Hh / 2
    if top < 2200:
        continue
    for sgn in (-1, 1):
        ex0, ey0 = cx_ + math.cos(a) * L / 2 * sgn, cy_ + math.sin(a) * L / 2 * sgn
        # 끝점 자체 + 벽 두께 절반만큼 더 나간 꼭짓점(다른 벽 안쪽일 때만)
        cands = [(ex0, ey0)]
        exx, eyy = ex0 + math.cos(a) * T / 2 * sgn, ey0 + math.sin(a) * T / 2 * sgn
        if any(_inside(q, exx, eyy) for q in tall_walls if q is not p):
            cands.append((exx, eyy))
        for ex, ey in cands:
            if any((ex - sx_) ** 2 + (ey - sy_) ** 2 < 60 ** 2 for sx_, sy_ in seen_pts):
                continue  # 겹친 덮개끼리 같은 높이면 Cycles에서 검게 보임
            seen_pts.append((ex, ey))
            g = bmesh.ops.create_cube(cap_bm, size=1.0)
            sz = (T + 6) * S
            M = Matrix.Translation((ex * S, -ey * S, (top + 1.0 + (len(seen_pts) % 7) * 0.35) * S)) @ Matrix.Rotation(-a, 4, "Z") @ Matrix.Diagonal((sz, sz, 4 * S, 1))
            bmesh.ops.transform(cap_bm, matrix=M, verts=g["verts"])
bmesh.ops.recalc_face_normals(cap_bm, faces=cap_bm.faces[:])
cap_me = bpy.data.meshes.new("벽 모서리 덮개")
cap_bm.to_mesh(cap_me)
cap_bm.free()
cap_mat = bpy.data.materials.new("벽 모서리 덮개")
cap_mat.use_nodes = True
cap_mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = rgba("#efede8")
cap_mat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.9
cap_me.materials.append(cap_mat)
collection("구조").objects.link(bpy.data.objects.new("벽 모서리 덮개", cap_me))

# ── 바닥 ──
floor_col = collection("바닥")
for fl in data["floors"]:
    me = bpy.data.meshes.new(fl["name"])
    verts = [(x * S, -y * S, 0.0) for x, y in fl["poly"]]
    me.from_pydata(verts, [], [list(range(len(verts)))])
    me.update()
    if me.polygons[0].normal.z < 0:
        me.flip_normals()
    me.materials.append(get_mat(fl["mat"]))
    floor_col.objects.link(bpy.data.objects.new(fl["name"], me))

# ── 천장: 실내 눈높이 렌더에만 보임. 거실은 우물천장(앱 값: 안쪽 500mm 들여 2400mm, 높이 미측정) ──
ceil_col = collection("천장")
ceil_mat = fm.plain("천장 흰 도장", "#f6f5f1", 0.9)
for c in data["ceilings"]:
    me = bpy.data.meshes.new(c["name"])
    bm = bmesh.new()
    vs = [bm.verts.new((x * S, -y * S, c["height"] * S)) for x, y in c["poly"]]
    f0 = bm.faces.new(vs)
    if c.get("tray"):
        ins = bmesh.ops.inset_region(bm, faces=[f0], thickness=c["tray"]["inset"] * S, use_even_offset=True)
        inner = [f0]
        ext = bmesh.ops.extrude_face_region(bm, geom=inner)
        up = [e for e in ext["geom"] if isinstance(e, bmesh.types.BMVert)]
        bmesh.ops.translate(bm, vec=(0, 0, (c["tray"]["height"] - c["height"]) * S), verts=up)
        bmesh.ops.delete(bm, geom=[f0], context="FACES") if f0.is_valid else None
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for fc in bm.faces:
        if fc.normal.z > 0.5:
            fc.normal_flip()
    bm.to_mesh(me)
    bm.free()
    me.materials.append(ceil_mat)
    ceil_col.objects.link(bpy.data.objects.new(c["name"], me))

# ── 주변 바닥 ──
xs = [x for fl in data["floors"] for x, _ in fl["poly"]]
ys = [y for fl in data["floors"] for _, y in fl["poly"]]
minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
cx, cy = (minx + maxx) / 2 * S, (miny + maxy) / 2 * S
extent = max(maxx - minx, maxy - miny, 3000) * S
bpy.ops.mesh.primitive_plane_add(size=extent * 6, location=(cx, -cy, -0.005))
ground = bpy.context.active_object
ground.name = "주변 바닥"
ground.data.materials.append(fm.plain("주변 바닥", "#dfe6ec", 1.0))
for c in ground.users_collection:
    c.objects.unlink(ground)
collection("환경").objects.link(ground)

# ── 가구: 모델은 '가구 모델' 컬렉션(화면에서 제외)에 한 번 만들고, 도면 위치에 인스턴스로 놓음 ──
lib = collection("가구 모델 (원본)")
models = fm.build_library(furniture, lib)
furn_col = collection("가구")
for f in furniture:
    e = bpy.data.objects.new(f["name"], None)
    e.instance_type = "COLLECTION"
    e.instance_collection = models[f["name"]]
    e.location = (f["x"] * S, -f["y"] * S, f["z"] * S)
    e.rotation_euler = (0, 0, -math.radians(f["rotation"]))  # 앱: 화면 시계방향 회전
    furn_col.objects.link(e)
layer_col(lib).exclude = True

# ── 빛 ──
world = bpy.data.worlds.new("World")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = rgba("#e4ebf1")
bg.inputs["Strength"].default_value = 1.0
sun_data = bpy.data.lights.new("해", type="SUN")
sun_data.energy = 3.5
sun_data.angle = math.radians(2.0)
sun = bpy.data.objects.new("해", sun_data)
collection("환경").objects.link(sun)
to_sun = Vector((0.45, -0.6, 1.0)).normalized()
sun.rotation_euler = (-to_sun).to_track_quat("-Z", "Y").to_euler()
sun.location = Vector((cx, -cy, 0)) + to_sun * extent

# 실내 조명 (천장 아래 면조명, 카메라에는 안 보임) — 눈높이 렌더용
lamp_col = collection("실내 조명")
LAMPS = {"room_living": 420, "room_kitchen": 300, "room_master": 220, "room_bed1": 180, "room_bed2": 180, "room_hall": 120}
for c in data["ceilings"]:
    if c["room"] not in LAMPS:
        continue
    px = [x for x, _ in c["poly"]]
    py = [y for _, y in c["poly"]]
    lx, ly = sum(px) / len(px) * S, sum(py) / len(py) * S
    ld = bpy.data.lights.new(f"조명_{c['name']}", type="AREA")
    ld.shape = "RECTANGLE"
    ld.size, ld.size_y = 1.2, 1.2
    ld.energy = LAMPS[c["room"]]
    ld.color = (1.0, 0.93, 0.84)
    lo = bpy.data.objects.new(ld.name, ld)
    lo.location = (lx, -ly, c["height"] * S - 0.05)
    lo.visible_camera = False
    lamp_col.objects.link(lo)

# 침실 천장 원형 등 (사진: 작은방1 둥근 돔형 등, 지름 약 600mm [추정]) — 천장과 함께 보임
dome_mat = bpy.data.materials.new("원형 천장등")
dome_mat.use_nodes = True
_b = dome_mat.node_tree.nodes["Principled BSDF"]
_b.inputs["Base Color"].default_value = rgba("#fbfbfa")
_b.inputs["Emission Color"].default_value = rgba("#fff6ea")
_b.inputs["Emission Strength"].default_value = 1.5
for c in data["ceilings"]:
    if c["room"] not in ("room_bed1", "room_bed2", "room_master"):
        continue
    px = [x for x, _ in c["poly"]]
    py = [y for _, y in c["poly"]]
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.3, segments=48, ring_count=24,
                                         location=(sum(px) / len(px) * S, -sum(py) / len(py) * S, c["height"] * S))
    dm = bpy.context.active_object
    dm.name = f"원형 천장등_{c['name']}"
    dm.scale = (1, 1, 0.22)
    bpy.ops.object.shade_smooth()
    dm.data.materials.append(dome_mat)
    for cc in dm.users_collection:
        cc.objects.unlink(dm)
    ceil_col.objects.link(dm)

# ── 카메라 ──
W, H = 1600, 1000
aspect = W / H
d = extent * 1.25 * max(1.0, 1.1 / aspect)
target = Vector((cx, -cy, 0.0))
cam_col = collection("카메라")


def add_camera(name, loc, look_at, fov_deg=50.0, col=cam_col):
    cd = bpy.data.cameras.new(name)
    cd.sensor_fit = "VERTICAL"
    cd.angle_y = math.radians(fov_deg)
    cd.clip_start = 0.05
    cd.clip_end = 500
    cam = bpy.data.objects.new(name, cd)
    cam.location = loc
    cam.rotation_euler = (Vector(look_at) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    col.objects.link(cam)
    return cam


da = d * 0.72
cam_aerial = add_camera("조감", target + Vector((da * 0.35, -da * 0.75, da * 0.9)), target)
cam_top = add_camera("상단", target + Vector((0, -0.001, d * 0.78)), target)
cam_living = add_camera("거실 눈높이", Vector((5.30, -3.70, 1.55)), Vector((5.9, -7.2, 0.75)), fov_deg=72.0)

# ── 제품 비교용 스튜디오: 각 가구를 회색 배경 위에 따로 놓고 제품 사진과 비슷한 왼쪽 앞 대각선 시점 ──
cam_kitchen = add_camera("주방 눈높이", Vector((5.0, -4.6, 1.55)), Vector((7.2, -2.7, 0.95)), fov_deg=70.0)
studio_col = collection("제품 비교 스튜디오")
studio = []
sx0 = maxx * S + 20
for i, f in enumerate(furniture):
    if f["presetKey"] == "mattress-king":
        continue  # 매트리스는 침대 위에 함께 놓음
    base = Vector((sx0 + i * 8.0, 0, 0))
    e = bpy.data.objects.new(f"비교_{f['name']}", None)
    e.instance_type = "COLLECTION"
    e.instance_collection = models[f["name"]]
    e.location = base
    studio_col.objects.link(e)
    if f["presetKey"] == "bed-poem-king":
        mt = next(m for m in furniture if m["presetKey"] == "mattress-king")
        e2 = bpy.data.objects.new(f"비교_{mt['name']}", None)
        e2.instance_type = "COLLECTION"
        e2.instance_collection = models[mt["name"]]
        # 도면에서 매트리스는 침대보다 발쪽으로 73mm 떨어져 있음 → 같은 상대 위치
        e2.location = base + Vector((0, -(mt["x"] - f["x"]) * S, mt["z"] * S))
        studio_col.objects.link(e2)
    if f["presetKey"] == "tv-qnf95-75":
        el = next(m for m in furniture if m["presetKey"] == "tv-stand")
        e3 = bpy.data.objects.new(f"비교_받침_{el['name']}", None)
        e3.instance_type = "COLLECTION"
        e3.instance_collection = models[el["name"]]
        e3.location = base
        studio_col.objects.link(e3)
        e.location = base + Vector((0, 0, f["z"] * S))
    wv, dv, hv = f["w"] * S, f["d"] * S, f["h"] * S
    if f["presetKey"] == "tv-qnf95-75":
        hv = hv + f["z"] * S
        wv, dv = 2.0, 0.42
    if f["presetKey"] == "kallax-4x3":
        hv = hv + 0.34  # 위에 올린 드뢰나 상자
    big = max(wv, dv * 1.4, hv)
    dist = big * 1.7 + 0.6
    look = base + Vector((0, 0, hv * 0.42))
    loc = base + Vector((-dist * 0.55, -dist * 0.83, hv * 0.55 + dist * 0.32))
    cam = add_camera(f"비교 카메라_{f['name']}", loc, look, fov_deg=36.0, col=studio_col)
    studio.append((f, cam, base))
# 스튜디오 바닥·벽·조명
if studio:
    sx1 = sx0 + len(furniture) * 8.0
    bpy.ops.mesh.primitive_plane_add(size=1, location=((sx0 + sx1) / 2, 0, 0.0))
    st_floor = bpy.context.active_object
    st_floor.name = "스튜디오 바닥"
    st_floor.scale = (sx1 - sx0 + 10, 30, 1)
    st_floor.data.materials.append(fm.plain("스튜디오 바닥", "#cfccc7", 0.85))
    for c in st_floor.users_collection:
        c.objects.unlink(st_floor)
    studio_col.objects.link(st_floor)
    for f, cam, base in studio:
        for nm, off, en, sz in (("키", (-2.2, -2.6, 3.2), 260, 2.5), ("보조", (2.8, -1.8, 2.2), 90, 2.5), ("뒤", (0.5, 3.0, 3.0), 110, 3.0)):
            ld = bpy.data.lights.new(f"스튜디오 {nm}_{f['presetKey']}", type="AREA")
            ld.size = sz
            ld.energy = en
            lo = bpy.data.objects.new(ld.name, ld)
            lo.location = base + Vector(off)
            lo.rotation_euler = (base + Vector((0, 0, 0.5)) - lo.location).to_track_quat("-Z", "Y").to_euler()
            lo.visible_camera = False
            studio_col.objects.link(lo)

# ── 렌더 설정 ──
scene.camera = cam_aerial
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = samples
scene.cycles.use_denoising = False  # 우분투 블렌더 빌드에는 OpenImageDenoise 가 없음
scene.cycles.use_adaptive_sampling = True
scene.cycles.max_bounces = 8
scene.cycles.blur_glossy = 1.0
scene.cycles.sample_clamp_indirect = 3.0
scene.cycles.caustics_reflective = False
scene.cycles.caustics_refractive = False
scene.render.resolution_x = W
scene.render.resolution_y = H
scene.render.resolution_percentage = 100
scene.view_settings.view_transform = "AgX"
scene.render.image_settings.file_format = "PNG"

blend_path = os.path.join(out_dir, "homeplan-3d-v2.blend")


def set_ceiling(visible):
    ceil_col.hide_render = not visible
    lamp_col.hide_render = not visible
    # 벽 모서리 덮개는 위에서 볼 때만 필요. 천장이 있으면 천장 면과 겹쳐 검은 점이 생김
    bpy.data.objects["벽 모서리 덮개"].hide_render = visible


# 몰딩은 그림자를 만들지 않게: 몰딩끼리 맞물린 틈이 빛을 못 받아 검은 점이 되는 것을 막음
for o in bpy.data.objects:
    if o.name == "몰딩":
        o.visible_shadow = False


set_ceiling(False)
bpy.ops.wm.save_as_mainfile(filepath=blend_path)
print("saved", blend_path)

if do_render:
    jobs = [(cam_aerial, "v2-01-aerial.png", False, (W, H)), (cam_top, "v2-02-top.png", False, (W, H)),
            (cam_living, "v2-03-living.png", True, (W, H)), (cam_kitchen, "v2-04-kitchen.png", True, (W, H))]
    EXPO = {"v2-01": -0.35, "v2-02": -0.35, "v2-03": -0.6, "v2-04": -0.6}
    SMUL = {"v2-03": 2.5, "v2-04": 2.5}
    base_samples = scene.cycles.samples
    for i, (f, cam, base) in enumerate(studio):
        jobs.append((cam, f"v2-closeup-{i+1:02d}-{f['presetKey']}.png", False, (1200, 900)))
    for cam, fname, ceil, (rw, rh) in jobs:
        if only and only not in fname:
            continue
        set_ceiling(ceil)
        scene.view_settings.exposure = EXPO.get(fname[:5], 0.0)
        scene.cycles.samples = int(base_samples * SMUL.get(fname[:5], 1.0))
        scene.cycles.time_limit = 480.0 if fname[:5] in SMUL else 0.0  # 실내 장면은 8분에서 끊음
        scene.camera = cam
        scene.render.resolution_x, scene.render.resolution_y = rw, rh
        scene.render.filepath = os.path.join(out_dir, fname.replace(".png", suffix + ".png"))
        bpy.ops.render.render(write_still=True)
        print("rendered", fname)
    set_ceiling(False)
    scene.view_settings.exposure = 0.0
    scene.cycles.samples = base_samples
    scene.camera = cam_aerial
    scene.render.resolution_x, scene.render.resolution_y = W, H
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
