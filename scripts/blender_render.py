import bpy, json, math, os, sys, base64
import numpy as np
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
spec = json.load(open(args[0], encoding='utf-8'))
OUT, ROOT = args[1], args[2]
SAMPLES = int(os.environ.get('SAMPLES', '24'))
os.makedirs(OUT, exist_ok=True)
TMP = os.path.join(OUT, '_frame.png')

EL, AZ = math.radians(spec['el']), math.radians(spec['az'])
def t2b(v): return Vector((v[0], -v[2], v[1]))
D = t2b((math.cos(EL) * math.sin(AZ), math.sin(EL), math.cos(EL) * math.cos(AZ))).normalized()
RIGHT = Vector((0, 0, 1)).cross(D).normalized()
UP = D.cross(RIGHT).normalized()

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = SAMPLES
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 4
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.render.resolution_percentage = 100
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs[0].default_value = (0.78, 0.84, 0.95, 1)
    bg.inputs[1].default_value = 0.9
    sc.world = world
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 3.4
    sun.data.angle = math.radians(10)
    sun.data.color = (1, 0.9, 0.75)
    sun.rotation_euler = (-t2b((-5, 9, 4))).to_track_quat('-Z', 'Y').to_euler()
    sc.collection.objects.link(sun)
    rim = bpy.data.objects.new('rim', bpy.data.lights.new('rim', 'SUN'))
    rim.data.energy = 2.2
    rim.data.angle = math.radians(4)
    rim.data.color = (0.75, 0.85, 1.0)
    rim.rotation_euler = (-t2b((4, 3, -6))).to_track_quat('-Z', 'Y').to_euler()
    sc.collection.objects.link(rim)
    try:
        sc.view_settings.view_transform = 'AgX'
        sc.view_settings.look = 'AgX - Punchy'
    except TypeError:
        sc.view_settings.view_transform = 'Standard'
    sc.render.use_freestyle = True
    sc.render.line_thickness_mode = 'ABSOLUTE'
    sc.render.line_thickness = 2.0
    ls = bpy.context.view_layer.freestyle_settings.linesets.new('outline')
    ls.select_by_visibility = True
    ls.select_silhouette = True
    ls.select_border = True
    ls.select_crease = False
    ls.linestyle.color = (0.08, 0.06, 0.05)
    ls.linestyle.thickness = 2.0
    return sc

def shadow_catcher(sc, size):
    bpy.ops.mesh.primitive_plane_add(size=size)
    p = bpy.context.active_object
    p.is_shadow_catcher = True
    return p

def frame(bounds):
    mn, mx = bounds
    xs, ys = [], []
    for x in (mn[0], mx[0]):
        for y in (mn[1], mx[1]):
            for z in (mn[2], mx[2]):
                p = t2b((x, y, z))
                xs.append(p.dot(RIGHT)); ys.append(p.dot(UP))
    return min(xs), max(xs), max(ys), min(ys)

def camera(sc, bounds, ppu):
    l, r, t, b = frame(bounds)
    w = math.ceil((r - l) * ppu); h = math.ceil((t - b) * ppu)
    r = l + w / ppu; b = t - h / ppu
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = max(r - l, t - b)
    cam.data.clip_end = 5000
    c = RIGHT * ((l + r) / 2) + UP * ((t + b) / 2)
    cam.location = c + D * 1000
    cam.rotation_euler = (-D).to_track_quat('-Z', 'Y').to_euler()
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = w, h
    return {'w': w, 'h': h, 'ax': -l * ppu, 'ay': t * ppu}

