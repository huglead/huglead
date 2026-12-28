const COMMON = `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp int;
#define F 2215.0
#define HY 640.0
#define EYE 0.62
#define Z0 3.0
#define L 6.4
#define NZ 110
#define PEN .0036
float ss(float a, float b, float x) {
  x = clamp((x - a) / (b - a), 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}
`;

const NOISE = `uniform sampler2D tNoise;
float n2(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return textureLod(tNoise, (i + f + 0.5) / 256.0, 0.0).r;
}
float n3(vec3 p) {
  vec3 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  vec2 r = textureLod(tNoise, (i.xy + f.xy + mod(i.z * vec2(37.0, 91.0), 256.0) + 0.5) / 256.0, 0.0).rg;
  return mix(r.x, r.y, f.z);
}
float fbm(vec2 p, int o) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < o; i++) {
    s += a * n2(p);
    n += a;
    p = vec2(1.6 * p.x + 1.2 * p.y + 3.1, -1.2 * p.x + 1.6 * p.y + 7.3);
    a *= 0.5;
  }
  return s / n;
}
float fb3(vec3 p, int o) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < o; i++) {
    s += a * n3(p);
    n += a;
    p = vec3(1.7 * p.x + 1.05 * p.z + 1.3, p.y * 2.02 + 3.9, -1.05 * p.x + 1.7 * p.z + 5.7);
    a *= 0.52;
  }
  return s / n;
}

float fb3b(vec3 p, float w, int o) {
  float s = 0.0, a = 0.5, n = 0.0;
  w *= w * 3.0;
  for (int i = 0; i < o; i++) {
    s += a * (n3(p) - 0.5) * inversesqrt(1.0 + w);
    n += a;
    w *= 4.0;
    p = vec3(1.7 * p.x + 1.05 * p.z + 1.3, p.y * 2.02 + 3.9, -1.05 * p.x + 1.7 * p.z + 5.7);
    a *= 0.52;
  }
  return s / n;
}
`;

const SLICES = `uniform float uSlices[NZ + 1];
uniform vec3 uSliceRanges;
float kOf(float z) {
  return z < 3.3 ? uSliceRanges.x * log(z / 1.5) / log(2.2) : z < 9.4
      ? uSliceRanges.x + uSliceRanges.y * log(z / 3.3) / log(9.4 / 3.3)
      : uSliceRanges.x + uSliceRanges.y + uSliceRanges.z * log(z / 9.4) / log(60.0 / 9.4);
}
`;

const VIEW = `uniform vec4 uView;
uniform vec2 uEye;
uniform vec4 uShadeA, uShadeB;
float quiet1(vec2 P, vec4 q) {
  vec2 a = (P - q.xy) * q.z * vec2(1.0, 2.6);
  float d = dot(a, a);
  return q.w * exp(-d * d * 0.7);
}
float quiet(vec2 P) {
  return max(quiet1(P, uShadeA), quiet1(P, uShadeB));
}
`;

export const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const PACK = `${COMMON}
uniform sampler2D tNormal, tCover, tAlbedo, tMask, tSunA, tSunB, tDepth;
uniform int uPart;
out vec4 o;
float dl(ivec2 p) {
  vec2 v = floor(texelFetch(tDepth, clamp(p, ivec2(0), textureSize(tDepth, 0) - 1), 0).rg * 255.0 + 0.5);
  return (v.x * 256.0 + v.y) / 8191.0;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (uPart == 0) o = vec4(texelFetch(tNormal, p, 0).rgb, texelFetch(tCover, p, 0).r);
  else if (uPart == 1) {
    vec3 a = texelFetch(tAlbedo, p, 0).rgb;
    o = vec4(mix(a / 12.92, pow((a + 0.055) / 1.055, vec3(2.4)), step(0.04045, a)),
        texelFetch(tMask, p, 0).r);
  } else if (uPart == 2) o = vec4(texelFetch(tSunA, p, 0).rgb, texelFetch(tMask, p, 0).g);
  else if (uPart == 3) o = vec4(texelFetch(tSunB, p, 0).rgb, texelFetch(tMask, p, 0).b);
  else {
    float d = dl(p), n = 2.0, s = d;
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
      float v = dl(p + ivec2(i, j));
      if (v > 0.0) {
        n = min(n, v);
        if (d == 0.0 && abs(i) < 2 && abs(j) < 2 && (s == 0.0 || v < s)) s = v;
      }
    }
    o = vec4(s > 0.0 ? exp(s * 4.0943446) : 0.0, n < 2.0 ? exp(n * 4.0943446) : 0.0, 0.0, 0.0);
  }
}
`;

