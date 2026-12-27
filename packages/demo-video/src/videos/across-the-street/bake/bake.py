"""Bakes the scene's light into textures, one per light, and exports the meshes.
Only needed after a change to scene.py. Blender comes from PyPI, nothing is added to the repo:
  uv venv -p 3.13 /tmp/bake && uv pip install --python /tmp/bake/bin/python bpy==5.3.1 numpy pillow
  /tmp/bake/bin/python bake.py 2048 96 den && /tmp/bake/bin/python bake.py 4096 40 rooms facade
  /tmp/bake/bin/python pack.py
About an hour on 8 free cores. Raw bakes go to out/across-the-street-bake, which git ignores."""
import sys, os, math, ctypes, glob, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, bpy, bmesh
import scene as S

SIZE, SPP = int(sys.argv[1]), int(sys.argv[2]); ONLY = sys.argv[3:] or ['facade', 'rooms', 'den']
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..', 'out', 'across-the-street-bake'); os.makedirs(OUT, exist_ok=True)

lib = ctypes.CDLL(glob.glob(os.path.join(sys.prefix, 'lib', 'python*', 'site-packages', 'bpy', 'lib', 'libOpenImageDenoise.so.2'))[0])
P, C, Z = ctypes.c_void_p, ctypes.c_char_p, ctypes.c_size_t
lib.oidnNewDevice.restype = P; lib.oidnNewDevice.argtypes = [ctypes.c_int]
lib.oidnCommitDevice.argtypes = [P]; lib.oidnNewFilter.restype = P; lib.oidnNewFilter.argtypes = [P, C]
lib.oidnSetSharedFilterImage.argtypes = [P, C, P, ctypes.c_int, Z, Z, Z, Z, Z]
lib.oidnSetFilterBool.argtypes = [P, C, ctypes.c_bool]; lib.oidnCommitFilter.argtypes = [P]; lib.oidnExecuteFilter.argtypes = [P]
lib.oidnGetDeviceError.argtypes = [P, ctypes.POINTER(C)]
def denoise(img):
    h, w, _ = img.shape; src = np.ascontiguousarray(img, np.float32); dst = np.zeros_like(src)
    d = lib.oidnNewDevice(1); lib.oidnCommitDevice(d); f = lib.oidnNewFilter(d, b'RT')
    lib.oidnSetSharedFilterImage(f, b'color', src.ctypes.data, 3, w, h, 0, 0, 0); lib.oidnSetSharedFilterImage(f, b'output', dst.ctypes.data, 3, w, h, 0, 0, 0)
    lib.oidnSetFilterBool(f, b'hdr', True); lib.oidnCommitFilter(f); lib.oidnExecuteFilter(f)
    e = C(); lib.oidnGetDeviceError(d, ctypes.byref(e))
    if e.value: raise RuntimeError(e.value)
    return dst

bg = S.build(); s = bpy.context.scene
s.render.threads_mode = 'FIXED'; s.render.threads = 8; s.cycles.use_denoising = False
s.cycles.max_bounces = 6; s.cycles.diffuse_bounces = 5; s.cycles.sample_clamp_indirect = 4
WORLD = bg.inputs['Strength'].default_value

def join(name):
    bpy.ops.object.select_all(action='DESELECT'); obs = S.OBJS[name]
    for o in obs:
        o.select_set(True)
        for u in list(o.data.uv_layers): o.data.uv_layers.remove(u)
    bpy.context.view_layer.objects.active = obs[0]; bpy.ops.object.join(); o = obs[0]; o.name = name
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=False); return o

