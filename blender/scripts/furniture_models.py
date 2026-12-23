# HomePlan 3D v2 — 실제 제품 모양 가구 모델 (블렌더 bpy)
#
# 좌표: 각 가구의 원점 = 바닥 위 가운데. 단위 m. x = 가로, y = 깊이(앞쪽이 -y), z = 높이.
# 치수 출처는 각 함수 위 주석에 적었다. [사진] = 제품 페이지 사진을 보고 맞춘 것, [치수] = 판매처가 밝힌 값,
# [추정] = 사진·치수로 알 수 없어 짐작한 값.
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

MM = 0.001


# ───────────── 재질 ─────────────
def _srgb(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rgba(h, a=1.0):
    h = h.lstrip("#")
    return tuple(_srgb(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)) + (a,)


_MATS = {}


def _new_mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    return m, m.node_tree, m.node_tree.nodes["Principled BSDF"]


def _set(bsdf, key, val):
    if key in bsdf.inputs:
        bsdf.inputs[key].default_value = val


def plain(name, color, rough=0.5, metal=0.0, coat=0.0, alpha=1.0, sheen=0.0):
    if name in _MATS:
        return _MATS[name]
    m, nt, b = _new_mat(name)
    _set(b, "Base Color", rgba(color))
    _set(b, "Roughness", rough)
    _set(b, "Metallic", metal)
    _set(b, "Coat Weight", coat)
    _set(b, "Sheen Weight", sheen)
    if alpha < 1:
        _set(b, "Alpha", alpha)
        m.blend_method = "BLEND"
    m.diffuse_color = rgba(color)[:3] + (alpha,)
    _MATS[name] = m
    return m


def wood(name, light, dark, rough=0.45, stretch=(1.0, 28.0, 1.0), scale=3.0, coat=0.15):
    """나뭇결: 결 방향(로컬 x)으로 길게 늘린 노이즈 + 물결"""
    if name in _MATS:
        return _MATS[name]
    m, nt, b = _new_mat(name)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = stretch
    nz = nt.nodes.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = scale
    nz.inputs["Detail"].default_value = 10.0
    nz.inputs["Distortion"].default_value = 1.2
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.35
    ramp.color_ramp.elements[0].color = rgba(dark)
    ramp.color_ramp.elements[1].position = 0.7
    ramp.color_ramp.elements[1].color = rgba(light)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    nt.links.new(mp.outputs["Vector"], nz.inputs["Vector"])
    nt.links.new(nz.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], b.inputs["Base Color"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.05
    nt.links.new(nz.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], b.inputs["Normal"])
    _set(b, "Roughness", rough)
    _set(b, "Coat Weight", coat)
    m.diffuse_color = rgba(light)
    _MATS[name] = m
    return m


def leather(name, color, rough=0.38):
    """가죽: 아주 작은 주름 범프 + 약간의 광택"""
    if name in _MATS:
        return _MATS[name]
    m, nt, b = _new_mat(name)
    _set(b, "Base Color", rgba(color))
    _set(b, "Roughness", rough)
    _set(b, "Coat Weight", 0.25)
    _set(b, "Coat Roughness", 0.35)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vor.inputs["Scale"].default_value = 900.0
    nz = nt.nodes.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 40.0
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.12
    bump.inputs["Distance"].default_value = 0.0004
    mix = nt.nodes.new("ShaderNodeMath")
    mix.operation = "ADD"
    nt.links.new(tc.outputs["Object"], vor.inputs["Vector"])
    nt.links.new(tc.outputs["Object"], nz.inputs["Vector"])
    nt.links.new(vor.outputs["Distance"], mix.inputs[0])
    nt.links.new(nz.outputs["Fac"], mix.inputs[1])
    nt.links.new(mix.outputs[0], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], b.inputs["Normal"])
    m.diffuse_color = rgba(color)
    _MATS[name] = m
    return m


def fabric(name, color, rough=0.9, scale=600.0, strength=0.25):
    """패브릭·니트: 잔 짜임 범프"""
    if name in _MATS:
        return _MATS[name]
    m, nt, b = _new_mat(name)
    _set(b, "Base Color", rgba(color))
    _set(b, "Roughness", rough)
    _set(b, "Sheen Weight", 0.4)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    wv = nt.nodes.new("ShaderNodeTexWave")
    wv.inputs["Scale"].default_value = scale
    wv.inputs["Distortion"].default_value = 2.0
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = strength
    bump.inputs["Distance"].default_value = 0.0005
    nt.links.new(tc.outputs["Object"], wv.inputs["Vector"])
    nt.links.new(wv.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], b.inputs["Normal"])
    m.diffuse_color = rgba(color)
    _MATS[name] = m
    return m


def mesh_pattern(name, color, hole=0.6, scale=180.0, metal=0.0, rough=0.5):
    """구멍 뚫린 금속망·메쉬: 점 무늬를 알파로 비워 뒤가 비쳐 보이게"""
    if name in _MATS:
        return _MATS[name]
    m, nt, b = _new_mat(name)
    _set(b, "Base Color", rgba(color))
    _set(b, "Roughness", rough)
    _set(b, "Metallic", metal)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vor.feature = "F1"
    vor.voronoi_dimensions = "3D"
    vor.inputs["Scale"].default_value = scale
    vor.inputs["Randomness"].default_value = 0.0
    gt = nt.nodes.new("ShaderNodeMath")
    gt.operation = "GREATER_THAN"
    gt.inputs[1].default_value = 1.0 - hole
    nt.links.new(tc.outputs["Object"], vor.inputs["Vector"])
    nt.links.new(vor.outputs["Distance"], gt.inputs[0])
    nt.links.new(gt.outputs[0], b.inputs["Alpha"])
    m.blend_method = "HASHED"
    m.diffuse_color = rgba(color)
    _MATS[name] = m
    return m


