"""Builds the miniature street of the `across-the-street` demo video.
Blender axes: x right, -y towards the street, z up. Units are metres."""
import math, random
import bpy, bmesh
from mathutils import Vector, Matrix

COLS, ROWS = 6, 5
PX, PZ = 3.1, 3.7
OW, OH = 1.9, 2.4
WALL_T = 0.32
RD, RW, RH = 2.7, 2.86, 3.4
HERO = (3, 1)
DEN_Y = -26.0
DEN_X, DEN_Z = 0.3, -6.02   # DEN_Z is the height of your window sill

def srgb(h):
    h = h.lstrip('#')
    c = [int(h[i:i+2], 16)/255 for i in (0, 2, 4)]
    return tuple((v/12.92 if v <= .04045 else ((v+.055)/1.055)**2.4) for v in c) + (1.0,)

MATS = {}
def mat(color, kind='plain', emit=0.0):
    key = (color, kind, emit)
    if key in MATS: return MATS[key]
    m = bpy.data.materials.new(f"{kind}-{color}-{emit}")
    m.use_nodes = True
    nt = m.node_tree
    b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Roughness'].default_value = .85
    if 'Specular IOR Level' in b.inputs: b.inputs['Specular IOR Level'].default_value = .2
    base = srgb(color)
    b.inputs['Base Color'].default_value = base
    if emit:
        b.inputs['Emission Color'].default_value = base
        b.inputs['Emission Strength'].default_value = emit
    co = nt.nodes.new('ShaderNodeTexCoord')
    if kind == 'plaster':
        n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = 1.1; n.inputs['Detail'].default_value = 6
        r = nt.nodes.new('ShaderNodeMapRange'); r.inputs['To Min'].default_value = .86; r.inputs['To Max'].default_value = 1.12
        mx = nt.nodes.new('ShaderNodeVectorMath'); mx.operation = 'SCALE'; mx.inputs[0].default_value = base[:3]
        nt.links.new(co.outputs['Object'], n.inputs['Vector']); nt.links.new(n.outputs[0], r.inputs['Value'])
        nt.links.new(r.outputs['Result'], mx.inputs['Scale']); nt.links.new(mx.outputs[0], b.inputs['Base Color'])
        n2 = nt.nodes.new('ShaderNodeTexNoise'); n2.inputs['Scale'].default_value = 26; n2.inputs['Detail'].default_value = 3
        bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = .12; bp.inputs['Distance'].default_value = .02
        nt.links.new(co.outputs['Object'], n2.inputs['Vector']); nt.links.new(n2.outputs[0], bp.inputs['Height'])
        nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    if kind == 'brick':
        mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Rotation'].default_value = (math.radians(-90), 0, 0)
        br = nt.nodes.new('ShaderNodeTexBrick')
        br.inputs['Scale'].default_value = 1.0
        br.inputs['Brick Width'].default_value = .42; br.inputs['Row Height'].default_value = .14
        br.inputs['Mortar Size'].default_value = .012; br.inputs['Mortar Smooth'].default_value = .4
        d = [v*.80 for v in base[:3]]+[1]; l = [min(1, v*1.18) for v in base[:3]]+[1]; mo = [v*.62 for v in base[:3]]+[1]
        br.inputs['Color1'].default_value = d; br.inputs['Color2'].default_value = l; br.inputs['Mortar'].default_value = mo
        nt.links.new(co.outputs['Object'], mp.inputs['Vector']); nt.links.new(mp.outputs[0], br.inputs['Vector'])
        nt.links.new(br.outputs['Color'], b.inputs['Base Color'])
        bp = nt.nodes.new('ShaderNodeBump'); bp.invert = True; bp.inputs['Strength'].default_value = .5; bp.inputs['Distance'].default_value = .02
        nt.links.new(br.outputs[1], bp.inputs['Height']); nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    if kind == 'wood':
        w = nt.nodes.new('ShaderNodeTexWave'); w.inputs['Scale'].default_value = 1.4; w.inputs['Distortion'].default_value = 5; w.inputs['Detail'].default_value = 3
        w.bands_direction = 'Z'
        mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (.35, 6, 6)
        r = nt.nodes.new('ShaderNodeMapRange'); r.inputs['To Min'].default_value = .82; r.inputs['To Max'].default_value = 1.1
        mx = nt.nodes.new('ShaderNodeVectorMath'); mx.operation = 'SCALE'; mx.inputs[0].default_value = base[:3]
        nt.links.new(co.outputs['Object'], mp.inputs['Vector']); nt.links.new(mp.outputs[0], w.inputs['Vector'])
        nt.links.new(w.outputs[0], r.inputs['Value']); nt.links.new(r.outputs['Result'], mx.inputs['Scale']); nt.links.new(mx.outputs[0], b.inputs['Base Color'])
    MATS[key] = m
    return m

GROUP = 'facade'
OBJS = {}
LIGHTS = {}
def reg(o, material, smooth=False):
    o.data.materials.clear(); o.data.materials.append(material)
    if smooth:
        for p in o.data.polygons: p.use_smooth = True
    bpy.context.scene.collection.objects.link(o) if o.name not in bpy.context.scene.collection.objects else None
    OBJS.setdefault(GROUP, []).append(o)
    return o