STYLED = set()
def stylize(mat):
    if not mat or not mat.node_tree or mat.name in STYLED or mat.name == 'ground': return
    STYLED.add(mat.name)
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not bsdf: return
    src = bsdf.inputs['Base Color'].links[0].from_socket if bsdf.inputs['Base Color'].links else None
    hsv = nt.nodes.new('ShaderNodeHueSaturation')
    hsv.inputs['Saturation'].default_value = 1.15
    hsv.inputs['Value'].default_value = 1.05
    if src: nt.links.new(src, hsv.inputs['Color'])
    else: hsv.inputs['Color'].default_value = bsdf.inputs['Base Color'].default_value
    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.inputs['Distance'].default_value = 0.2
    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
    mix.inputs['Factor'].default_value = 0.75
    nt.links.new(hsv.outputs['Color'], mix.inputs[6])
    nt.links.new(ao.outputs['AO'], mix.inputs['Factor'])
    mix.inputs[7].default_value = (0.62, 0.57, 0.66, 1)
    inv = nt.nodes.new('ShaderNodeMath'); inv.operation = 'SUBTRACT'; inv.inputs[0].default_value = 1.0
    nt.links.new(ao.outputs['AO'], inv.inputs[1])
    nt.links.new(inv.outputs[0], mix.inputs['Factor'])
    nt.links.new(mix.outputs[2], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = max(0.6, bsdf.inputs['Roughness'].default_value)

def stylize_all():
    for m in bpy.data.materials: stylize(m)

def tint_obj(obj, tint):
    if not tint: return
    color = tuple(int(tint[0][i:i + 2], 16) / 255 for i in (1, 3, 5))
    amt = tint[1]
    for slot in obj.material_slots:
        if not slot.material: continue
        m = slot.material.copy()
        slot.material = m
        bsdf = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if not bsdf: continue
        mix = m.node_tree.nodes.new('ShaderNodeMix')
        mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
        mix.inputs['Factor'].default_value = amt
        mix.inputs[7].default_value = (*color, 1)
        link = bsdf.inputs['Base Color'].links
        if link:
            m.node_tree.links.new(link[0].from_socket, mix.inputs[6])
        else:
            mix.inputs[6].default_value = bsdf.inputs['Base Color'].default_value
        m.node_tree.links.new(mix.outputs[2], bsdf.inputs['Base Color'])

def fix_normals(o):
    import bmesh
    if 'custom_normal' in o.data.attributes:
        o.data.attributes.remove(o.data.attributes['custom_normal'])
    bm = bmesh.new()
    bm.from_mesh(o.data)
    seen, dupes = set(), []
    for f in bm.faces:
        k = tuple(sorted(tuple(round(c, 4) for c in v.co) for v in f.verts))
        if k in seen: dupes.append(f)
        else: seen.add(k)
    bmesh.ops.delete(bm, geom=dupes, context='FACES_ONLY')
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    for p in o.data.polygons: p.use_smooth = False

def import_glb(sc, rel, loc=(0, 0, 0), scale=1.0, tint=None, rot=0.0):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(ROOT, rel))
    new = [o for o in bpy.data.objects if o not in before]
    holder = bpy.data.objects.new('holder', None)
    sc.collection.objects.link(holder)
    for o in new:
        if o.parent is None: o.parent = holder
        if o.type == 'MESH':
            fix_normals(o)
            tint_obj(o, tint)
    holder.location = t2b(loc)
    holder.scale = (scale, scale, scale)
    holder.rotation_euler = (0, 0, rot)
    return holder, new

def import_fbx(sc, rel):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=os.path.join(ROOT, rel))
    new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        for slot in getattr(o, 'material_slots', []):
            m = slot.material
            b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if m and m.node_tree else None
            if b:
                for l in list(b.inputs['Alpha'].links): m.node_tree.links.remove(l)
                b.inputs['Alpha'].default_value = 1.0
                b.inputs['Roughness'].default_value = 0.7
            if m: m.surface_render_method = 'DITHERED' if hasattr(m, 'surface_render_method') else None
    holder = bpy.data.objects.new('holder', None)
    sc.collection.objects.link(holder)
    for o in new:
        if o.parent is None: o.parent = holder
    return holder, new

def render_to(rows, cols, pose, cam):
    sc = bpy.context.scene
    w, h = cam['w'], cam['h']
    sheet = np.zeros((h * rows, w * cols, 4), dtype=np.float32)
    for r in range(rows):
        for c in range(cols):
            pose(r, c)
            stylize_all()
            sc.render.filepath = TMP
            bpy.ops.render.render(write_still=True)
            img = bpy.data.images.load(TMP)
            px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)[::-1]
            bpy.data.images.remove(img)
            sheet[r * h:(r + 1) * h, c * w:(c + 1) * w] = px
    return sheet