def rattan(name):
    """스톡홀름 선반의 엮은 등나무"""
    if name in _MATS:
        return _MATS[name]
    m, nt, b = _new_mat(name)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    br = nt.nodes.new("ShaderNodeTexBrick")
    br.inputs["Scale"].default_value = 1.0
    br.inputs["Brick Width"].default_value = 0.012
    br.inputs["Row Height"].default_value = 0.006
    br.inputs["Mortar Size"].default_value = 0.0008
    br.inputs["Color1"].default_value = rgba("#a5814f")
    br.inputs["Color2"].default_value = rgba("#7f5f37")
    br.inputs["Mortar"].default_value = rgba("#4a361f")
    nt.links.new(tc.outputs["Object"], br.inputs["Vector"])
    nt.links.new(br.outputs["Color"], b.inputs["Base Color"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.4
    nt.links.new(br.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], b.inputs["Normal"])
    _set(b, "Roughness", 0.75)
    m.diffuse_color = rgba("#94723f")
    _MATS[name] = m
    return m


# ───────────── 모양 만들기 ─────────────
class Builder:
    """한 가구의 부품을 모으는 도우미. 부품은 모두 가구 컬렉션에 들어가고, 원점 기준 로컬 좌표(m)."""

    def __init__(self, name, collection):
        self.name = name
        self.col = collection
        self.n = 0

    def _link(self, obj, mat):
        if mat is not None:
            obj.data.materials.append(mat)
        self.col.objects.link(obj)
        return obj

    def _obj(self, label, me):
        self.n += 1
        return bpy.data.objects.new(f"{self.name}_{label}", me)

    def box(self, label, size, center, mat, bevel=0.0, seg=3, subsurf=0, rot=(0, 0, 0)):
        """size/center 는 mm. bevel(mm)·subsurf 로 둥근 모서리와 부드러운 쿠션"""
        me = bpy.data.meshes.new(label)
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        sx, sy, sz = (v * MM for v in size)
        bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
        bm.to_mesh(me)
        bm.free()
        obj = self._obj(label, me)
        obj.location = Vector(center) * MM
        obj.rotation_euler = rot
        if bevel > 0:
            md = obj.modifiers.new("둥근 모서리", "BEVEL")
            md.width = bevel * MM
            md.segments = seg
            md.limit_method = "NONE"
            md.harden_normals = False
        if subsurf:
            md = obj.modifiers.new("부드럽게", "SUBSURF")
            md.levels = subsurf
            md.render_levels = subsurf
        for p in me.polygons:
            p.use_smooth = bevel > 0 or subsurf > 0
        return self._link(obj, mat)

    def cyl(self, label, dia, z0, z1, xy, mat, dia_top=None, seg=32):
        """세로 원기둥 (mm). dia_top 을 주면 위아래 굵기가 다른 원뿔대"""
        me = bpy.data.meshes.new(label)
        bm = bmesh.new()
        r0 = dia / 2 * MM
        r1 = (dia_top if dia_top is not None else dia) / 2 * MM
        bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r0, radius2=r1, depth=(z1 - z0) * MM)
        bm.to_mesh(me)
        bm.free()
        for p in me.polygons:
            p.use_smooth = True
        obj = self._obj(label, me)
        obj.location = Vector((xy[0] * MM, xy[1] * MM, (z0 + z1) / 2 * MM))
        return self._link(obj, mat)

    def rod(self, label, p0, p1, dia0, mat, dia1=None, seg=24, square=False):
        """두 점(mm) 사이 막대 (기울어진 다리 등). square=True 면 사각 파이프"""
        a = Vector(p0) * MM
        b = Vector(p1) * MM
        d = b - a
        L = d.length
        me = bpy.data.meshes.new(label)
        bm = bmesh.new()
        if square:
            bmesh.ops.create_cube(bm, size=1.0)
            bmesh.ops.scale(bm, vec=(dia0 * MM, dia0 * MM, L), verts=bm.verts)
        else:
            bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=dia0 / 2 * MM,
                                  radius2=(dia1 if dia1 else dia0) / 2 * MM, depth=L)
        bm.to_mesh(me)
        bm.free()
        for p in me.polygons:
            p.use_smooth = not square
        obj = self._obj(label, me)
        obj.location = (a + b) / 2
        obj.rotation_euler = d.to_track_quat("Z", "Y").to_euler()
        if square:
            md = obj.modifiers.new("둥근 모서리", "BEVEL")
            md.width = min(dia0 * 0.2, 3) * MM
            md.segments = 2
        return self._link(obj, mat)

    def slab(self, label, outline, z0, z1, mat, bevel=0.0, seg=3):
        """평면 윤곽(mm 점 목록)을 z0~z1(mm) 두께로 세운 판"""
        me = bpy.data.meshes.new(label)
        bm = bmesh.new()
        vs = [bm.verts.new((x * MM, y * MM, z0 * MM)) for x, y in outline]
        f = bm.faces.new(vs)
        if f.normal.z < 0:
            f.normal_flip()
        ext = bmesh.ops.extrude_face_region(bm, geom=[f])
        top = [e for e in ext["geom"] if isinstance(e, bmesh.types.BMVert)]
        bmesh.ops.translate(bm, vec=(0, 0, (z1 - z0) * MM), verts=top)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
        obj = self._obj(label, me)
        if bevel > 0:
            md = obj.modifiers.new("둥근 모서리", "BEVEL")
            md.width = bevel * MM
            md.segments = seg
            md.limit_method = "ANGLE"
            md.angle_limit = math.radians(40)
        for p in me.polygons:
            p.use_smooth = False
        return self._link(obj, mat)


def bend(obj, deg):
    """앞(-y)에서 볼 때 양끝이 앞으로 오도록 휘게 함 (헤드레스트·등판 곡선)"""
    if not deg:
        return obj
    for p in obj.data.polygons:
        p.use_smooth = True
    sub = obj.modifiers.new("곡면 분할", "SUBSURF")
    sub.subdivision_type = "SIMPLE"
    sub.levels = sub.render_levels = 3
    md = obj.modifiers.new("휘기", "SIMPLE_DEFORM")
    md.deform_method = "BEND"
    md.deform_axis = "Z"
    md.angle = math.radians(-deg)
    return obj


def panel_xz(b, label, outline, loc, thick, mat, tilt=0.0, bend_deg=0.0, bevel=0.0):
    """정면(x-z)에서 본 윤곽으로 세운 판. outline: (x, z) mm, loc: 판 아래 기준점 (mm).
    두께는 앞(-y) 쪽으로, tilt 만큼 뒤로 기울고 bend_deg 만큼 양옆이 앞으로 휨"""
    obj = b.slab(label, outline, 0, thick, mat, bevel=bevel)
    obj.location = Vector(loc) * MM
    obj.rotation_euler = (math.pi / 2 - tilt, 0, 0)
    if bend_deg:
        sub = obj.modifiers.new("곡면 분할", "SUBSURF")
        sub.subdivision_type = "SIMPLE"
        sub.levels = sub.render_levels = 4
        md = obj.modifiers.new("휘기", "SIMPLE_DEFORM")
        md.deform_method = "BEND"
        md.deform_axis = "Y"
        md.angle = math.radians(bend_deg)
    return obj