def unwrap(o, name):
    t0 = time.time(); bpy.context.view_layer.objects.active = o; bpy.ops.object.select_all(action='DESELECT'); o.select_set(True)
    me = o.data; me.uv_layers.new(name='bake')
    hero = ((S.HERO[0]-(S.COLS-1)/2)*S.PX, -(S.HERO[1]-1)*S.PZ)
    M = o.matrix_world; N = M.to_3x3().inverted().transposed()
    sheet = {i for i, m in enumerate(me.materials) if m.name in S.SHEETS}
    seen = [ p.material_index in sheet or (N @ p.normal).normalized().y < .12 for p in me.polygons ]
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='DESELECT'); bpy.ops.object.mode_set(mode='OBJECT')
    for p, v in zip(me.polygons, seen): p.select = v
    bpy.ops.object.mode_set(mode='EDIT'); bpy.context.tool_settings.mesh_select_mode = (False, False, True)
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0, area_weight=0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode='OBJECT')
    uv = me.uv_layers['bake'].data
    for p, v in zip(me.polygons, seen):   # the asker's window gets twice the texels
        c = M @ p.center
        f = 1.0
        if name == 'den': f = 1.0 if abs(c.x-S.DEN_X) < 1.1 and c.y > S.DEN_Y-1.4 and c.z > S.DEN_Z-.2 and c.z < S.DEN_Z+1.4 else .3
        elif abs(c.x-hero[0]) < S.PX/2 and abs(c.z-hero[1]) < S.PZ/2: f = 2.0
        elif name == 'facade' and c.z < -5.6: f = .5
        for l in p.loop_indices:
            u = uv[l].uv; uv[l].uv = (u[0]*f, u[1]*f) if v else (0, 0)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, rotate_method='AXIS_ALIGNED', scale=True, shape_method='AABB', margin_method='FRACTION', margin=1.6/SIZE)
    bpy.ops.object.mode_set(mode='OBJECT')
    print(name, 'polys', len(me.polygons), 'seen', sum(seen), f'unwrap {time.time()-t0:.0f}s', flush=True)
    return seen

def target(o, img):
    for m in o.data.materials:
        nt = m.node_tree; n = nt.nodes.get('BAKE') or nt.nodes.new('ShaderNodeTexImage'); n.name = 'BAKE'; n.image = img; nt.nodes.active = n
        for k in nt.nodes: k.select = k == n

def only(group):
    bg.inputs['Strength'].default_value = WORLD if group == 'dusk' else 0
    for g, ls in S.LIGHTS.items():
        for l in ls: l.hide_render = g != group

EMIT = [(m, next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Emission Strength']) for m in S.MATS.values()]
EMIT = [(m, i, i.default_value) for m, i in EMIT if i.default_value > 0]
def emission(on):
    for _, i, v in EMIT: i.default_value = v if on else 0

def bake(o, kind, spp, **kw):
    t0 = time.time(); img = bpy.data.images.new('b', SIZE, SIZE, float_buffer=True, alpha=False); img.colorspace_settings.name = 'Non-Color'
    target(o, img); s.cycles.samples = spp
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.bake(type=kind, margin=6, margin_type='EXTEND', use_clear=True, **kw)
    a = np.empty(SIZE*SIZE*4, np.float32); img.pixels.foreach_get(a); bpy.data.images.remove(img)
    print(o.name, kind, f'{time.time()-t0:.0f}s', flush=True); return a.reshape(SIZE, SIZE, 4)[..., :3]

obj = {n: join(n) for n in S.OBJS}
passes = {'facade': ['dusk', 'rooms'], 'rooms': ['dusk', 'rooms'], 'den': ['dusk', 'lamp', 'screen']}
for name in ONLY:
    o = obj[name]; seen = unwrap(o, name)
    emission(False); color = bake(o, 'DIFFUSE', 8, pass_filter={'COLOR'})
    np.save(f'{OUT}/{name}-color.npy', color.astype(np.float16))
    emission(True); glow = bake(o, 'EMIT', 1)
    for g in passes[name]:
        only(g); emission(g != 'dusk' and g != 'screen'); l = denoise(bake(o, 'DIFFUSE', SPP if g != 'screen' else SPP//2, pass_filter={'DIRECT','INDIRECT'}))
        out = l*color + (glow if g in ('rooms', 'lamp') else 0)
        np.save(f'{OUT}/{name}-{g}.npy', out.astype(np.float16)); print(name, g, 'p50/p99/max', np.percentile(out, [50, 99, 99.9]), flush=True)
    # mesh, seen faces only
    me = o.data; bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f, v in zip(list(bm.faces), seen) if not v], context='FACES')
    bmesh.ops.triangulate(bm, faces=bm.faces); lay = bm.loops.layers.uv['bake']; M = o.matrix_world
    idx, verts = [], {}
    for f in bm.faces:
        for l in f.loops:
            p = M @ l.vert.co; u = l[lay].uv; k = (round(p.x,4), round(p.z,4), round(-p.y,4), round(u.x,5), round(u.y,5)); idx.append(verts.setdefault(k, len(verts)))
    v = np.array(list(verts), np.float32); np.savez(f'{OUT}/{name}-mesh.npz', v=v, i=np.array(idx, np.uint32)); print(name, 'tris', len(idx)//3, 'verts', len(v), flush=True)
