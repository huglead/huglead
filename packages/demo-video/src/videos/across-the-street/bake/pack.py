"""Turns the raw bakes into the video's assets: webp light textures and gzipped quantised meshes."""
import os, gzip
import numpy as np
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', '..', '..', '..', 'out', 'across-the-street-bake'); DST = os.path.join(HERE, '..', 'assets'); os.makedirs(DST, exist_ok=True)
# the light value that becomes white, and the size of the stored picture; the shaders in lighting.ts use the same peaks
PEAK = {'facade-dusk': (1.0, 1.0), 'facade-rooms': (2.0, .5), 'rooms-dusk': (.5, .5), 'rooms-rooms': (2.5, 1.0), 'den-dusk': (1.0, .5), 'den-lamp': (2.0, .5), 'den-screen': (1.0, .5)}
def enc(a): return np.where(a <= .0031308, a*12.92, 1.055*np.power(np.maximum(a, 1e-9), 1/2.4)-.055)
for name, (peak, scale) in PEAK.items():
    p = f'{SRC}/{name}.npy'
    if not os.path.exists(p): continue
    a = np.load(p).astype(np.float32)[::-1]
    print(name, 'p99', np.percentile(a, 99), 'p99.9', np.percentile(a, 99.9))
    if scale < 1:
        k = int(1/scale); h, w, _ = a.shape; a = np.minimum(a, peak).reshape(h//k, k, w//k, k, 3).mean((1, 3))
    im = Image.fromarray((np.clip(enc(np.clip(a/peak, 0, 1)), 0, 1)*255+.5).astype(np.uint8)); im.save(f'{DST}/{name}.webp', quality=90, method=6); print('  ', im.size, os.path.getsize(f'{DST}/{name}.webp')//1024, 'KB')
for name in ('facade', 'rooms', 'den'):
    p = f'{SRC}/{name}-mesh.npz'
    if not os.path.exists(p): continue
    d = np.load(p); v, i = d['v'], d['i']; lo, size = v[:, :3].min(0), np.ptp(v[:, :3], 0)
    q = np.zeros((len(v), 6), np.uint16); q[:, :3] = np.round((v[:, :3]-lo)/size*65535); q[:, 3:5] = np.round(np.clip(v[:, 3:5], 0, 1)*65535)
    raw = np.array([len(v), len(i)], np.uint32).tobytes()+np.concatenate([lo, size]).astype(np.float32).tobytes()+q.tobytes()+i.astype(np.uint32).tobytes()
    with open(f'{DST}/{name}.mesh', 'wb') as f: f.write(gzip.compress(raw, 9, mtime=0))
    print(name, len(v), len(i)//3, os.path.getsize(f'{DST}/{name}.mesh')//1024, 'KB')