def panel_grid(b, label, w_top, w_waist, w_bot, height, loc, thick, mat, tilt=0.0, curve=40.0, grow=0.0, rows=48, cols=28):
    """의자 등판용 곡면 판: 고른 사각 격자로 만들어 가운데 이음선 없이 매끄럽게 휜다.
    loc: 판 아래 가운데(mm). 양옆이 앞(-y)으로 curve(mm)만큼 나옴. 두께는 뒤(+y)로"""
    def half_w(t):
        if t < 0.3:
            wv = w_bot + (w_waist - w_bot) * (t / 0.3)
        else:
            u = (t - 0.3) / 0.7
            wv = w_waist + (w_top - w_waist) * math.sin(u * math.pi / 2)
        r = 1.0
        if t > 0.88:
            r = math.cos((t - 0.88) / 0.12 * math.pi / 2) ** 0.5 * 0.35 + 0.65
        return wv / 2 * r + grow
    hw_max = max(w_top, w_waist, w_bot) / 2 + grow
    H = height + 2 * grow
    me = bpy.data.meshes.new(label)
    bm = bmesh.new()
    grid = []
    for i in range(rows + 1):
        t = i / rows
        hw = half_w(t)
        row = []
        for j in range(cols + 1):
            x = -hw + 2 * hw * j / cols
            y = -curve * (x / hw_max) ** 2
            row.append(bm.verts.new((x * MM, y * MM, (t * H - grow) * MM)))
        grid.append(row)
    for i in range(rows):
        for j in range(cols):
            f = bm.faces.new((grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j]))
            f.smooth = True
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    obj = b._obj(label, me)
    for pg in me.polygons:
        pg.use_smooth = True
    sol = obj.modifiers.new("두께", "SOLIDIFY")
    sol.thickness = thick * MM
    sol.offset = 1.0 if me.polygons[0].normal.y > 0 else -1.0
    sol.use_even_offset = True
    obj.location = Vector(loc) * MM
    obj.rotation_euler = (-tilt, 0, 0)
    return b._link(obj, mat)


def back_outline(w_top, w_waist, w_bot, height, n=40, grow=0.0):
    """의자 등판 윤곽: 어깨가 넓고 허리(아래 30%)가 잘록, 위 모서리 둥금"""
    pts_r = []
    for i in range(n + 1):
        t = i / n
        if t < 0.3:
            wv = w_bot + (w_waist - w_bot) * (t / 0.3)
        else:
            u = (t - 0.3) / 0.7
            wv = w_waist + (w_top - w_waist) * math.sin(u * math.pi / 2)
        r = 1.0
        if t > 0.88:  # 위 모서리 둥글게
            r = math.cos((t - 0.88) / 0.12 * math.pi / 2) ** 0.5 * 0.35 + 0.65
        pts_r.append((wv / 2 * r + grow, t * height + (grow if t == 1 else 0) - (grow if t == 0 else 0)))
    right = pts_r
    left = [(-x, z) for x, z in reversed(pts_r)]
    return right + left


# ───────────── 1. 이케아 KIVIK 3인 소파, 그란/봄스타드 블랙 (805.195.26) ─────────────
# [치수] 227×95×83cm, 좌석 폭 180·깊이 60·높이 45cm, 팔걸이 폭 24cm (이케아 치수 그림)
# [사진] 낮고 넓은 상자형 팔걸이(윗모서리 둥글게), 두툼한 좌석 쿠션 2개(앞 가장자리 테두리 봉제선),
#        세로로 큰 등쿠션 2개(뒤로 기움, 세로 봉제선), 좌석 아래 몸판이 앞으로 보임, 짧은 검은 다리
# [추정] 팔걸이 높이 63cm(그림 비율), 다리 높이 3.5cm, 쿠션 두께
def kivik(b, w=2270, d=950, h=830):
    L = leather("KIVIK_그란 가죽 블랙", "#141414", 0.36)
    Lb = leather("KIVIK_봄스타드 코팅패브릭 블랙", "#121212", 0.5)
    legm = plain("KIVIK_다리 검은 플라스틱", "#0b0b0b", 0.6)
    W, D = w / 2, d / 2
    arm, arm_h, leg = 240, 630, 35
    seat_top, seat_d = 450, 600
    # 다리 4개 (팔걸이 아래 모서리)
    for sx in (-1, 1):
        for sy in (-1, 1):
            b.box("다리", (55, 55, leg), (sx * (W - 60), sy * (D - 60), leg / 2), legm, bevel=4)
    # 팔걸이 (윗면 앞뒤로 둥근 상자)
    for sx in (-1, 1):
        b.box("팔걸이", (arm, d, arm_h - leg), (sx * (W - arm / 2), 0, leg + (arm_h - leg) / 2), L, bevel=45, seg=6)
    inner = w - 2 * arm
    # 좌석 아래 몸판 (앞면이 보이는 받침)
    base_top = 280
    b.box("좌석 받침", (inner + 10, d - 40, base_top - leg - 10), (0, 10, leg + 10 + (base_top - leg - 10) / 2), Lb, bevel=25, seg=4)
    # 등판 (쿠션 뒤 낮은 몸판)
    back_t = 170
    b.box("등판", (inner + 10, back_t, 640 - leg), (0, D - back_t / 2, leg + (640 - leg) / 2), Lb, bevel=30, seg=4)
    # 좌석 쿠션 2개
    cw = inner / 2
    for i, sx in enumerate((-1, 1)):
        cx = sx * cw / 2
        b.box(f"좌석쿠션{i+1}", (cw - 8, seat_d + 40, seat_top - base_top), (cx, -D + (seat_d + 40) / 2 + 5, (seat_top + base_top) / 2),
              L, bevel=55, seg=6, subsurf=1)
        # 앞 테두리 봉제선 (살짝 튀어나온 가는 띠)
        b.box(f"좌석봉제선{i+1}", (cw - 70, 6, 6), (cx, -D + 4, seat_top - 30), L, bevel=2)
    # 등쿠션 2개: 뒤로 12° 기운 큰 쿠션 + 세로 봉제선
    bh = h - seat_top + 10
    tilt = math.radians(12)
    for i, sx in enumerate((-1, 1)):
        cx = sx * cw / 2
        cy = D - back_t - 95 + 30
        cz = seat_top + bh / 2 - 5
        b.box(f"등쿠션{i+1}", (cw - 10, 210, bh), (cx, cy, cz), L, bevel=60, seg=6, subsurf=1, rot=(-tilt, 0, 0))
        for k in (-1, 1):
            sxl = cx + k * cw * 0.18
            b.box(f"등봉제선{i+1}", (5, 6, bh - 120), (sxl, cy - 104 * math.cos(tilt) + 0, cz + 104 * math.sin(tilt) - 20),
                  L, bevel=2, rot=(-tilt, 0, 0))