def from_bm(bm, name, material, loc=(0,0,0), rot=(0,0,0), smooth=False):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); o.location = loc; o.rotation_euler = rot
    return reg(o, material, smooth)

def box(size, loc, material, bevel=.03, rot=(0,0,0), seg=2, name='box'):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    b = min(bevel, min(size)*.45)
    if b > .001:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=b, segments=seg, profile=.5, affect='EDGES')
    o = from_bm(bm, name, material, loc, rot)
    if b > .001:
        for p in o.data.polygons: p.use_smooth = True
        o.data.set_sharp_from_angle(angle=math.radians(40))
    return o

def lathe(profile, loc, material, seg=24, rot=(0,0,0), name='lathe'):
    bm = bmesh.new(); rings = []
    for r, z in profile:
        rings.append([bm.verts.new((r*math.cos(2*math.pi*i/seg), r*math.sin(2*math.pi*i/seg), z)) for i in range(seg)] if r > 1e-5 else [bm.verts.new((0,0,z))])
    for a, b in zip(rings, rings[1:]):
        for i in range(seg):
            j = (i+1) % seg
            v = [a[i % len(a)], a[j % len(a)], b[j % len(b)], b[i % len(b)]]
            u = list(dict.fromkeys(v))
            if len(u) > 2: bm.faces.new(u)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = from_bm(bm, name, material, loc, rot, True); o.data.set_sharp_from_angle(angle=math.radians(50)); return o

def ball(r, loc, material, scale=(1,1,1), rot=(0,0,0), sub=3):
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r); bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
    return from_bm(bm, 'ball', material, loc, rot, True)

def tube(points, r, material, seg=8, name='tube'):
    pts = [Vector(p) for p in points]; bm = bmesh.new(); rings = []; side = None
    for i, p in enumerate(pts):
        d = (pts[min(i+1, len(pts)-1)] - pts[max(i-1, 0)]).normalized()
        # carry the frame along the path, or the tube pinches where it turns
        side = d.orthogonal().normalized() if side is None else (side - d*side.dot(d)).normalized()
        up = d.cross(side)
        rings.append([bm.verts.new(p + side*r*math.cos(2*math.pi*k/seg) + up*r*math.sin(2*math.pi*k/seg)) for k in range(seg)])
    for a, b in zip(rings, rings[1:]):
        for k in range(seg): bm.faces.new((a[k], a[(k+1)%seg], b[(k+1)%seg], b[k]))
    for ring in (rings[0], rings[-1]): bm.faces.new(ring)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return from_bm(bm, name, material, smooth=True)

SHEETS = set()   # materials of one-sided sheets: visible from behind too
def leaf(base, direction, length, width, material, droop=.5):
    SHEETS.add(material.name)
    d = Vector(direction).normalized(); side = d.cross(Vector((0,0,1)))
    side = side.normalized() if side.length > .01 else Vector((1,0,0))
    bm = bmesh.new(); n = 5; L = []; M = []; R = []
    for i in range(n+1):
        t = i/n; p = Vector(base) + d*length*t + Vector((0,0,-droop*length*t*t))
        w = width*math.sin(math.pi*min(1, t*.92+.06))**.8*.5
        up = Vector((0,0,1))*w*.35
        L.append(bm.verts.new(p - side*w + up)); M.append(bm.verts.new(p)); R.append(bm.verts.new(p + side*w + up))
    for i in range(n):
        bm.faces.new((L[i], M[i], M[i+1], L[i+1])); bm.faces.new((M[i], R[i], R[i+1], M[i+1]))
    return from_bm(bm, 'leaf', material, smooth=True)

GREENS = ['#4f8a5b', '#6ba368', '#3c7a5a', '#86b36a']
def plant(loc, s=1.0, pot='#e07a4f', kind='bush', rnd=random):
    x, y, z = loc
    lathe([(0,0),(.12*s,0),(.17*s,.24*s),(.185*s,.24*s),(.185*s,.29*s),(.15*s,.29*s),(.14*s,.25*s),(0,.25*s)], loc, mat(pot))
    n = {'bush': 20, 'tall': 13, 'trail': 14}[kind]
    for i in range(n):
        a = 2*math.pi*(i*0.381966) + rnd.uniform(-.2,.2); m = mat(GREENS[i % 4])
        if kind == 'bush':
            el = rnd.uniform(.5, 1.7); leaf((x, y, z+.26*s), (math.cos(a), math.sin(a), el), rnd.uniform(.32,.55)*s, .17*s, m, .35)
        elif kind == 'tall':
            h = .5 + .09*i; tube([(x,y,z+.25*s),(x+.05*s*math.cos(a), y+.05*s*math.sin(a), z+h*s)], .012*s, mat('#6b8f5a')) if i % 4 == 0 else None
            leaf((x, y, z+h*s), (math.cos(a), math.sin(a), .55), .42*s, .24*s, m, .5)
        else:
            leaf((x+.12*s*math.cos(a), y+.12*s*math.sin(a), z+.27*s), (math.cos(a), math.sin(a), .35), rnd.uniform(.3,.5)*s, .12*s, m, 1.0)