const SEA = `uniform vec2 uSea;
uniform vec4 uDrift;
uniform vec2 uTurn;
uniform vec3 uWarp;
uniform vec4 uFills[2];
uniform vec2 uFillHeights;
vec2 swell(float x, float z) {
  float nf = 0.2 + 0.8 * ss(1.7, 3.6, z),
      r = 1.0 - abs(2.0 * fbm(vec2((x - uDrift.y) * 2.6, z * 2.2 + 3.0 + uTurn.x * 0.3), 4) - 1.0);
  float t = nf * 0.16 * (fbm(vec2((x - uDrift.x) * 1.1 + 5.0, z * 0.9 + uTurn.x * 0.2), 3) - 0.5)
      + nf * 0.15 * (r - 0.75);
  if (z < 14.0) t += nf * 0.034 * (fbm(vec2((x - uDrift.z) * 11.0, z * 9.0 + uTurn.y), 3) - 0.5) * 1.2;
  return vec2(t, r);
}
float top(float x, float z) {
  float wx = x, wz = z;
  if (uWarp.x > 0.0) {
    vec2 q = vec2(x - uDrift.w, z);
    wx += uWarp.x * (n2(q * 1.7 + vec2(uWarp.y, 3.7)) - 0.5 + 0.6 * (n2(q * 3.9 + vec2(8.1, uWarp.z)) - 0.5));
    wz += uWarp.x
        * (n2(q * 1.5 + vec2(41.3, uWarp.z)) - 0.5 + 0.6 * (n2(q * 4.3 + vec2(uWarp.y, 17.9)) - 0.5));
  }
  vec2 s = swell(wx, wz);
  float t = uSea.x + s.x;
  for (int i = 0; i < 2; i++) if (uFillHeights[i] > 0.0) {
    vec2 a = (vec2(x, z) - uFills[i].xy) / uFills[i].zw;
    t += uFillHeights[i] * exp(-dot(a, a));
  }
  if (uSea.y != 0.0) {
    float a = (x + 0.02 - 0.04 * (z - 6.0)) / 0.62;
    t += uSea.y * (0.3 + 0.12 * (s.y - 0.6)) * exp(-a * a) * ss(3.4, 4.6, z) * ss(10.5, 8.0, z);
  }
  t -= 0.12 * ss(2.6, 1.6, z);
  return max(t, t + (0.405 - uSea.x) * 1.15 * ss(3.9, 2.7, z) * ss(0.62, 0.2, abs(x)));
}
`;

export const SEA_TOP = `${COMMON}
${NOISE}
${SLICES}
${VIEW}
${SEA}
uniform vec2 uColumnMap;
out vec4 o;
void main() {
  float z = uSlices[int(gl_FragCoord.y)], X = uView.x + (gl_FragCoord.x - uColumnMap.x) * uColumnMap.y;
  o = vec4(top(uEye.x + (X - 720.0) / F * z, z) - 0.4, 0.0, 0.0, 1.0);
}
`;

export const COLUMNS = `${COMMON}
${NOISE}
${SLICES}
${VIEW}
uniform sampler2D tSeaTop, tGround, tShadow;
uniform vec2 uColumnMap;
uniform vec4 uSunPath;
uniform vec2 uShadowEdge;
uniform float uFogRelief;
uniform vec4 uPatches;
uniform vec4 uRelief;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
float tp(float X, float z) {
  vec2 n = vec2(textureSize(tSeaTop, 0));
  return textureLod(tSeaTop, vec2(((X - uView.x) / uColumnMap.y + uColumnMap.x) / n.x, (kOf(z) + 0.5) / n.y),
      0.0).r;
}
void main() {
  int k = int(gl_FragCoord.y);
  float z = uSlices[k], X = uView.x + (gl_FragCoord.x - uColumnMap.x) * uColumnMap.y,
      x = uEye.x + (X - 720.0) / F * z, t = texelFetch(tSeaTop, ivec2(gl_FragCoord.xy), 0).r,
      up = max(0.0, uSunPath.z), o = 0.0;
  float op = 1.0;
  if (uSunPath.w > -1.5 && uFogRelief > 0.0) {
    op = 0.0;
    const float D[5] = float[5](0.03, 0.07, 0.16, 0.36, 0.8);
    for (int j = -1; j < 2; j++) {
      float xj = x + float(j) * 9.0 / F * z, tj = j == 0 ? t : tp(720.0 + F * (xj - uEye.x) / z, z);
      o = 0.0;
      for (int i = 0; i < 5; i++) {
        float d = D[i], zz = z + uSunPath.y * d;
        o = max(o, (tp(720.0 + F * (xj + uSunPath.x * d - uEye.x) / zz, zz) - tj - d * up)
            / (0.015 + 0.09 * d));
      }
      o *= uFogRelief;
      op += (j == 0 ? 0.4 : 0.3) / (1.0 + 1.6 * o * o + 0.4 * o);
    }
    op = mix(1.0, op, ss(-1.5, -0.3, uSunPath.w));
  }
  vec2 g = vec2(x / L + 0.5, (z - Z0) / L);
  bool in_ = z > 3.0 && z < 9.4;
  vec2 s = in_ ? textureLod(tShadow, g, 0.0).rg : vec2(z < 6.0 ? uShadowEdge.x : uShadowEdge.y, 12.0);
  float cs = 0.0;
  if (uPatches.z > 0.0) {
    float n = fbm(vec2(x - uPatches.x, z * 0.75 - uPatches.y) * 1.05 + vec2(31.7, 12.3), 4);
    cs = ss(0.47, 0.66, n) * uPatches.z;
  }
  float re = 0.0;
  if (uRelief.x > 0.0) {
    float a = 0.0;
    for (int i = 0; i < 3; i++) {
      float d = float[3](0.05, 0.12, 0.26)[i], w = F * d / z;
      a += 0.5 * (tp(X - w, z) + tp(X + w, z)) - t;
    }
    vec2 q = vec2(x - uRelief.y, z - uRelief.z);
    q += 0.16 * (vec2(n2(q * 2.1 + vec2(uRelief.w, 3.0)), n2(q * 2.3 + vec2(9.0, uRelief.w))) - 0.5);
    re = uRelief.x
        * (clamp(a * 2.6, -0.1, 0.2) + 0.42 * (fbm(vec2(q.x * 1.7, q.y * 2.6 + uRelief.w * 0.3), 4) - 0.5));
  }
  o0 = vec4(t, in_ ? textureLod(tGround, g, 0.0).r : 0.0, s.r, max(0.02, s.g * PEN));
  o1 = vec4(op, cs, re, 1.0);
}
`;