# ───────────── 2. 이케아 STOCKHOLM 커피테이블 180×59, 호두나무 무늬목 (903.530.78) ─────────────
# [치수] 180×59×40cm  [사진] 끝이 살짝 뾰족한 타원 상판(얇은 옆면), 원형 단면에 아래로 가늘어지는 다리 4개가
#        바깥쪽으로 벌어짐, 다리 사이 낮은 위치의 등나무 엮음 선반 + 금색 금속 테
# [추정] 상판 두께 22mm, 다리 굵기 42→30mm, 벌어진 각도, 선반 높이 28cm
def stockholm(b, w=1800, d=590, h=400):
    top = wood("STOCKHOLM_호두나무 무늬목", "#7a5137", "#4a2e1d", 0.4, stretch=(1, 30, 1))
    legw = wood("STOCKHOLM_원목 호두나무 다리", "#6d4730", "#43291a", 0.45, stretch=(30, 1, 1))
    gold = plain("STOCKHOLM_금색 금속 테", "#b49152", 0.35, metal=1.0)
    rat = rattan("STOCKHOLM_등나무 선반")
    a, bb = w / 2, d / 2
    n = 1.75  # 타원보다 끝이 조금 뾰족
    pts = []
    for i in range(160):
        t = 2 * math.pi * i / 160
        c, s = math.cos(t), math.sin(t)
        x = a * math.copysign(abs(c) ** (2 / n), c)
        y = bb * math.copysign(abs(s) ** (2 / 2.2), s)
        pts.append((x, y))
    th = 22
    b.slab("상판", pts, h - th, h, top, bevel=5)
    # 다리: 상판 아래 (±410, ±200) 에서 바닥 (±520, ±235) 으로
    for sx in (-1, 1):
        for sy in (-1, 1):
            b.rod("다리", (sx * 520, sy * 232, 0), (sx * 405, sy * 198, h - th), 30, legw, dia1=42)
    # 선반: 다리 안쪽, 높이 280
    sh = 280
    sl, sw = 760, 380
    b.box("선반 등나무", (sl, sw, 8), (0, 0, sh - 4), rat)
    for sy in (-1, 1):
        b.rod("선반 테", (-sl / 2 - 40, sy * sw / 2, sh - 2), (sl / 2 + 40, sy * sw / 2, sh - 2), 12, gold)
    for sx in (-1, 1):
        b.rod("선반 테", (sx * sl / 2, -sw / 2 - 20, sh - 2), (sx * sl / 2, sw / 2 + 20, sh - 2), 12, gold)
    # 선반 테를 다리에 잇는 짧은 봉
    for sx in (-1, 1):
        for sy in (-1, 1):
            b.rod("선반 연결", (sx * (sl / 2 + 40), sy * sw / 2, sh - 2), (sx * 457, sy * 215, sh - 2), 10, gold)


# ───────────── 3. 일룸 엘렌트 거실장 2000폭 (도어, 다리형), SP(화이트) ─────────────
# [치수] 2000×411×517 (공유 도면 값)  [사진] 손잡이 없는 도어 4짝(가운데 기준 양옆으로 열림), 왼쪽 두 번째 도어는
#        유리 도어(안에 선반), 도어 아래쪽 틈으로 잡아 엶, 약 16cm 철제 원형 다리 (판매 페이지 설명)
# [추정] 다리 6개(앞 3·뒤 3)와 굵기 22mm, 다리 색(흰색), 유리 색(반투명 화이트), 판 두께 18mm
def elent(b, w=2000, d=411, h=517):
    body = plain("ELENT_SP 화이트", "#f3f2ee", 0.45)
    door = plain("ELENT_도어 SP 화이트", "#f5f4f0", 0.4)
    glass = plain("ELENT_유리 도어", "#e8ece9", 0.12, alpha=0.55)
    legm = plain("ELENT_철제 다리 화이트", "#ecebe7", 0.35, metal=0.6)
    inner = plain("ELENT_내부", "#e6e4df", 0.6)
    W, D = w / 2, d / 2
    leg_h = 160
    bh = h - leg_h
    t = 18
    for x in (-W + 120, 0, W - 120):
        for y in (-D + 60, D - 60):
            b.cyl("다리", 22, 0, leg_h, (x, y), legm)
    z0 = leg_h
    b.box("윗판", (w, d, t), (0, 0, z0 + bh - t / 2), body, bevel=1.5, seg=2)
    b.box("바닥판", (w, d - 20, t), (0, 10, z0 + t / 2), body, bevel=1.5, seg=2)
    for sx in (-1, 1):
        b.box("옆판", (t, d, bh), (sx * (W - t / 2), 0, z0 + bh / 2), body, bevel=1.5, seg=2)
    b.box("뒤판", (w - 2 * t, 6, bh - 2 * t), (0, D - 10, z0 + bh / 2), inner)
    b.box("가운데 칸막이", (t, d - 30, bh - 2 * t), (0, 0, z0 + bh / 2), body)
    # 도어 4짝: 윗판 아래부터, 아래쪽은 손가락 들어갈 틈 15mm
    gap = 3
    dw = (w - 2 * t) / 4
    dz0 = z0 + 15
    dz1 = z0 + bh - t - 2
    for i in range(4):
        x = -W + t + dw * i + dw / 2
        if i == 1:
            fr = 55
            b.box("유리도어 테 위", (dw - gap, 18, fr), (x, -D + 9, dz1 - fr / 2), door, bevel=1)
            b.box("유리도어 테 아래", (dw - gap, 18, fr), (x, -D + 9, dz0 + fr / 2), door, bevel=1)
            for k in (-1, 1):
                b.box("유리도어 테 옆", (fr, 18, dz1 - dz0), (x + k * (dw - gap - fr) / 2, -D + 9, (dz0 + dz1) / 2), door, bevel=1)
            b.box("유리", (dw - gap - 2 * fr + 4, 5, dz1 - dz0 - 2 * fr + 4), (x, -D + 9, (dz0 + dz1) / 2), glass)
            b.box("유리칸 선반", (dw - 30, d - 60, 15), (x, 0, (dz0 + dz1) / 2), inner)
        else:
            b.box("도어", (dw - gap, 18, dz1 - dz0), (x, -D + 9, (dz0 + dz1) / 2), door, bevel=1.2, seg=2)


# ───────────── 4. 삼성 Neo QLED QNF95 75" (KQ75QNF95AFXKR, 스탠드형) ─────────────
# [치수] 공유 도면: 1670×301×1017, 패널 1670×957  [추정] 패널 두께 28mm, 테두리 6mm, 가운데 받침대 모양
#        (구매 메일이 없어 공유 도면 이름을 따름)
def tv_qnf95(b, w=1670, d=301, h=1017):
    frame = plain("TV_테두리 메탈 블랙", "#1d1e20", 0.3, metal=0.7)
    back = plain("TV_뒷면", "#232425", 0.5)
    scr = plain("TV_화면", "#050607", 0.06, coat=1.0)
    stand = plain("TV_스탠드", "#2a2b2d", 0.35, metal=0.8)
    W, D = w / 2, d / 2
    ph = 957
    pz0 = h - ph
    py = -D + 85
    pt = 28
    b.box("받침판", (417, d, 18), (0, 0, 9), stand, bevel=6, seg=4)
    b.box("목", (110, 40, pz0 + 220 - 18), (0, py + 70, 18 + (pz0 + 220 - 18) / 2), stand, bevel=6)
    b.box("패널", (w, pt, ph), (0, py + pt / 2, pz0 + ph / 2), back, bevel=3)
    b.box("테두리", (w, 4, ph), (0, py - 1, pz0 + ph / 2), frame, bevel=1.5)
    b.box("화면", (w - 12, 2, ph - 12), (0, py - 3.5, pz0 + ph / 2), scr)
    b.box("뒷면 함체", (w - 300, 20, ph - 300), (0, py + pt + 10, pz0 + ph / 2 - 40), back, bevel=8)