def light(kind, loc, power, color, group, size=.1, rot=(0,0,0), size_y=None, spread=None):
    d = bpy.data.lights.new(f'L-{group}', kind); d.energy = power; d.color = srgb(color)[:3]
    if kind == 'POINT': d.shadow_soft_size = size
    if kind == 'AREA':
        d.size = size
        if size_y: d.shape = 'RECTANGLE'; d.size_y = size_y
        if spread: d.spread = spread
    if kind == 'SUN': d.angle = size
    o = bpy.data.objects.new(d.name, d); o.location = loc; o.rotation_euler = rot
    bpy.context.scene.collection.objects.link(o); LIGHTS.setdefault(group, []).append(o); return o

def curtain(x0, x1, z0, z1, y, material, waves=5, amp=.05):
    SHEETS.add(material.name)
    bm = bmesh.new(); nx, nz = waves*8, 5; g = []
    for j in range(nz+1):
        t = j/nz; row = []
        for i in range(nx+1):
            u = i/nx; pinch = 1 - .10*math.sin(math.pi*t)
            x = x0 + (x1-x0)*u*pinch if x0 < x1 else x0 + (x1-x0)*u*pinch
            row.append(bm.verts.new((x, y + amp*math.sin(2*math.pi*waves*u)*(1.1-.35*t), z0 + (z1-z0)*t)))
        g.append(row)
    for j in range(nz):
        for i in range(nx): bm.faces.new((g[j][i], g[j][i+1], g[j+1][i+1], g[j+1][i]))
    return from_bm(bm, 'curtain', material, smooth=True)

def blinds(x, y, top, drop, w, material, pitch=.105):
    n = int(drop/pitch)
    for i in range(n): box((w, .10, .014), (x, y, top - .06 - i*pitch), material, .004, (math.radians(-32),0,0), 1)
    box((w, .09, .05), (x, y, top - .06 - n*pitch), material, .01)

def books(x, y, z, width, rnd, depth=.2):
    cols = ['#d9644a', '#f0b04c', '#4a79c4', '#f3e6cf', '#5d9a7d', '#28406e', '#e89aa0']
    p = x
    while p < x + width - .05:
        w = rnd.uniform(.035,.07); h = rnd.uniform(.2,.31)
        if rnd.random() < .12: p += .08; continue
        box((w, depth*.8, h), (p+w/2, y, z+h/2), mat(rnd.choice(cols)), .006, (0, rnd.uniform(-.06,.06) if rnd.random() < .2 else 0, 0), 1); p += w + .004

def cat(loc, s=1.0, color='#e8a25c', flip=1):
    """Sits on the sill with its back to the room; the parts are fused into one smooth body."""
    x, y, z = loc; m = mat(color); parts = []
    def P(o): parts.append(o); return o
    P(ball(.2*s, (x, y+.03*s, z+.19*s), m, (1.12,.95,1.0))); P(ball(.15*s, (x+.03*s*flip, y, z+.38*s), m, (.95,.85,1.25)))
    hx, hz = x+.075*s*flip, z+.6*s
    P(ball(.135*s, (hx, y-.03*s, hz), m, (1.1,.95,.92)))
    for k in (-1, 1):
        P(lathe([(0,-.05*s),(.062*s,0),(.036*s,.06*s),(.006*s,.115*s),(0,.116*s)], (hx+.078*s*k, y-.02*s, hz+.085*s), m, 12, (0,.2*k,0)))
        P(ball(.055*s, (x+(.05*k+.06*flip)*s, y-.15*s, z+.035*s), m, (.8,1.5,.7)))
        P(tube([(x+(.05*k+.06*flip)*s, y-.12*s, z+.04*s), (x+(.045*k+.06*flip)*s, y-.1*s, z+.32*s)], .05*s, m, 12))
    for o in parts: OBJS[GROUP].remove(o)
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts: o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]; bpy.ops.object.join(); o = parts[0]
    r = o.modifiers.new('r', 'REMESH'); r.mode = 'VOXEL'; r.voxel_size = .0115*s; r.use_smooth_shade = True
    k = o.modifiers.new('s', 'SMOOTH'); k.factor = .5; k.iterations = 7
    d = o.modifiers.new('d', 'DECIMATE'); d.ratio = .25
    bpy.ops.object.modifier_apply(modifier='r'); bpy.ops.object.modifier_apply(modifier='s'); bpy.ops.object.modifier_apply(modifier='d')
    o.name = 'cat'; reg(o, m, True)
    f = -flip; pts = [(x+.12*s*f, y-.05*s, z+.07*s), (x+.26*s*f, y-.16*s, z+.055*s), (x+.33*s*f, y-.36*s, z+.03*s), (x+.35*s*f, y-.47*s, z-.1*s), (x+.33*s*f, y-.48*s, z-.27*s), (x+.38*s*f, y-.48*s, z-.4*s)]
    fine = []
    for i in range(len(pts)-1):
        p0, p1, p2, p3 = (Vector(pts[max(i-1,0)]), Vector(pts[i]), Vector(pts[i+1]), Vector(pts[min(i+2,len(pts)-1)]))
        for j in range(5):
            t = j/5; fine.append(.5*((2*p1)+(p2-p0)*t+(2*p0-5*p1+4*p2-p3)*t*t+(3*p1-p0-3*p2+p3)*t**3))
    fine.append(Vector(pts[-1])); tube(fine, .038*s, m, 12, 'tail'); ball(.038*s, pts[-1], m, sub=2)