export const RESOLVE = `${COMMON}
${VIEW}
uniform sampler2D tDepth, tNormal;
uniform vec2 uPixels;
out vec4 o;
uniform vec4 uMapCrop;
vec2 fold(vec2 s) {
  s -= uMapCrop.xy;
  return uMapCrop.zw - abs(uMapCrop.zw - abs(s));
}
float w1(vec2 s) {
  if (s.y < 0.0) return 0.0;
  ivec2 m = textureSize(tDepth, 0);
  float d = texelFetch(tDepth, clamp(ivec2(fold(s) * vec2(m) / uMapCrop.zw), ivec2(0), m - 1), 0).g;
  return d > 0.0 ? 1.0 / d : 0.0;
}
void main() {
  vec2 P = uView.xy + gl_FragCoord.xy / uPixels * uView.zw, s = P;
  if (uEye != vec2(0.0)) {
    vec2 S = vec2(-F * uEye.x, F * uEye.y);
    vec2 prev = P - S * 0.667;
    float w = 0.667;
    bool any = false;
    for (int i = 1; i <= 9; i++) {
      float wn = 0.667 * (1.0 - float(i) / 9.0);
      wn = wn * wn * 1.2 + wn * 0.2;
      wn = min(wn, 0.667);
      vec2 q = P - S * wn;
      float v = w1(q);
      if (v >= wn) {
        vec2 r = P - S * min(v, w);
        float vr = w1(r);
        if (vr >= wn * 0.985) {
          s = P - S * clamp(vr, wn, w);
        } else s = prev;
        any = true;
        break;
      }
      prev = q;
      w = wn;
    }
    if (!any) s = P;
  }
  if (s.y < 0.0) {
    o = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  s = fold(s);
  vec2 g = s / uMapCrop.zw;
  s += uMapCrop.xy;
  float c = textureLod(tNormal, g, 0.0).a;
  o = vec4(s - P, c > 0.998 ? 0.0 : textureLod(tDepth, g, 0.0).r, c > 0.002 ? 1.0 : 0.0);
}
`;

export const DEPTH_TILES = `${COMMON}
uniform sampler2D tSurface;
uniform vec2 uPixels, uFogPixels;
out vec4 o;
void main() {
  vec2 r = uPixels / uFogPixels;
  ivec2 a = ivec2(floor((gl_FragCoord.xy - 0.5) * r)), b = ivec2(ceil((gl_FragCoord.xy + 0.5) * r)),
      m = ivec2(uPixels) - 1;
  float lo = 99.0, hi = 0.0, sky = 0.0;
  for (int j = a.y; j < b.y; j++) for (int i = a.x; i < b.x; i++) {
    vec2 d = texelFetch(tSurface, min(ivec2(i, j), m), 0).ba;
    if (d.x > 0.0) {
      lo = min(lo, d.x);
      hi = max(hi, d.x);
    }
    sky = max(sky, d.y);
  }
  o = vec4(lo, hi, sky, 1.0);
}
`;