# ───────────── 5. 이케아 KALLAX 4×3 + 하부프레임, 화이트 (294.758.18) + DRÖNA 4개 ─────────────
# [치수] 147×39×129cm, 선반장 147×112cm, 하부프레임 146×39×18cm(흰 철제), 드뢰나 33×38×33cm 흰색 4개
# [사진] 두꺼운 바깥 판·얇은 칸막이, 모서리 살짝 둥금, 하부프레임은 가는 철제 테와 다리
# [사진] 사용자 사진(작은방1): 하부프레임은 흰 테 + 네 모서리 사각 다리. 창 쪽에서 1·2번째 칸 아래 줄과
#        문 쪽 끝(4번째) 가운데 줄에 드뢰나, 네 번째 드뢰나는 창 쪽 끝 선반장 위 (로컬 -x 가 창 쪽)
# [추정] 바깥 판 38mm, 칸막이 16mm
def kallax(b, w=1470, d=390, h=1290):
    white = plain("KALLAX_화이트", "#f4f4f1", 0.5)
    frame = plain("KALLAX_하부프레임 흰 철제", "#efefec", 0.35, metal=0.5)
    drona = fabric("DRONA_흰 수납함", "#efeee9", 0.92, scale=900, strength=0.15)
    hole = plain("DRONA_손잡이 구멍 안쪽", "#cfcdc7", 0.9)
    W, D = w / 2, d / 2
    fh = 180
    unit_h = h - fh + 10
    z0 = fh - 10
    t, ti = 38, 16
    # 하부프레임: 둘레 테 + 다리 6개
    tube = 20
    b.box("하부프레임 앞 테", (w - 20, tube, tube), (0, -D + 15, fh - 10 - tube / 2), frame, bevel=2)
    b.box("하부프레임 뒤 테", (w - 20, tube, tube), (0, D - 15, fh - 10 - tube / 2), frame, bevel=2)
    for x in (-W + 20, W - 20):
        b.box("하부프레임 옆 테", (tube, d - 30, tube), (x, 0, fh - 10 - tube / 2), frame, bevel=2)
        for y in (-D + 20, D - 20):
            b.box("하부프레임 다리", (35, 35, fh - 10), (x, y, (fh - 10) / 2), frame, bevel=2)
    # 선반장
    b.box("윗판", (w, d, t), (0, 0, z0 + unit_h - t / 2), white, bevel=3)
    b.box("바닥판", (w, d, t), (0, 0, z0 + t / 2), white, bevel=3)
    for sx in (-1, 1):
        b.box("옆판", (t, d, unit_h - 2 * t), (sx * (W - t / 2), 0, z0 + unit_h / 2), white, bevel=3)
    cols, rows = 4, 3
    cw = (w - 2 * t - (cols - 1) * ti) / cols
    ch = (unit_h - 2 * t - (rows - 1) * ti) / rows
    for i in range(1, cols):
        x = -W + t + i * cw + (i - 0.5) * ti
        b.box("세로 칸막이", (ti, d - 2, unit_h - 2 * t), (x, 0, z0 + unit_h / 2), white, bevel=1)
    for j in range(1, rows):
        z = z0 + t + j * ch + (j - 0.5) * ti
        b.box("가로 선반", (w - 2 * t, d - 2, ti), (0, 0, z), white, bevel=1)
    b.box("뒷면", (w - 2 * t, 3, unit_h - 2 * t), (0, D - 1.5, z0 + unit_h / 2), white)
    # 드뢰나 4개 (사진 기준 칸): (열, 줄) 0부터, 열 0 = 창 쪽(-x), 줄 0 = 맨 아래
    def drona_box(x, zb, y0):
        b.box("드뢰나", (330, 380, 330), (x, y0 + 190, zb + 165), drona, bevel=8, seg=3)
        b.box("드뢰나 접힌 윗단", (334, 8, 75), (x, y0 - 2, zb + 330 - 40), drona, bevel=3)
        b.box("드뢰나 봉제선", (320, 2, 3), (x, y0 - 6.5, zb + 330 - 78), hole)
    for col, row in ((0, 0), (1, 0), (3, 1)):
        x = -W + t + col * (cw + ti) + cw / 2
        zb = z0 + t + row * (ch + ti) + 2
        drona_box(x, zb, -D + 4)
    drona_box(-W + 200, z0 + unit_h, -D + 5)


# ───────────── 6. 이케아 UTESPELARE 게이밍 책상 160×80, 애쉬 무늬/그레이 (905.715.33) ─────────────
# [치수] 160×80cm, 높이 68~78cm  [사진] 밝은 애쉬 무늬 상판, 뒤쪽 긴 구멍 금속망(PC 통풍), 양옆 회색 A자 다리
#        (위는 좁고 아래로 벌어짐, 가로대 1개), 상판 아래 가로 사다리 프레임, 뒤쪽 아래 케이블 그물
# [추정] 상판 두께 25mm, 금속망 폭 140mm, 다리 사각 파이프 40mm, 높이는 공유 도면 75cm
def utespelare(b, w=1600, d=800, h=750):
    top = wood("UTESPELARE_애쉬 무늬 상판", "#dccbad", "#c2ad8a", 0.5, stretch=(1, 22, 1), scale=2.5, coat=0.0)
    grey = plain("UTESPELARE_연회색 철제", "#d6d8d9", 0.4, metal=0.3)
    net = mesh_pattern("UTESPELARE_뒤 금속망", "#cdd0d2", hole=0.5, scale=250, metal=0.3)
    cable = mesh_pattern("UTESPELARE_케이블 그물", "#2a2a2a", hole=0.7, scale=60)
    W, D = w / 2, d / 2
    tt = 25
    mesh_w = 140
    b.box("상판", (w, d - mesh_w, tt), (0, -mesh_w / 2, h - tt / 2), top, bevel=2, seg=2)
    b.box("금속망", (w - 40, mesh_w, 3), (0, D - mesh_w / 2, h - 3), net)
    b.box("금속망 테", (w, 20, tt - 3), (0, D - 10, h - tt / 2 - 1.5), grey, bevel=1)
    for sx in (-1, 1):
        b.box("금속망 테 옆", (20, mesh_w, tt - 3), (sx * (W - 10), D - mesh_w / 2, h - tt / 2 - 1.5), grey, bevel=1)
    # A자 다리
    p = 40
    for sx in (-1, 1):
        x = sx * (W - 110)
        ztop = h - tt
        b.box("옆 상부 레일", (p, d - 120, 50), (x, 0, ztop - 25), grey, bevel=2)
        b.rod("다리 앞", (x, -D + 60, 0), (x, -150, ztop - 50), p, grey, square=True)
        b.rod("다리 뒤", (x, D - 60, 0), (x, 150, ztop - 50), p, grey, square=True)
        b.box("가로대", (p * 0.8, d - 180, 30), (x, 0, 170), grey, bevel=2)
        for y in (-D + 60, D - 60):
            b.cyl("발 마개", 36, 0, 12, (x, y), plain("UTESPELARE_발 마개", "#3a3a3a", 0.7))
    b.box("사다리 프레임 앞", (w - 220, 30, 40), (0, -D + 150, h - tt - 20), grey, bevel=2)
    b.box("사다리 프레임 뒤", (w - 220, 30, 40), (0, D - 180, h - tt - 20), grey, bevel=2)
    b.box("케이블 그물", (w - 260, 3, 160), (0, D - 200, h - tt - 120), cable, rot=(math.radians(25), 0, 0))