def save(sheet, name):
    h, w = sheet.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=True)
    img.pixels = sheet[::-1].ravel()
    img.filepath_raw = os.path.join(OUT, name)
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)

def yaw(i, n):
    a = i / n * math.pi * 2
    return math.atan2(math.cos(a), math.sin(a))

def bbox(objs):
    pts = [o.matrix_world @ Vector(c) for o in objs if o.type == 'MESH' for c in o.bound_box]
    return min(p.z for p in pts), max(p.z for p in pts)

meta = {'towers': {}, 'creeps': {}, 'ammo': {}, 'maps': {}}
ppu = spec['ppu']
only = os.environ.get('ONLY', '')

FILTER = [s for s in os.environ.get('FILTER', '').split(',') if s]
for t in [x for x in spec['towers'] if not FILTER or x['id'] in FILTER] if (not only or 'tower' in only) else []:
    sc = reset()
    catcher = shadow_catcher(sc, 40)
    base_objs = []
    for p in t['base']:
        _, objs = import_glb(sc, p['file'], (0, p['y'], 0), p['scale'], p['tint'])
        base_objs += objs
    cam = camera(sc, t['bounds'], ppu['tower'])
    sheet = render_to(1, 1, lambda r, c: None, cam)
    save(sheet, f"tower-{t['id']}.png")
    entry = {'base': {'file': f"tower-{t['id']}.png", **cam, 'cols': 1, 'rows': 1}}
    if t['weapon']:
        catcher.hide_render = True
        for o in base_objs: o.is_holdout = True
        wp = t['weapon']
        holder, _ = import_glb(sc, wp['file'], (0, wp['y'], 0), wp['scale'], wp['tint'])
        def pose(r, c, holder=holder, n=t['dirs']): holder.rotation_euler = (0, 0, yaw(c, n))
        sheet = render_to(1, t['dirs'], pose, cam)
        save(sheet, f"turret-{t['id']}.png")
        entry['turret'] = {'file': f"turret-{t['id']}.png", **cam, 'cols': t['dirs'], 'rows': 1}
    meta['towers'][t['id']] = entry
    print('tower', t['id'], flush=True)

for cr in spec['creeps'] if (not only or 'creep' in only) else []:
    sc = reset()
    shadow_catcher(sc, 20)
    holder, objs = (import_fbx if cr['kind'] == 'fbx' else import_glb)(sc, cr['file'])
    sc.render.use_freestyle = False
    for o in objs:
        for slot in getattr(o, 'material_slots', []):
            m = slot.material
            if not m or not m.node_tree: continue
            STYLED.add(m.name)
            b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            if b and not b.inputs['Base Color'].links:
                c = b.inputs['Base Color'].default_value
                b.inputs['Base Color'].default_value = (min(1, c[0] * 1.45 + 0.05), min(1, c[1] * 1.45 + 0.05), min(1, c[2] * 1.45 + 0.05), 1)
    bpy.context.view_layer.update()
    lo, hi = bbox(objs)
    s = cr['height'] / max(1e-6, hi - lo)
    holder.scale = (s, s, s)
    holder.location = (0, 0, cr['lift'] - lo * s)
    action = None
    arm = next((o for o in objs if o.type == 'ARMATURE'), None)
    if cr['clip'] and arm:
        action = next((a for a in bpy.data.actions if cr['clip'] in a.name), None)
        if action:
            arm.animation_data_create()
            arm.animation_data.action = action
    cam = camera(sc, cr['bounds'], ppu['creep'])
    f0, f1 = (action.frame_range if action else (1, 1))
    def pose(r, c, holder=holder, n=cr['dirs'], frames=cr['frames']):
        holder.rotation_euler = (0, 0, yaw(r, n))
        bpy.context.scene.frame_set(int(round(f0 + (f1 - f0) * c / max(1, frames))))
    sheet = render_to(cr['dirs'], cr['frames'], pose, cam)
    save(sheet, f"creep-{cr['key']}.png")
    meta['creeps'][cr['key']] = {'file': f"creep-{cr['key']}.png", **cam, 'cols': cr['frames'], 'rows': cr['dirs'], 'fps': cr['fps']}
    print('creep', cr['key'], flush=True)

