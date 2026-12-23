"""블렌더 가구·가전 모델을 웹 고화질 보기용 GLB로 내보냄.
실행: blender -b -P export_glb.py -- furniture-exact.json appliances.json 출력폴더
- 사이트 프리셋 키 이름으로 저장 (public/models/<key>.glb)
- 절차적 질감(나뭇결 노이즈 등)은 glTF에 못 담으므로 평균 색으로 바꿈, 범프·알파 구멍 제거
- 앞 = Blender -Y → glTF +Z, 단위 m, 바닥 가운데가 원점
"""
import bpy, sys, os, json, importlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import furniture_models as fm

argv = sys.argv[sys.argv.index("--") + 1:]
furn = json.load(open(argv[0], encoding="utf-8")) + json.load(open(argv[1], encoding="utf-8"))
out = argv[2]
# 블렌더 모델 키 → 사이트 프리셋 키
SITE_KEY = {"washer-wd90h25": "washer-combo-wd90h25", "robot-vr70f00": "robot-steam-ultra"}
SITE_DIMS = {"robot-steam-ultra": (444, 510, 520)}


def flatten_materials():
    for m in bpy.data.materials:
        if not m.use_nodes:
            continue
        nt = m.node_tree
        b = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not b:
            continue
        bc = b.inputs["Base Color"]
        if bc.is_linked:
            src = bc.links[0].from_node
            if src.type == "VALTORGB":
                els = src.color_ramp.elements
                col = [sum(e.color[i] for e in els) / len(els) for i in range(4)]
            else:
                col = list(m.diffuse_color)
            for l in list(bc.links):
                nt.links.remove(l)
            bc.default_value = col[:3] + [1.0]
        for key in ("Normal", "Alpha", "Roughness", "Coat Normal"):
            if key in b.inputs:
                for l in list(b.inputs[key].links):
                    nt.links.remove(l)
        if "Alpha" in b.inputs:
            b.inputs["Alpha"].default_value = 1.0
        m.blend_method = "OPAQUE"


done = []
for f in furn:
    key = f["presetKey"]
    site = SITE_KEY.get(key, key)
    if site in [d[0] for d in done] or key not in fm.MODELS:
        continue
    bpy.ops.wm.read_factory_settings(use_empty=True)
    importlib.reload(fm)
    col = bpy.data.collections.new(site)
    bpy.context.scene.collection.children.link(col)
    w, d, h = SITE_DIMS.get(site, (f["w"], f["d"], f["h"]))
    b = fm.Builder(key, col)
    fm.MODELS[key](b, w, d, h)
    flatten_materials()
    # 웹용으로 면 수 줄이기: 면이 많은 부품만 줄임 (모양 유지)
    deps = bpy.context.evaluated_depsgraph_get()
    for o in col.objects:
        if o.type != "MESH":
            continue
        n = len(o.evaluated_get(deps).data.polygons)
        if n > 4000:
            md = o.modifiers.new("웹용 줄이기", "DECIMATE")
            md.ratio = max(0.15, 3000 / n)
    path = os.path.join(out, f"{site}.glb")
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", export_apply=True, export_yup=True,
                              export_materials="EXPORT", export_normals=True, export_texcoords=False)
    # 외곽 크기 (m, Blender 축)
    import mathutils
    deps = bpy.context.evaluated_depsgraph_get()
    mn = [1e9] * 3; mx = [-1e9] * 3
    for o in col.objects:
        oe = o.evaluated_get(deps)
        for c in oe.bound_box:
            v = oe.matrix_world @ mathutils.Vector(c)
            for i in range(3):
                mn[i] = min(mn[i], v[i]); mx[i] = max(mx[i], v[i])
    size = [round((mx[i] - mn[i]) * 1000) for i in range(3)]
    done.append((site, (w, d, h), size, os.path.getsize(path)))
for site, target, size, nb in done:
    print("GLB", site, "target", target, "bbox(x,y,z mm)", size, "KB", nb // 1024)