# ───────────── 7. 리바트하움 뉴 테크닉 의자 싱글헤드형, 블랙쉘 다크그레이 ─────────────
# [치수] 665~705 × 565~625 × 1210~1290 (쿠팡 주문 메일), 공유 도면 705×625×1290
# [사진] 사용자 사진(작은방1): 검은 메쉬 등판(허리 받침 곡선), 따로 선 기둥 위 휘어진 검은 헤드레스트,
#        검은 패브릭 좌판, 넓은 패드의 높낮이 팔걸이, 검은 5발 받침 + 바퀴 (판매처 사진도 같은 모양)
# [추정] 좌판 높이 480mm, 등판 기울기 10°, 세부 곡률
BACK_BEND = -50


def technic(b, w=705, d=625, h=1290):
    blk = plain("TECHNIC_블랙 플라스틱", "#151617", 0.45)
    meshm = mesh_pattern("TECHNIC_등판 메쉬 블랙", "#1c1d1f", hole=0.3, scale=420)
    seat = fabric("TECHNIC_좌판 패브릭 블랙", "#1b1c1e", 0.9, scale=700, strength=0.3)
    pad = leather("TECHNIC_헤드레스트·팔걸이 패드", "#18191a", 0.5)
    chrome = plain("TECHNIC_가스실린더", "#202122", 0.25, metal=0.9)
    W, D = w / 2, d / 2
    # 5발 받침 + 바퀴
    r = 330
    for i in range(5):
        a = math.radians(90 + i * 72)
        tip = (r * math.cos(a), r * math.sin(a))
        b.rod("받침 다리", (0, 0, 95), (tip[0], tip[1], 75), 38, blk, square=True)
        b.cyl("바퀴", 60, 5, 65, tip, blk)
    b.cyl("받침 허브", 70, 70, 130, (0, 0), blk)
    sh = 480
    b.cyl("가스실린더", 50, 120, sh - 90, (0, 0), chrome)
    b.box("좌판 기구", (240, 260, 50), (0, 20, sh - 85), blk, bevel=8)
    # 좌판: 앞이 둥글게 내려가는 쿠션
    b.box("좌판 받침", (500, 490, 30), (0, -10, sh - 55), blk, bevel=15, seg=4)
    b.box("좌판", (490, 480, 60), (0, -15, sh - 25), seat, bevel=28, seg=6, subsurf=1)
    # 등판: 아래 허리 프레임 → 위 어깨, 뒤로 10° 기움
    tilt = math.radians(10)
    by = D - 120
    b.box("등판 연결대", (70, 220, 40), (0, by - 40, sh - 60), blk, bevel=6)
    b.rod("등판 기둥", (0, by + 40, sh - 60), (0, by + 75, sh + 160), 60, blk, square=True)
    z0, z1 = sh + 110, h - 160
    bh_ = z1 - z0
    # 등판: 검은 테(뒤) + 검은 메쉬(앞), 한 장으로 휘어진 판
    panel_grid(b, "등판 테", 460, 380, 420, bh_, (0, by + 30, z0), 22, blk, tilt=tilt, curve=45, grow=16)
    panel_grid(b, "등판 메쉬", 460, 380, 420, bh_, (0, by + 4, z0), 4, meshm, tilt=tilt, curve=45)
    lum = b.box("요추 받침", (340, 36, 70), (0, by - 25, z0 + 130), blk, bevel=15, seg=4, rot=(-tilt, 0, 0))
    bend(lum, 30)
    # 헤드레스트
    hz = h - 75
    hoff = (hz - z0) * math.tan(tilt)
    b.rod("헤드 기둥", (0, by + 40 + (z1 - z0) * math.tan(tilt), z1 - 40), (0, by + hoff + 30, hz - 40), 30, blk, square=True)
    hr = b.box("헤드레스트", (300, 60, 130), (0, by + hoff - 5, hz), pad, bevel=22, seg=5, rot=(-tilt - 0.1, 0, 0))
    bend(hr, 35)
    # 팔걸이
    for sx in (-1, 1):
        x = sx * (W - 40)
        b.box("팔걸이 연결", (40, 70, 25), (sx * 270, 40, sh - 70), blk, bevel=4)
        b.rod("팔걸이 기둥", (sx * 300, 40, sh - 70), (x, 30, sh + 190), 45, blk, square=True)
        b.box("팔걸이 패드", (100, 260, 32), (x, 0, sh + 205), pad, bevel=14, seg=4)


# ───────────── 8. 한샘 포엠 호텔침대 킹, 하부서랍 포함, A형 내추럴오크 ─────────────
# [치수] 1646×2147×912 (오늘의집 판매 페이지)  [사진] 두꺼운 평판 헤드보드(윗면에 액자를 올릴 만큼 깊음),
#        매트리스를 올리는 낮은 상자형 받침, 받침 옆면 서랍, 밝은 오크 무늬
# [추정] 헤드보드 깊이 140mm, 받침 높이 245mm(앱 값), 서랍이 있는 쪽(앱과 같은 로컬 오른쪽), 서랍 크기
def poem_bed(b, w=1650, d=2147, h=912):
    oak = wood("POEM_내추럴오크", "#cfa477", "#a97a4d", 0.5, stretch=(1, 26, 1), scale=2.8, coat=0.05)
    oakv = wood("POEM_내추럴오크 세로결", "#cfa477", "#a97a4d", 0.5, stretch=(26, 1, 1), scale=2.8, coat=0.05)
    dark = plain("POEM_받침 안쪽", "#3b3027", 0.8)
    W, D = w / 2, d / 2
    hb = 140
    base = 245
    # 헤드보드 (뒤 = +y)
    b.box("헤드보드", (w, hb, h), (0, D - hb / 2, h / 2), oakv, bevel=3, seg=2)
    b.box("헤드보드 홈", (w + 1, hb + 1, 6), (0, D - hb / 2, h - 70), dark)
    # 받침 상자
    bd = d - hb
    yc = -D + bd / 2
    b.box("받침 앞판", (w, 25, base - 15), (0, -D + 12.5, 15 + (base - 15) / 2), oak, bevel=2)
    b.box("받침 옆판 왼쪽", (25, bd, base - 15), (-W + 12.5, yc, 15 + (base - 15) / 2), oak, bevel=2)
    b.box("받침 옆판 오른쪽", (25, bd, base - 15), (W - 12.5, yc, 15 + (base - 15) / 2), oak, bevel=2)
    b.box("깔판", (w - 50, bd - 25, 25), (0, yc + 12, base - 12.5), oak)
    b.box("바닥 받침", (w - 120, bd - 120, 15), (0, yc, 7.5), dark)
    # 서랍 2개 (오른쪽 옆면)
    dl = (bd - 140) / 2
    for i in range(2):
        y = -D + 60 + dl * i + dl / 2
        b.box(f"서랍{i+1}", (20, dl - 12, 175), (W + 2, y, 40 + 175 / 2), oak, bevel=2)
        b.box(f"서랍{i+1} 손잡이 홈", (6, 180, 14), (W + 12, y, 40 + 175 - 18), dark, bevel=3)