for am in spec['ammo'] if (not only or 'ammo' in only) else []:
    sc = reset()
    holder, _ = import_glb(sc, am['file'], (0, 0, 0), am['scale'])
    cam = camera(sc, am['bounds'], ppu['ammo'])
    def pose(r, c, holder=holder, n=am['dirs']): holder.rotation_euler = (0, 0, yaw(c, n))
    save(render_to(1, am['dirs'], pose, cam), f"{am['name']}.png")
    meta['ammo'][am['name']] = {'file': f"{am['name']}.png", **cam, 'cols': am['dirs'], 'rows': 1}

for mp in spec['maps'] if (not only or 'map' in only) else []:
    sc = reset()
    sc.cycles.samples = max(SAMPLES, 96)
    sc.cycles.use_denoising = False
    W, H = mp['W'], mp['H']
    gpath = os.path.join(OUT, f"_ground-{mp['mode']}.png")
    open(gpath, 'wb').write(base64.b64decode(mp['ground'].split(',')[1]))
    bpy.ops.mesh.primitive_plane_add(size=1, location=(W / 2, -H / 2, 0))
    g = bpy.context.active_object
    g.scale = (W, H, 1)
    mat = bpy.data.materials.new('ground'); mat.use_nodes = True
    tex = mat.node_tree.nodes.new('ShaderNodeTexImage'); tex.image = bpy.data.images.load(gpath)
    bsdf = mat.node_tree.nodes['Principled BSDF']; bsdf.inputs['Roughness'].default_value = 1
    mat.node_tree.links.new(tex.outputs[0], bsdf.inputs['Base Color'])
    g.data.materials.append(mat)
    stone = bpy.data.materials.new('stone'); stone.use_nodes = True
    stone.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.16, 0.155, 0.15, 1)
    stone.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.85
    capm = bpy.data.materials.new('cap'); capm.use_nodes = True
    capm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.24, 0.23, 0.21, 1)
    bpy.ops.mesh.primitive_cube_add(size=1)
    proto = bpy.context.active_object; proto.data.materials.append(stone)
    bpy.ops.object.modifier_add(type='BEVEL'); proto.modifiers['Bevel'].width = 0.06; proto.modifiers['Bevel'].segments = 2
    bpy.ops.mesh.primitive_cube_add(size=1)
    cap = bpy.context.active_object; cap.data.materials.append(capm)
    for x, y, h, _ in mp['walls']:
        o = proto.copy(); sc.collection.objects.link(o)
        o.location = (x + 0.5, -(y + 0.5), h / 2); o.scale = (1, 1, h)
        c2 = cap.copy(); sc.collection.objects.link(c2)
        c2.location = (x + 0.5, -(y + 0.5), h + 0.03); c2.scale = (1.02, 1.02, 0.07)
    proto.hide_render = True; cap.hide_render = True
    protos = {}
    for d in mp['deco']:
        if d['file'] not in protos:
            hd, objs = import_glb(sc, d['file'])
            hd.hide_render = True
            for o in objs: o.hide_render = True
            protos[d['file']] = (hd, objs)
        hd, objs = protos[d['file']]
        inst = bpy.data.objects.new('deco', None); sc.collection.objects.link(inst)
        for o in objs:
            if o.type != 'MESH': continue
            cp = o.copy(); cp.hide_render = False; cp.parent = inst; sc.collection.objects.link(cp)
        inst.location = (d['x'], -d['y'], d['z']); inst.rotation_euler = (0, 0, d['rot']); inst.scale = (d['scale'],) * 3
    cam = camera(sc, mp['bounds'], ppu['map'][mp['mode']])
    save(render_to(1, 1, lambda r, c: None, cam), f"map-{mp['mode']}.png")
    meta['maps'][mp['mode']] = {'file': f"map-{mp['mode']}.png", **cam}
    os.remove(gpath)
    print('map', mp['mode'], flush=True)

if os.path.exists(TMP): os.remove(TMP)
json.dump(meta, open(os.path.join(OUT, '_blender_meta.json'), 'w'))
print('DONE', flush=True)