export const DEPTH_SPREAD = `${COMMON}
uniform sampler2D tTiles;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), m = textureSize(tTiles, 0) - 1;
  float lo = 99.0, hi = 0.0, sky = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec3 v = texelFetch(tTiles, clamp(p + ivec2(i, j), ivec2(0), m), 0).rgb;
    lo = min(lo, v.x);
    hi = max(hi, v.y);
    sky = max(sky, v.z);
  }
  o = vec4(lo, hi, sky, 1.0);
}
`;

export const FOG = `${COMMON}
${NOISE}
${SLICES}
${VIEW}
uniform sampler2D tColumns, tOpenness, tDepths;
uniform vec2 uColumnMap, uFogPixels;
uniform vec3 uSun, uSunlight, uAmbient;
uniform vec4 uDrift, uSunPath;
uniform vec2 uTurn;
uniform vec4 uFogLight;
uniform vec2 uClouds;
uniform vec2 uCloudDrift;
uniform float uSeaLevel;
uniform vec4 uSummit;
uniform vec2 uPatchStrength;
uniform vec3 uFogTint;
uniform float uSkyBounce;
uniform vec3 uCrestGlowFog;
layout(location = 0) out vec4 oA;
layout(location = 1) out vec4 oB;
layout(location = 2) out vec4 oS;
layout(location = 3) out vec4 oN;
float mie(float mu, float g) {
  return (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5);
}
float bn(float x, float y, float z) {
  return fb3(vec3(x * 5.0 - uCloudDrift.y * 7.0, y * 30.0 + 3.0 + x * 4.0, z * 9.0 + uTurn.x), 4);
}
float erf_(float x) {
  return sign(x) * sqrt(1.0 - exp(-1.2732 * x * x));
}
float G(float u) {
  return u <= 0.0 ? 0.0 : u >= 1.0 ? u - 0.5 : u * u * u * (1.0 - 0.5 * u);
}

float wisp(vec3 p, float g) {
  float lim = 0.46 - 0.13 * (uClouds.x - 0.5) + 0.35 * abs(p.y - 0.66) + 0.9 * max(0.0, p.y - g - 0.06)
      + 3.0 * max(0.0, p.y - g - 0.2) + 0.16 * ss(0.9, 1.25, p.y)
      + 3.0 * max(0.0, p.y - mix(0.91, 0.79, ss(-0.3, 0.3, p.x)));
  vec3 q = vec3((p.x - uCloudDrift.x) * 3.1 + 11.0, p.y * 5.5 - uTurn.y * 0.6, p.z * 2.6);
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * n3(q);
    if (i == 1) {
      if (s * 0.99794 + 0.17 < lim) return 0.0;
    }
    q = vec3(1.7 * q.x + 1.05 * q.z + 1.3, q.y * 2.02 + 3.9, -1.05 * q.x + 1.7 * q.z + 5.7);
    a *= 0.52;
  }
  float w = s * 0.99794 - lim;
  float bk = ss(0.399, 0.383, uSeaLevel);
  if (bk > 0.0) w -= 0.5 * bk * ss(0.6, 0.41, p.y);
  return w > 0.0 ? 9.0 * ss(0.0, 0.16, w) : 0.0;
}
float edge(vec3 p, float dz) {
  float w = 6.0 * dz;
  return fb3b(vec3((p.x - uDrift.z) * 9.0, p.y * 16.0 + uTurn.y, p.z * 6.0), w, 4);
}
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec2 P = uView.xy + gl_FragCoord.xy / uFogPixels * uView.zw;
  int col = px.x + int(uColumnMap.x);
  vec3 tile = texelFetch(tDepths, px, 0).rgb;
  bool sky = tile.z > 0.0;
  float zn = tile.y > 0.0 ? tile.x : 60.0, zf = tile.y > 0.0 ? tile.y : 60.0, zend = sky ? 60.0 : zf;
  float dx = (P.x - 720.0) / F, dy = (HY - P.y) / F, ln = sqrt(1.0 + dx * dx + dy * dy), ey = EYE + uEye.y,
      ph = 0.6 + 0.4 * (0.75 * mie(dot(vec3(dx, dy, 1.0), uSun) / ln, 0.5) + 0.25);
  vec4 A = texelFetch(tColumns, ivec2(col, 0), 0);
  A.x += 0.4;
  float z = uSlices[0], y = ey + dy * z, d = A.x - y, u = (d / 0.05 + 0.5) / 1.5, tr = 1.0;
  vec3 c = vec3(0.0);
  vec4 Fn = vec4(0.0, 0.0, 0.0, 1.0), Ff = Fn;
  bool gn = false, gf = false;
  float zc = zf;
  int k = 0;
  vec3 sunL = uSunlight * 0.3 * uFogLight.z * uFogLight.y, ambL = uAmbient * uFogLight.y * uFogTint;
  bool dark = uSunPath.w < -0.75;
  float qs = 1.0 - quiet(P);
  bool nearBan = abs(P.x - uSummit.w) < 310.0 && P.y < 340.0 && uClouds.y > 0.0;
  for (int it = 0; it < NZ; it++) {
    if (k >= NZ || z >= zend || tr < 0.004
        || (dy > 0.0 && y > 1.3 && d < -0.85 && !(nearBan && z < 6.9))) break;
    int st = 1;
    if (d < -0.34 && k + 3 <= NZ && (y > 1.3 || y - A.y > 0.5 || uSlices[k + 3] < 3.31)
        && !(nearBan && z > 4.6 && z < 6.9)) st = 3;
    int k1 = k + st;
    float z1 = uSlices[k1];
    if (st == 3) {
      float d3 = texelFetch(tColumns, ivec2(col, k1), 0).x + 0.4 - (ey + dy * z1);
      if (d3 > -0.34) {
        st = 1;
        k1 = k + 1;
        z1 = uSlices[k1];
      }
    }
    vec4 B = texelFetch(tColumns, ivec2(col, k1), 0);
    B.x += 0.4;
    float dz = z1 - z, y1 = ey + dy * z1, d1 = B.x - y1, x1 = uEye.x + dx * z1, n1 = 0.0;
    if (d1 > -0.095 && d1 < 0.105) {
      n1 = edge(vec3(x1, y1, z1), dz);
    }
    float u1 = (d1 / 0.05 + 1.7 * n1 + 0.5) / 1.5, du = u1 - u;
    float sea = 34.0 * (abs(du) < 1e-3 ? ss(0.0, 1.0, 0.5 * (u + u1)) : (G(u1) - G(u)) / du);
    float hz = uFogLight.x * 0.5
        * (exp(min(0.0, d) / 0.16) * step(-1.4, d) + exp(min(0.0, d1) / 0.16) * step(-1.4, d1));
    float zm = 0.5 * (z + z1), xm = uEye.x + dx * zm, ym = ey + dy * zm, g = 0.5 * (A.y + B.y), cloud = 0.0;
    if (uClouds.x > 0.0 && zm > 3.3 && zm < 9.4 && ym < 1.25 && ym > 0.4 && ym - g < 0.4 && ym - g > -0.05) {
      cloud = wisp(vec3(xm, ym, zm), g);
    }
    if (nearBan && zm > 5.0 && zm < 6.7 && ym > 1.5) {
      float bx = xm - uSummit.x + 0.004, bz = zm - uSummit.z;
      if (bx > -0.02 && bx < 0.62) {
        float R = 0.01 + 0.13 * bx,
            yc = uSummit.y - 0.006 + 0.09 * bx + 0.012 * sin(bx * 17.0 - uCloudDrift.y * 9.0),
            a = (ym - yc) / R, w = 0.8944 / (R * 1.7 + 0.03), h = 0.5 * dz * w, b = bz * w;
        if (a * a < 5.0 && abs(b) < 2.4 + h) {
          cloud += 13.0 * uClouds.y * exp(-bx / 0.17 - a * a * 0.8)
              * (0.8862 * (erf_(b + h) - erf_(b - h)) / (2.0 * h)) * ss(-0.02, 0.012, bx) * ss(0.6, 0.3, bx)
              * (0.12 + 0.633
              * (ss(0.4, 0.72, bn(bx, ym - yc, bz - dz * 0.33)) + ss(0.4, 0.72, bn(bx, ym - yc, bz))
              + ss(0.4, 0.72, bn(bx, ym - yc, bz + dz * 0.33))));
        }
      }
    }
    float q = hz + sea + cloud;
    if (zm > 9.0) q *= 0.4;
    float ds = dz * ln, od = q * ds, a = 1.0 - exp(-od);
    vec3 E = vec3(0.0);
    if (tr * a > 2e-5) {
      float f = min(0.5, 0.8 / max(od, 1e-3)), dl = mix(d, d1, f), yl = mix(y, y1, f), lit = 0.0, cs = 0.0;
      vec4 M = mix(A, B, f);
      vec3 C = mix(texelFetch(tOpenness, ivec2(col, k), 0).rgb, texelFetch(tOpenness, ivec2(col, k1), 0).rgb,
          f);
      cs = C.y;
      float cxw = ss(-0.07, 0.015, dl) * sea / (sea + cloud + 1e-4), soft = cloud / (sea + cloud + 1e-4);
      if (!dark) lit = ss(-M.w, M.w, yl - M.z - 0.4) * mix(1.0, C.x, cxw) * exp(-max(0.0, dl) * 14.0) * qs;
      E = sunL * (lit * ph * (1.0 - uPatchStrength.x * cs) + 0.012 * uSkyBounce * qs)
          + ambL * (0.3 + 0.7 * exp(-max(0.0, dl) * 16.0)) * (1.0 + 0.05 * soft)
          * (1.0 - uPatchStrength.y * cs) * (1.0 - C.z) * (0.7 + 0.3 * qs)
          + uCrestGlowFog * mix(C.x * C.x, 0.6, soft) * exp(-max(0.0, dl) * 22.0)
          * (0.35 + 0.65 * ss(1.8, 3.6, zm));
    }
    if (!gn && z1 >= zn) {
      float f = clamp((zn - z) / dz, 0.0, 1.0), b = 1.0 - exp(-od * f);
      Fn = vec4(c + tr * b * E, tr * (1.0 - b));
      gn = true;
    }
    if (!gf && z1 >= zf) {
      float f = clamp((zf - z) / dz, 0.0, 1.0), b = 1.0 - exp(-od * f);
      Ff = vec4(c + tr * b * E, tr * (1.0 - b));
      gf = true;
    }
    c += tr * a * E;
    float t1 = tr * (1.0 - a), lim = 0.07 * Fn.a;
    if (gn && zc == zf && t1 < lim && z1 < zf && tr > 1e-5) {
      zc = mix(z, z1, clamp(log(max(tr / lim, 1.0)) / max(od, 1e-4), 0.0, 1.0));
      zc = max(zc, zn + 0.02 * zn);
    }
    tr = t1;
    A = B;
    z = z1;
    y = y1;
    d = d1;
    u = u1;
    k = k1;
  }
  vec4 Fs = vec4(c, tr);
  if (!gn) Fn = Fs;
  if (!gf) Ff = Fs;
  Fn.rgb *= uFogLight.w;
  Ff.rgb *= uFogLight.w;
  Fs.rgb *= uFogLight.w;
  oA = Fn;
  oB = Ff;
  oS = Fs;
  oN = vec4(zn, min(zc, zf), zf - zn > 0.12 * zn ? 8.0 : 0.0, 1.0);
}
`;