# ───────────── 9. 지누스 얼티마 하이브리드 스프링 매트리스 30cm, K ─────────────
# [치수] 165×200×30cm (사용자 메일)  [추정] 흰 니트 윗면 + 회색 옆 띠 (사진 미확인)
def ultima_mattress(b, w=1650, d=2000, h=300):
    top = fabric("ULTIMA_흰 니트 윗면", "#f2f0eb", 0.95, scale=500, strength=0.35)
    side = fabric("ULTIMA_회색 옆 띠", "#9a9b9d", 0.95, scale=700, strength=0.3)
    b.box("본체", (w, d, h - 60), (0, 0, (h - 60) / 2), side, bevel=25, seg=4)
    b.box("윗면 패드", (w - 4, d - 4, 70), (0, 0, h - 35), top, bevel=30, seg=5, subsurf=1)
    # 퀼팅 느낌의 얕은 줄
    for i in range(1, 6):
        y = -d / 2 + d * i / 6
        b.box("퀼팅선", (w - 120, 6, 3), (0, y, h + 0.5), plain("ULTIMA_퀼팅선", "#dedbd4", 0.95))


# ───────────── 삼성 가전 (2026-11-30 주문 메일: 사용자가 정리한 구매 내역) ─────────────
def disc_y(b, label, dia, y0, y1, x, z, mat, dia2=None, seg=48):
    """앞(-y)을 향한 원판·원통 (mm). y0~y1 두께, 중심 (x, z)"""
    me = bpy.data.meshes.new(label)
    bm = bmesh.new()
    r1, r2 = dia / 2 * MM, (dia2 or dia) / 2 * MM
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r1, radius2=r2, depth=(y1 - y0) * MM)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "X"))
    bmesh.ops.translate(bm, verts=bm.verts, vec=(x * MM, (y0 + y1) / 2 * MM, z * MM))
    for f in bm.faces:
        f.smooth = len(f.verts) == 4
    bm.to_mesh(me)
    bm.free()
    return b._link(b._obj(label, me), mat)


# [치수] 912×1853×697 (모델 RM70F63R2W 판매 페이지) [메일] 4도어 키친핏 Max 640L, 클린 화이트
# [추정] 위 양문 1060mm·아래 서랍문 2짝, 문 사이 4mm 틈, 문 윗면 손잡이 홈, 뒤 몸통 색
def fridge_kitchenfit(b, w=912, d=697, h=1853):
    door = plain("RM70F_클린화이트 도어", "#f1f0ec", 0.22, coat=0.6)
    body = plain("RM70F_몸통", "#d9d9d6", 0.5, metal=0.2)
    gap = plain("RM70F_문 틈", "#2a2a2a", 0.8)
    W, D = w / 2, d / 2
    dt = 40
    b.box("몸통", (w - 8, d - dt, h - 10), (0, dt / 2, (h - 10) / 2 + 5), body, bevel=6)
    b.box("다리 덮개", (w - 40, 30, 60), (0, -D + dt + 20, 30), gap, bevel=4)
    upper_h = 1060
    lower_h = h - upper_h - 70 - 12
    z_low0 = 70
    for sx in (-1, 1):
        x = sx * (W / 2)
        # 아래 서랍형 도어
        b.box("아래 도어", (W - 4, dt, lower_h), (x, -D + dt / 2, z_low0 + lower_h / 2), door, bevel=3, seg=2)
        # 위 양문
        zu = z_low0 + lower_h + 12
        b.box("위 도어", (W - 4, dt, upper_h), (x, -D + dt / 2, zu + upper_h / 2), door, bevel=3, seg=2)
        # 손잡이 홈 (문 윗면·아랫면 안쪽 가장자리)
        b.box("위 손잡이 홈", (W - 60, 14, 10), (x, -D + 12, zu - 2), gap, bevel=2)
        b.box("아래 손잡이 홈", (W - 60, 14, 10), (x, -D + 12, z_low0 + lower_h + 2), gap, bevel=2)
    b.box("가운데 틈", (4, dt + 2, h - 75), (0, -D + dt / 2, 70 + (h - 75) / 2), gap)
    b.box("상하 틈", (w - 4, dt + 2, 10), (0, -D + dt / 2, z_low0 + lower_h + 6), gap)


# [치수] 686×1110×875 (같은 계열 WD90F25 사양표, 추정) [메일] 콤보 25/20kg, 실버스틸, 수납함 포함
# [추정] 아래 수납함 높이 포함 여부, 7인치 화면 위치(위 조작부 가운데), 문 지름
def washer_combo(b, w=686, d=875, h=1110):
    steel = plain("WD90H_실버스틸", "#a9adb0", 0.32, metal=0.85)
    dark = plain("WD90H_다크 유리", "#15191c", 0.35)
    trim = plain("WD90H_도어 테 크롬", "#c8ccce", 0.2, metal=1.0)
    screen = plain("WD90H_스마트 스크린", "#0d0f12", 0.15, coat=1.0)
    blackp = plain("WD90H_검은 패킹", "#121212", 0.7)
    W, D = w / 2, d / 2
    base = 180  # 수납함
    b.box("수납함", (w - 6, d - 20, base - 6), (0, 10, base / 2), steel, bevel=4)
    b.box("수납함 틈", (w - 4, 4, 4), (0, -D + 10, base), blackp)
    b.box("본체", (w, d - 10, h - base), (0, 5, base + (h - base) / 2), steel, bevel=8, seg=3)
    b.box("앞판", (w - 6, 12, h - base - 4), (0, -D + 6, base + (h - base) / 2), steel, bevel=6, seg=3)
    zc = base + (h - base) * 0.44
    disc_y(b, "도어 테", 560, -D - 34, -D, 0, zc, trim, dia2=540)
    disc_y(b, "도어 유리", 470, -D - 40, -D - 30, 0, zc, dark)
    disc_y(b, "패킹", 500, -D - 31, -D - 3, 0, zc, blackp)
    # 위 조작부: 7인치 화면 + 세제함
    zt = h - 90
    b.box("조작부", (w - 20, 10, 130), (0, -D - 2, zt), steel, bevel=4)
    b.box("스마트 스크린", (170, 6, 100), (60, -D - 8, zt), screen, bevel=6, seg=3)
    b.box("세제함", (200, 6, 90), (-W + 130, -D - 8, zt), steel, bevel=4)
    b.box("세제함 손잡이", (150, 8, 10), (-W + 130, -D - 12, zt - 38), blackp, bevel=2)