def pendant(x, y, top, z, shade, s=1.0, group='rooms', power=60, color='#ffcf98'):
    tube([(x,y,top),(x,y,z+.2*s)], .012, mat('#2a3550'), 6)
    lathe([(.05*s,.22*s),(.09*s,.2*s),(.27*s,0),(.255*s,0),(.08*s,.18*s),(0,.19*s)], (x,y,z), mat(shade), 28)
    ball(.075*s, (x,y,z+.05*s), mat('#ffd9a0', 'plain', 9.0), sub=2)
    light('POINT', (x,y,z-.06*s), power, color, group, .09)

def floor_lamp(x, y, z, h, shade, group='rooms', power=45, color='#ffcf98'):
    lathe([(0,0),(.16,0),(.15,.03),(.02,.045),(.018,h),(0,h)], (x,y,z), mat('#2a3550'), 16)
    lathe([(.22,h-.05),(.15,h+.3),(.14,h+.3),(.21,h-.05)], (x,y,z), mat(shade, 'plain', 1.6), 28)
    light('POINT', (x,y,z+h+.36), power*.5, color, group, .06); light('POINT', (x,y,z+h-.12), power*.5, color, group, .06)

def picture(x, y, z, w, h, frame, inner, dots=None):
    box((w, .04, h), (x, y, z), mat(frame), .012); box((w-.09, .02, h-.09), (x, y-.022, z), mat(inner), .002)
    if dots:
        for (dx, dz, r, c) in dots: lathe([(0,0),(r,0),(r,.012),(0,.012)], (x+dx, y-.033, z+dz), mat(c), 20, (math.radians(90),0,0))

def sofa(x, y, z, w, c):
    m = mat(c)
    box((w,.75,.36), (x,y,z+.28), m, .09, seg=4); box((w,.24,.62), (x,y+.32,z+.58), m, .1, seg=4)
    for k in (-1,1): box((.2,.78,.5), (x+k*(w/2),y,z+.37), m, .08, seg=4)

ROOM_WALLS = ['#e9c9a0', '#d99a86', '#a9c1a4', '#e6d3b3', '#c7a3b8', '#9db6d6', '#e2b26a', '#d8c7b8']
WARM = ['#ffcb94', '#ffd2a2', '#ffc081', '#ffdab2']

def room_shell(cx, cz, wall):
    y0, y1 = WALL_T, WALL_T+RD; w = mat(wall, 'plaster'); f, t = cz-RH/2, cz+RH/2; a, b = cx-RW/2, cx+RW/2
    def q(pts, m):
        bm = bmesh.new(); bm.faces.new([bm.verts.new(p) for p in pts]); from_bm(bm, 'shell', m)
    q([(a,y1,f),(b,y1,f),(b,y1,t),(a,y1,t)], w); q([(a,y0,f),(a,y1,f),(a,y1,t),(a,y0,t)], w); q([(b,y1,f),(b,y0,f),(b,y0,t),(b,y1,t)], w)
    q([(a,y0,f),(b,y0,f),(b,y1,f),(a,y1,f)], mat('#b98556', 'wood')); q([(a,y1,t),(b,y1,t),(b,y0,t),(a,y0,t)], mat('#f2e8da'))
    box((RW, .03, .14), (cx, y0+RD-.02, f+.07), mat('#f4ead8'), .008, seg=1)