export const SKY = `${COMMON}
${NOISE}
${VIEW}
uniform sampler2D tDome, tDepths;
uniform vec2 uSkyPixels, uFogPixels;
uniform vec3 uCirrus;
uniform vec3 uCirrusSun, uCirrusSky;
uniform vec3 uSkyLight;
uniform vec3 uLowSky, uHighSky;
uniform float uCirrusTurn, uCirrusVeil, uSkyHeight, uShadeSky;
uniform vec4 uCirrusGap;
out vec4 o;
void main() {
  vec2 P = uView.xy + gl_FragCoord.xy / uSkyPixels * uView.zw;
  float up = HY - P.y, Y = P.y;
  if (uSkyHeight > 642.0) {
    up = 642.0 * (1.0 - exp(-up / 642.0)) / (1.0 - exp(-uSkyHeight / 642.0));
    Y = HY - up;
  }
  float v = (1.0 - pow(max(0.0, up / 642.0), 0.625)) * 60.0;
  vec3 c = textureLod(tDome, vec2((P.x / 1440.0 * 48.0 + 0.5) / 49.0, (v + 0.5) / 61.0), 0.0).rgb
      * mix(uHighSky, uLowSky, ss(150.0, 470.0, Y));
  float dy = (HY - P.y) / F;
  if (dy >= 0.03 && Y >= 20.0 && uCirrus.x > 0.0
      && texelFetch(tDepths, ivec2(gl_FragCoord.xy / uSkyPixels * uFogPixels), 0).b > 0.0) {
    float d = 7.0 / (dy + 0.05), x = (P.x - 720.0) / F * d - uCirrus.z * 11.0 + 1.5;
    vec2 q = vec2(x * 0.95 + d * 0.31, d * 0.95 - x * 0.31);
    float bend = fbm(q * vec2(0.09, 0.07) + vec2(3.0, uCirrusTurn * 0.2), 3) - 0.5;
    q.y += bend * 7.0;
    q.x += bend * 3.0;
    float cov = fbm(q * vec2(0.07, 0.17) + vec2(4.3, 1.7), 4);
    q.y += (n2(q * vec2(0.35, 0.6) + vec2(1.0, 5.0)) - 0.5) * 0.9;
    float f1 = fbm(q * vec2(0.3, 1.5) + vec2(9.0, uCirrusTurn), 5),
        f2 = fbm(q * vec2(0.7, 5.0) + vec2(2.0, 7.0 + uCirrusTurn), 4), fib = 0.6 * f1 + 0.4 * f2;
    float m = (1.0
        - uCirrus.y * ss(372.0, 250.0, P.y) * ss(uCirrusGap.x, uCirrusGap.y, P.x)
        * ss(uCirrusGap.w, uCirrusGap.z, P.x)) * ss(20.0, 170.0, Y) * ss(600.0, 400.0, P.y);
    float k = ss(-0.02, 0.3, cov - 0.53 + (fib - 0.5) * 0.55 + 0.1 * (m - 1.0))
        * (0.3 + 1.0 * ss(0.34, 0.7, fib)) * m;
    k = 0.5 * uCirrus.x * k;
    k *= 1.0 - 0.94 * quiet(P);
    if (k > 0.0) c = c * (1.0 - k * 0.45 + k * uCirrusVeil) + k * (uCirrusSun + uCirrusSky);
  }
  o = vec4(c * mix(uSkyLight.x, uSkyLight.y, ss(40.0, 420.0, Y)) * uSkyLight.z * (1.0 - uShadeSky * quiet(P)),
      1.0);
}
`;