# [메일] 냉·온·정수, 필터 1SET  [추정] 크기 170×500×480, 흰 몸통·은색 출수구 (사진 미확인)
def water_purifier(b, w=170, d=480, h=500):
    white = plain("RWP70F_화이트", "#f3f2ee", 0.3, coat=0.4)
    silver = plain("RWP70F_출수구", "#c4c7c9", 0.25, metal=0.9)
    grey = plain("RWP70F_물받이", "#8a8d90", 0.4, metal=0.5)
    D = d / 2
    b.box("본체", (w, d, h), (0, 0, h / 2), white, bevel=18, seg=4)
    b.box("출수 헤드", (60, 90, 40), (0, -D - 30, h - 120), white, bevel=12, seg=3)
    b.cyl("출수구", 16, h - 160, h - 140, (0, -D - 50), silver)
    b.box("물받이", (120, 110, 14), (0, -D - 30, 7), grey, bevel=5)
    b.box("버튼 패널", (110, 4, 50), (0, -D - 2, h - 60), plain("RWP70F_버튼", "#d8d8d5", 0.3), bevel=6)


# [메일] 3구, 글램 화이트  [추정] 상판 590×520, 화구 크기와 배치 (아일랜드 상판에 매립)
def induction(b, w=590, d=520, h=8):
    glass = plain("NZ63_글램화이트 유리", "#ecebe7", 0.12, coat=1.0)
    ring = plain("NZ63_화구 선", "#9c9a96", 0.3)
    b.box("유리 상판", (w, d, h), (0, 0, h / 2), glass, bevel=2)
    for (x, y, dia) in ((-150, 80, 230), (150, 80, 180), (0, -120, 200)):
        b.cyl("화구", dia, h, h + 0.6, (x, y), ring)
        b.cyl("화구 안", dia - 10, h + 0.6, h + 1.0, (x, y), glass)
    b.box("터치 표시", (160, 30, 0.8), (0, -d / 2 + 30, h + 0.4), ring)


# [메일] AI 스팀, 자동 급배수  [추정] 청정스테이션 420×470×580, 로봇 지름 360 (사진 미확인)
def robot_vacuum(b, w=420, d=470, h=580):
    st = plain("VR70F_스테이션 화이트", "#efeeea", 0.35, coat=0.3)
    dark = plain("VR70F_로봇 상판", "#2a2c2e", 0.3, coat=0.6)
    D = d / 2
    b.box("스테이션", (w, d - 120, h), (0, 60, h / 2), st, bevel=20, seg=4)
    b.box("경사판", (w - 20, 160, 20), (0, -D + 100, 10), st, bevel=6)
    ry = -D + 40
    b.cyl("로봇", 360, 15, 115, (0, ry), st)
    b.cyl("로봇 윗면", 300, 115, 119, (0, ry), dark)
    b.cyl("라이다", 80, 119, 140, (0, ry + 80), dark)


# [치수] 912×1786×716 (판매 사이트 사양) [사양] 양문형 623L, 젠틀블랙 메탈, 얼음정수기·디스펜서, 오토오픈도어
# [추정] 디스펜서 위치(왼쪽 냉동실 문 가슴 높이), 문 비율(냉동 45%), 손잡이 없는 평면 도어
def fridge_side_by_side(b, w=912, d=716, h=1786):
    door = plain("RS80F_젠틀블랙 도어", "#2b2c2e", 0.35, metal=0.55, coat=0.3)
    body = plain("RS80F_몸통", "#3a3b3d", 0.5, metal=0.3)
    gap = plain("RS80F_문 틈", "#0c0c0c", 0.8)
    disp = plain("RS80F_디스펜서 홈", "#161718", 0.4, metal=0.4)
    tray = plain("RS80F_물받이", "#5a5c5e", 0.3, metal=0.8)
    W, D = w / 2, d / 2
    dt = 50
    b.box("몸통", (w - 8, d - dt, h - 10), (0, dt / 2, (h - 10) / 2 + 5), body, bevel=6)
    b.box("다리 덮개", (w - 40, 30, 60), (0, -D + dt + 20, 30), gap, bevel=4)
    split = -W + w * 0.45  # 왼쪽 냉동, 오른쪽 냉장
    zl, zh = 70, h
    b.box("냉동실 도어", (split + W - 3, dt, zh - zl), ((split - W) / 2 - 1.5, -D + dt / 2, (zl + zh) / 2), door, bevel=4, seg=2)
    b.box("냉장실 도어", (W - split - 3, dt, zh - zl), ((split + W) / 2 + 1.5, -D + dt / 2, (zl + zh) / 2), door, bevel=4, seg=2)
    b.box("가운데 틈", (4, dt + 2, zh - zl), (split, -D + dt / 2, (zl + zh) / 2), gap)
    # 얼음·물 디스펜서 (냉동실 문, 가슴 높이)
    xd = (split - W) / 2
    b.box("디스펜서 홈", (240, 30, 360), (xd, -D + 12, 1080), disp, bevel=20, seg=3)
    b.box("물받이", (200, 40, 12), (xd, -D + 10, 910), tray, bevel=4)
    b.box("디스펜서 레버", (90, 25, 140), (xd, -D + 22, 1130), tray, bevel=8)
    b.box("조작 패널", (200, 4, 40), (xd, -D - 1, 1300), plain("RS80F_표시창", "#0a0a0a", 0.2, coat=1.0), bevel=3)


MODELS = {
    "sofa-kivik": kivik,
    "table-stockholm": stockholm,
    "tv-stand": elent,
    "tv-qnf95-75": tv_qnf95,
    "kallax-4x3": kallax,
    "desk-utespelare": utespelare,
    "chair-livart-technic": technic,
    "bed-poem-king": poem_bed,
    "mattress-king": ultima_mattress,
    "fridge-rm70f63r2w": fridge_kitchenfit,
    "fridge-rs80f64j3f": fridge_side_by_side,
    "washer-wd90h25": washer_combo,
    "purifier-rwp70f15": water_purifier,
    "induction-nz63db607": induction,
    "robot-vr70f00": robot_vacuum,
}


def build_library(furniture, parent_col):
    """가구마다 컬렉션을 만들고 모델을 채운다. 반환: {이름: 컬렉션}"""
    out = {}
    for f in furniture:
        col = bpy.data.collections.new(f"모델_{f['name']}")
        parent_col.children.link(col)
        b = Builder(f["presetKey"], col)
        MODELS[f["presetKey"]](b, f["w"], f["d"], f["h"])
        out[f["name"]] = col
    return out