def room(c, r, rnd):
    cx, cz = (c-(COLS-1)/2)*PX, -(r-1)*PZ
    f0 = cz - RH/2 + .03; back = WALL_T + RD - .05; o0, o1 = cz-OH/2, cz+OH/2
    if (c, r) == HERO:
        room_shell(cx, cz, '#f0c58f')
        pendant(cx-.12, 1.35, cz+RH/2, cz+.52, '#f6efe2', 1.25, 'rooms', 95, '#ffcf98')
        # a wall map with a delivery route, and parcels: she plans routes
        picture(cx+.1, back, cz+.28, 1.35, .98, '#f7f1e6', '#a9cbb5')
        mx, mz, my = cx+.1, cz+.28, back-.045
        for (dx, dz, w, h) in [(-.42,.2,.32,.28),(.0,.28,.3,.16),(.38,.14,.26,.36),(-.3,-.24,.46,.2),(.25,-.26,.4,.18)]:
            box((w,.012,h), (mx+dx,my+.012,mz+dz), mat('#dfe9c9'), .003, seg=1)
        route = [(-.45,-.26),(-.2,-.04),(-.32,.22),(.06,.12),(.2,-.2),(.46,-.06),(.42,.28)]
        tube([(mx+a, my-.012, mz+b) for a, b in route], .014, mat('#e4502e'), 8)
        for i, (a, b) in enumerate(route): ball(.042 if i in (0, 6) else .03, (mx+a, my-.03, mz+b), mat('#1656f0' if i in (0, 6) else '#e4502e'), sub=2)
        box((2.3,.5,.06), (cx, back-.27, cz-.62), mat('#a8683c','wood'), .015)
        books(cx-1.05, back-.26, cz-.59, .62, rnd)
        plant((cx+.98, back-.3, cz-.59), .8, '#3f74c9', 'bush', rnd)
        for (dx, dz, s) in [(.12, 0, .34), (.46, 0, .26), (.16, .34, .24)]:
            box((s,s*.9,s*.95 if dz == 0 else s*.8), (cx+dx, back-.27, cz-.59+dz+(s*.95 if dz == 0 else s*.8)/2-(0 if dz == 0 else .01)), mat('#cf9a63'), .012); box((s*.18,s*.92,s*.97 if dz == 0 else s*.82), (cx+dx, back-.27, cz-.59+dz+(s*.95 if dz == 0 else s*.8)/2-(0 if dz == 0 else .01)), mat('#f1dcb8'), .006)
        cat((cx-.42, .1, o0+.045), 1.12, '#f6f1e8', 1)
        plant((cx+.66, .1, o0+.042), .62, '#e4704a', 'bush', rnd)
        curtain(cx-OW/2-.1, cx-OW/2+.36, o0-.15, o1+.05, WALL_T+.14, mat('#fff3df'), 4)
        curtain(cx+OW/2+.1, cx+OW/2-.3, o0-.15, o1+.05, WALL_T+.14, mat('#fff3df'), 4)
        return
    room_shell(cx, cz, ROOM_WALLS[(c*3+r*5) % len(ROOM_WALLS)])
    warm = rnd.choice(WARM); style = (c*2 + r*3) % 6; cool = (c, r) in ((0,1),(5,2),(2,3))
    lc = '#8fb8ff' if cool else warm; p = 40 if cool else rnd.uniform(38, 58)
    if style in (0, 3): pendant(cx+rnd.uniform(-.4,.4), 1.4, cz+RH/2, cz+.62, rnd.choice(['#e4704a','#f2c14e','#f6efe2','#4a79c4']), 1.15, 'rooms', p, lc)
    else: floor_lamp(cx+rnd.choice([-.62,.62]), back-.5, f0, 1.65, '#ffe0b0', 'rooms', p, lc)
    if style in (1, 4, 2): sofa(cx+rnd.uniform(-.25,.25), back-.45, f0, 1.5, rnd.choice(['#5b86c6','#c96a52','#7ea58a','#d9a441']))
    if style in (0, 5, 3):
        box((1.9,.32,.05), (cx, back-.17, cz+.28), mat('#a8683c','wood'), .01); books(cx-.9, back-.17, cz+.305, 1.0, rnd); plant((cx+.6, back-.18, cz+.305), .6, '#f3e6cf', 'trail', rnd)
        box((1.9,.32,.05), (cx, back-.17, cz-.42), mat('#a8683c','wood'), .01); books(cx-.2, back-.17, cz-.395, 1.0, rnd)
    else:
        picture(cx+rnd.uniform(-.25,.25), back, cz+.45, .8, .62, '#f7f1e6', rnd.choice(['#f2c9a8','#9fc0e8','#e58f7a']), [(-.1,.02,.13,'#f2b84b'),(.12,-.1,.09,'#28406e')])
    if rnd.random() < .55: plant((cx+rnd.choice([-.62,.6]), .1, o0+.042), rnd.uniform(.62,.9), rnd.choice(['#e07a4f','#f3e6cf','#4a79c4']), rnd.choice(['bush','bush','tall']), rnd)
    k = (c*5 + r*7) % 5
    if k in (0, 3): blinds(cx, WALL_T+.1, o1, rnd.choice([.55,.9,1.35]), OW-.12, mat('#f0e6d6'))
    elif k in (1, 4):
        cm = mat(rnd.choice(['#e8b8a0','#dfe6ef','#f0dcb0','#9fb8d8']))
        curtain(cx-OW/2-.1, cx-OW/2+rnd.uniform(.35,.6), o0-.2, o1+.05, WALL_T+.14, cm, 4)
        if rnd.random() < .7: curtain(cx+OW/2+.1, cx+OW/2-rnd.uniform(.3,.55), o0-.2, o1+.05, WALL_T+.14, cm, 4)
    if (c, r) == (4, 2): cat((cx+.25, .1, o0+.045), 1.0, '#3a4358', -1)