export const PICTURE = `${COMMON}
${NOISE}
${SLICES}
${VIEW}
uniform sampler2D tSurface, tNormal, tAlbedo, tSunFirst, tSunLast, tFogNear, tFogFar, tFogSky, tFogDepths,
    tSky, tDome, tBounce, tOpenness, tRidge;
uniform vec2 uPixels, uColumnMap, uPatchStrength;
uniform vec3 uSun, uSunlight, uAmbient, uAmbientX, uAmbientY, uAmbientZ, uWhiteBalance;
uniform vec4 uSunPath;
uniform vec3 uLight;
uniform vec4 uGrade;
uniform vec4 uMapCrop;
uniform vec2 uShadowSlope;
uniform vec3 uCrestGlow;
uniform vec3 uMistColour;
uniform vec4 uMistAreas[2];
uniform float uMistDrift;
uniform float uSaturation, uSkyBounce, uShadeGround;
out vec4 o;
float ridge(float z01) {
  float u = clamp(z01 * 256.0, 0.0, 255.999);
  int i = int(u);
  return mix(texelFetch(tRidge, ivec2(i, 0), 0).r, texelFetch(tRidge, ivec2(i + 1, 0), 0).r, fract(u));
}
float seg(float e, float a, float b, float v, float w) {
  return mix(v, w, (e - a) / max(b - a, 1e-5));
}
float sunVis(vec3 a, vec3 b) {
  float e = uLight.z;
  if (e < a.x) return 0.0;
  float v = e < a.y ? seg(e, a.x, a.y, 0.02, 0.2) : e < a.z ? seg(e, a.y, a.z, 0.2, 0.4) : e < b.x
      ? seg(e, a.z, b.x, 0.4, 0.6) : e < b.y ? seg(e, b.x, b.y, 0.6, 0.8) : e < b.z
      ? seg(e, b.y, b.z, 0.8, 0.98) : 0.98;
  return (v - 0.02) / 0.96;
}
uint h(uvec2 p) {
  uint n = p.x * 1597334677u ^ p.y * 3812015801u;
  n ^= n >> 15;
  n *= 2246822519u;
  n ^= n >> 13;
  n *= 3266489917u;
  return n ^ (n >> 16);
}
vec3 mist(vec3 c, vec2 P) {
  for (int i = 0; i < 2; i++) {
    vec2 q = (P - uMistAreas[i].xy) * uMistAreas[i].z;
    float d = length(q * vec2(1.0, 2.2));
    if (uMistAreas[i].w <= 0.0 || d > 3.0) continue;
    float n = fbm(vec2(q.x * 1.3 - uMistDrift, q.y * 3.4 + 0.3 * uMistDrift), 4);
    float k = uMistAreas[i].w * ss(1.55, 0.1, d * (0.72 + 0.9 * (1.0 - n)));
    c = mix(c, uMistColour * (0.86 + 0.28 * n), k);
  }
  return c;
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, uPixels.y - gl_FragCoord.y), uv = px / uPixels, P = uView.xy + uv * uView.zw;
  ivec2 ip = ivec2(px);
  vec3 r = texelFetch(tSurface, ip, 0).rgb;
  vec2 g = (P + r.xy - uMapCrop.xy) / uMapCrop.zw;
  vec4 N = texture(tNormal, g);
  float cover = r.z == 0.0 ? 1.0 : N.a;
  vec3 c = vec3(0.0);
  if (cover > 0.0) {
    vec4 f = texture(tFogSky, uv);
    c = cover * (texture(tSky, uv).rgb * f.a + f.rgb);
  }
  if (cover < 1.0) {
    float z = r.z, dx = (P.x - 720.0) / F, dy = (HY - P.y) / F, x = uEye.x + dx * z,
        y = EYE + uEye.y + dy * z;
    vec4 A = texture(tAlbedo, g), S1 = texture(tSunFirst, g);
    vec3 n = (N.rgb * 255.0 - 128.0) / 127.0;
    float ao = A.a, wrap = 0.35 * texture(tSunLast, g).a;
    float nl = max(0.0, (dot(n, uSun) + wrap) / (1.0 + wrap)), vis = 0.0, cs = 0.0;
    vec2 G = vec2(x / L + 0.5, (z - Z0) / L);
    {
      vec2 m = vec2(textureSize(tOpenness, 0));
      cs = texture(tOpenness,
          vec2(((P.x - uView.x) / uColumnMap.y + uColumnMap.x) / m.x, (kOf(max(z, 1.5)) + 0.5) / m.y)).g;
    }
    if (uSunPath.w > -0.75) {
      vis = sunVis(S1.rgb, texture(tSunLast, g).rgb);
      if (vis > 0.0 && z >= 3.0 && z <= 9.4) {
        float run = (x + L * 0.5) * sqrt(1.0 + uShadowSlope.x * uShadowSlope.x) + 12.0, w = run * PEN;
        vis = min(vis,
            ss(-w, w, y - ridge((z - Z0 + (x + L * 0.5) * uShadowSlope.x) / L) + run * uShadowSlope.y));
      }
    }
    float qt = quiet(P), lit = nl * vis * uLight.x * S1.a * (1.0 - uPatchStrength.x * cs) * (1.0 - qt),
        bo = z > 3.0 && z < 9.4 && uSunPath.w > -0.75 ? texture(tBounce, G).r * 0.55 * uLight.x * 0.318 : 0.0;
    vec3 e = max(vec3(0.0), uAmbient + uAmbientX * n.x + uAmbientY * n.y * 0.8 + uAmbientZ * n.z) * ao
        * (1.0 - uPatchStrength.y * cs)
        + uSunlight * (0.02 * uSkyBounce * (1.0 - n.y * 0.5) + bo) * min(1.0, ao * 1.3)
        + uCrestGlow * max(0.0, -n.x * 0.94 + 0.34 * n.y) * ao,
        v = A.rgb * (e * (1.0 - uShadeGround * qt) + uSunlight * lit * 0.318);
    vec3 far = 0.5
        * texture(tDome,
        vec2((P.x / 1440.0 * 48.0 + 0.5) / 49.0,
        (60.0 * (1.0 - pow(25.0 / 642.0, 0.625)) + 0.5) / 61.0)).rgb + 0.4 * uAmbient, t = exp(-vec3(0.01354,
        0.02355, 0.04903) * sqrt(1.0 + dx * dx + dy * dy) * z);
    vec4 f;
    vec3 fz = texture(tFogDepths, uv).rgb;
    if (fz.b < 0.35) f =
        mix(texture(tFogNear, uv), texture(tFogFar, uv),
        clamp((z - fz.r) / max(fz.g - fz.r, 1e-3), 0.0, 1.0));
    else {
      vec4 zz = vec4(texelFetch(tSurface, ip + ivec2(1, 0), 0).b, texelFetch(tSurface, ip - ivec2(1, 0), 0).b,
          texelFetch(tSurface, ip + ivec2(0, 1), 0).b, texelFetch(tSurface, ip - ivec2(0, 1), 0).b);
      zz = mix(zz, vec4(z), lessThanEqual(zz, vec4(0.0)));
      vec2 q = uv * vec2(textureSize(tFogNear, 0)) - 0.5, k = fract(q);
      ivec2 i0 = ivec2(floor(q)), m = textureSize(tFogNear, 0) - 1;
      f = vec4(0.0);
      for (int i = 0; i < 4; i++) {
        ivec2 s = ivec2(i & 1, i >> 1), t = clamp(i0 + s, ivec2(0), m);
        vec2 w = mix(1.0 - k, k, vec2(s)), e = texelFetch(tFogDepths, t, 0).rg;
        f += w.x * w.y
            * mix(texelFetch(tFogNear, t, 0), texelFetch(tFogFar, t, 0),
            (2.0 * clamp((z - e.x) / max(e.y - e.x, 1e-3), 0.0, 1.0)
            + dot(clamp((zz - e.x) / max(e.y - e.x, 1e-3), 0.0, 1.0), vec4(1.0))) / 6.0);
      }
    }
    f.a = clamp(f.a, 0.0, 1.0);
    c += (1.0 - cover) * ((v * t + far * 0.85 * (1.0 - t)) * uLight.y * f.a + max(f.rgb, 0.0));
  }
  c = mist(c, P);
  c *= (1.0 - uGrade.y * ss(730.0, 900.0, P.y)) * (1.0 - uGrade.z * ss(470.0, 90.0, P.y));
  c = pow(1.0 - exp(-c * uWhiteBalance), vec3(1.0 / 2.2));
  c = mix(c, c * c * (3.0 - 2.0 * c), uGrade.x);
  c = max(vec3(0.0), mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, uSaturation));
  uint q = h(uvec2(ip));
  float gr = float(q & 65535u) / 65535.0 + float(q >> 16) / 65535.0 - 1.0;
  o = vec4(c + uGrade.w * gr / 255.0, 1.0);
}
`;