FW = '#5f86bf'      # painted brick
TRIM = '#c4d3ea'
def facade(rnd):
    global GROUP
    GROUP = 'facade'
    W = COLS*PX + .9; top = PZ + PZ/2 + .35; bottom = -(ROWS-2)*PZ - PZ/2
    xs = [-W/2]; zs = [bottom]
    for c in range(COLS): cx = (c-(COLS-1)/2)*PX; xs += [cx-OW/2, cx+OW/2]
    for r in reversed(range(ROWS)): cz = -(r-1)*PZ; zs += [cz-OH/2, cz+OH/2]
    xs.append(W/2); zs.append(top)
    bm = bmesh.new()
    def quad(p): bm.faces.new([bm.verts.new(q) for q in p])
    for i in range(len(xs)-1):
        for j in range(len(zs)-1):
            hole = i % 2 == 1 and j % 2 == 1
            a, b, d, e = xs[i], xs[i+1], zs[j], zs[j+1]
            if not hole: quad([(a,0,d),(b,0,d),(b,0,e),(a,0,e)])
            else:
                T = WALL_T
                quad([(a,0,d),(a,T,d),(b,T,d),(b,0,d)]); quad([(a,0,e),(b,0,e),(b,T,e),(a,T,e)])
                quad([(a,0,d),(a,0,e),(a,T,e),(a,T,d)]); quad([(b,0,d),(b,T,d),(b,T,e),(b,0,e)])
    for s in (-1, 1): quad([(s*W/2,0,bottom),(s*W/2,4,bottom),(s*W/2,4,top),(s*W/2,0,top)][::s])
    from_bm(bm, 'wall', mat(FW, 'brick'))
    trim = mat(TRIM, 'plaster'); fr = mat('#eef3fb')
    for r in range(ROWS):
        for c in range(COLS):
            cx, cz = (c-(COLS-1)/2)*PX, -(r-1)*PZ; h0, h1 = cz-OH/2, cz+OH/2
            for k in (-1, 1): box((.17,.12,OH+.1), (cx+k*(OW/2+.085), -.03, cz), trim, .025)
            box((OW+.62,.2,.27), (cx,-.05,h1+.135), trim, .03); box((OW+.76,.28,.08), (cx,-.08,h1+.3), trim, .025)
            box((.24,.27,.36), (cx,-.06,h1+.15), trim, .03)
            box((OW+.55,.62,.12), (cx,.03,h0-.02), trim, .035)
            for k in (-1, 1): box((.14,.2,.2), (cx+k*(OW/2+.02),-.1,h0-.17), trim, .03)
            # sash
            y = .24
            for k in (-1, 1): box((.09,.09,OH), (cx+k*(OW/2-.045), y, cz), fr, .015)
            box((OW-.16,.084,.09), (cx,y,h1-.045), fr, .015); box((OW-.16,.084,.09), (cx,y,h0+.09), fr, .015)
            if (c, r) != HERO: box((OW-.16,.07,.06), (cx,y,cz+.42), fr, .012); box((.055,.07,.76), (cx,y,cz+.8), fr, .012)
            else: box((OW-.16,.07,.06), (cx,y,cz+.72), fr, .012)
            k = (c*7+r*4) % 9
            if k == 2 and (c, r) != HERO:   # flower box
                box((OW+.1,.3,.26), (cx,-.36,h0+.12), mat('#e07a4f'), .03)
                for i in range(16):
                    a = rnd.uniform(0,6.28); bx = cx-OW/2+.1+i*(OW-.2)/15
                    leaf((bx,-.36,h0+.22), (math.cos(a)*.6,math.sin(a)*.6,1), rnd.uniform(.2,.36), .13, mat(GREENS[i%4]), .5)
                    if i % 3 == 0:
                        fz = h0+.42+rnd.uniform(0,.12); tube([(bx+.02,-.4,h0+.2),(bx+.03,-.42,fz)], .012, mat('#4f8a5b'), 6)
                        ball(.062, (bx+.03,-.42,fz), mat(rnd.choice(['#ffd36b','#ff8f7a','#ffffff'])), (1,1,.75), sub=2)
            if k == 6 and (c, r) != HERO:   # small balcony rail
                box((OW+.5,.75,.1), (cx,-.35,h0-.06), trim, .03)
                box((OW+.46,.05,.05), (cx,-.7,h0+.68), mat('#24406f'), .012)
                for i in range(12): box((.03,.03,.68), (cx-(OW+.4)/2+i*(OW+.4)/11,-.7,h0+.34), mat('#24406f'), 0)
                for s in (-1,1): box((.04,.68,.05), (cx+s*(OW+.43)/2,-.36,h0+.68), mat('#24406f'), .01)
            if k == 4 and (c, r) != HERO:   # striped awning
                for i in range(8):
                    w = (OW+.5)/8; box((w,.95,.05), (cx-(OW+.5)/2+(i+.5)*w,-.42,h1+.16), mat('#f7f0e4' if i % 2 else '#e4704a'), .008, (math.radians(24),0,0), 1)
    for r in range(ROWS-1):
        z = -(r-1)*PZ - PZ/2 - .02; box((W+.1,.16,.14), (0,-.04,z), trim, .03)
    # cornice, dentils, roof
    zc = top
    box((W+.3,.4,.22), (0,-.08,zc), trim, .04); box((W+.8,.75,.16), (0,-.2,zc+.34), trim, .04); box((W+1.0,.95,.1), (0,-.27,zc+.47), trim, .03)
    n = 46
    for i in range(n): box((.17,.3,.16), (-W/2+(i+.5)*W/n,-.24,zc+.19), trim, .015, seg=1)
    box((W+.2,3.4,.3), (0,1.6,zc+.5), mat('#3a5688'), .02)
    box((W,.3,.55), (0,.15,zc+.75), mat(FW,'brick'), .03); box((W+.16,.42,.09), (0,.15,zc+1.05), trim, .025)
    for (x, w, h) in [(-7.6,1.3,1.6),(5.0,1.0,1.25)]:
        box((w,.8,h), (x,1.6,zc+.6+h/2), mat('#c8765a','brick'), .03); box((w+.2,1.0,.14), (x,1.6,zc+.62+h), trim, .03)
        for k in range(2): lathe([(.13,0),(.15,.32),(.12,.32),(.1,0)], (x+(k-.5)*w*.5,1.6,zc+.68+h), mat('#b8583e'), 16)
    # water tank
    tx, tz = -2.9, zc+.65
    for a in range(4): tube([(tx+.55*math.cos(a*1.571+.785),1.9+.55*math.sin(a*1.571+.785),tz),(tx+.48*math.cos(a*1.571+.785),1.9+.48*math.sin(a*1.571+.785),tz+.8)], .045, mat('#2f4a7a'))
    lathe([(0,.78),(.78,.78),(.8,.86),(.74,.88),(.72,1.75),(.84,1.77),(.05,2.3),(0,2.32)], (tx,1.9,tz), mat('#a8683c','wood'), 28)
    for z in (1.05,1.5): lathe([(.735,z),(.75,z),(.75,z+.04),(.735,z+.04)], (tx,1.9,tz), mat('#2f4a7a'), 28)
    plant((1.0,1.0,zc+1.0), 1.5, '#e07a4f','bush',rnd); plant((1.75,1.1,zc+1.0), 1.2, '#f3e6cf','tall',rnd); plant((8.2,.9,zc+1.0), 1.3, '#4a79c4','bush',rnd)
    tube([(3.1,1.4,zc+.6),(3.1,1.4,zc+2.2)], .025, mat('#2f4a7a'))
    for i in range(4): tube([(3.1-.42+.07*i,1.4,zc+1.55+.17*i),(3.1+.42-.07*i,1.4,zc+1.55+.17*i)], .016, mat('#2f4a7a'), 6)
    for x in (-W/2+.22, ): tube([(x,-.12,bottom),(x,-.12,zc-.15)], .07, mat('#4d70a8'), 12)

def rounded(w, h, r, n=7):
    out = []
    for (sx, sz, a0) in [(1,1,0),(-1,1,90),(-1,-1,180),(1,-1,270)]:
        for i in range(n):
            a = math.radians(a0+90*i/(n-1)); out.append((sx*(w/2-r)+r*math.cos(a), sz*(h/2-r)+r*math.sin(a)))
    return out

def rings(loops, material, name):
    """Skins closed loops of equal length, [(x, y, z), ...] each."""
    bm = bmesh.new(); L = [[bm.verts.new(p) for p in loop] for loop in loops]; n = len(L[0])
    for a, b in zip(L, L[1:]):
        for i in range(n): bm.faces.new((a[i], a[(i+1)%n], b[(i+1)%n], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return from_bm(bm, name, material)

SCREEN = (DEN_X, DEN_Y-.80, DEN_Z-.045+.02+.012+.125, .40, .25)
def den(rnd):
    """Your room: the wall round your window, a sill, a desk, a laptop with a hole for the live screen."""
    global GROUP
    GROUP = 'den'
    X, Y, h0, h1 = DEN_X, DEN_Y, DEN_Z, DEN_Z+1.2
    wall = mat('#b9c3d6','plaster'); w0, w1 = X-.98, X+.98; t = .24
    box((3,t,6), (w0-1.5,Y,h0), wall, 0); box((3,t,6), (w1+1.5,Y,h0), wall, 0)
    box((w1-w0+.1,t-.004,3), (X,Y,h1+1.5), wall, 0); box((w1-w0+.1,t-.004,3), (X,Y,h0-1.5), wall, 0)
    fr = mat('#f4efe6')
    for x in (w0, w1): box((.1,.32,h1-h0-.06), (x,Y,(h0+h1)/2-.03), fr, .02, seg=3); box((.045,.1,h1-h0-.05), (x+(.07 if x<X else -.07),Y+.03,(h0+h1)/2), fr, .012, seg=3)
    box((w1-w0+.2,.36,.1), (X,Y-.0,h1), fr, .02, seg=3); box((w1-w0-.19,.1,.045), (X,Y+.03,h1-.07), fr, .012, seg=3)
    box((w1-w0+.34,.5,.05), (X,Y-.18,h0-.02), fr, .018, seg=3)
    D = h0-.045
    box((5.0,3.1,.05), (X,Y-1.85,D-.025), mat('#b67a49','wood'), .018, seg=3)
    # a notebook and a pencil, in front
    box((.2,.27,.012), (X-.42,Y-1.12,D+.006), mat('#3f74c9'), .004, (0,0,.22)); box((.186,.256,.006), (X-.42,Y-1.12,D+.0145), mat('#f6f1e6'), .001, (0,0,.22), 1)
    tube([(X-.5,Y-1.2,D+.0245),(X-.36,Y-1.06,D+.0245)], .0058, mat('#f2c14e'), 6)
    sx, sy, sz, sw, sh = SCREEN; b = .008
    inner, outer = rounded(sw, sh, .006), rounded(sw+2*b, sh+2*b, .013); rim = rounded(sw+2*b+.005, sh+2*b+.005, .0155)
    P = lambda loop, y: [(sx+x, y, sz+z) for x, z in loop]
    rings([P(inner, sy+.003), P(inner, sy), P(outer, sy)], mat('#0d1526'), 'bezel')
    rings([P(outer, sy), P(outer, sy-.0025), P(rim, sy-.0012), P(rim, sy+.012)], mat('#ccd6e6'), 'rim')
    box((sw+2*b+.008,.27,.015), (sx,sy-.142,D+.0085), mat('#ccd6e6'), .006, seg=3)
    for r in range(4): box((sw*.84,.021,.004), (sx,sy-.045-.028*r,D+.0165), mat('#2b3852'), .0015, seg=1)
    lx, ly = X-.62, Y-.55
    lathe([(0,0),(.095,0),(.095,.012),(.02,.026),(0,.026)], (lx,ly,D), mat('#e4704a'), 32)
    tube([(lx,ly,D+.02),(lx-.05,ly,D+.25),(lx+.045,ly,D+.45)], .009, mat('#e4704a'), 12)
    ball(.016, (lx-.05,ly,D+.25), mat('#f6efe2'), sub=2)
    lathe([(0,.1),(.022,.1),(.036,.086),(.1,-.03),(.094,-.03),(.03,.075),(0,.08)], (lx+.075,ly,D+.44), mat('#e4704a'), 36, (0,math.radians(-20),0))
    ball(.028, (lx+.07,ly,D+.435), mat('#ffe2b0','plain',6.0), sub=2)
    light('POINT', (lx+.08,ly,D+.39), 7.0, '#ffc78c', 'lamp', .03)
    plant((X+.7,Y-.2,h0+.005), .62, '#3f74c9', 'bush', rnd); plant((X+.44,Y-.2,h0+.005), .34, '#e4704a', 'bush', rnd)
    lathe([(0,0),(.036,0),(.04,.085),(.034,.085),(.031,.01),(0,.01)], (X+.36,Y-.72,D), mat('#f2c14e'), 32)
    tube([(X+.397,Y-.72,D+.065),(X+.43,Y-.72,D+.06),(X+.434,Y-.72,D+.035),(X+.396,Y-.72,D+.02)], .0065, mat('#f2c14e'), 10)
    for i,(w,c) in enumerate([(.24,'#28406e'),(.22,'#f3e6cf'),(.19,'#c96a52')]): box((w,.16,.03), (X-.62,Y-.2,h0+.021+i*.0305), mat(c), .005, (0,0,.09*(i-1)))
    curtain(w0-.4, w0+.17, h0-.3, h1+.3, Y-.26, mat('#e8d9c4'), 5, .035); curtain(w1+.4, w1-.13, h0-.3, h1+.3, Y-.26, mat('#e8d9c4'), 4, .035)
    light('AREA', (sx,sy-.02,sz), 2.4, '#cfe0ff', 'screen', sw, (math.radians(-90),0,0), sh)

def dusk():
    w = bpy.data.worlds.new('dusk'); bpy.context.scene.world = w; w.use_nodes = True; nt = w.node_tree
    bg = next(n for n in nt.nodes if n.type == 'BACKGROUND')
    co = nt.nodes.new('ShaderNodeTexCoord'); sp = nt.nodes.new('ShaderNodeSeparateXYZ'); ramp = nt.nodes.new('ShaderNodeValToRGB')
    mr = nt.nodes.new('ShaderNodeMapRange'); mr.inputs['From Min'].default_value = -.3
    e = ramp.color_ramp.elements; e[0].color = srgb('#38527f'); e[1].color = srgb('#7fa8ea'); m = ramp.color_ramp.elements.new(.3); m.color = srgb('#c9b2b8')
    nt.links.new(co.outputs['Generated'], sp.inputs[0]); nt.links.new(sp.outputs['Z'], mr.inputs['Value']); nt.links.new(mr.outputs['Result'], ramp.inputs[0]); nt.links.new(ramp.outputs[0], bg.inputs['Color'])
    bg.inputs['Strength'].default_value = .62
    light('SUN', (0,0,20), 1.5, '#a9c4ff', 'dusk', math.radians(14), (math.radians(48),0,math.radians(-38)))
    light('SUN', (0,0,20), .55, '#ffab80', 'dusk', math.radians(8), (math.radians(80),0,math.radians(62)))
    return bg

def build(with_den=True, seed=7):
    global GROUP
    bpy.ops.wm.read_factory_settings(use_empty=True)
    MATS.clear(); OBJS.clear(); LIGHTS.clear()
    rnd = random.Random(seed)
    bg = dusk(); facade(rnd)
    GROUP = 'rooms'
    for r in range(ROWS):
        for c in range(COLS): room(c, r, random.Random(seed*100+r*10+c))
    if with_den: den(rnd)
    s = bpy.context.scene; s.render.engine = 'CYCLES'; s.cycles.device = 'CPU'; s.view_settings.view_transform = 'Standard'
    return bg
