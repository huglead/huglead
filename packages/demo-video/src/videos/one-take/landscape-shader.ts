export const VERTEX_SHADER = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

export const FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler2D;

out vec4 color;

uniform sampler2D lines;
uniform sampler2D farTone;
uniform sampler2D middleTone;
uniform sampler2D nearTone;
uniform sampler2D noise;

uniform vec2 frame;
uniform vec3 zenith;
uniform vec3 high;
uniform vec3 low;
uniform vec3 horizon;
uniform vec3 glow;
uniform vec3 shadow;
uniform vec3 lit;
uniform vec3 mist;
uniform vec3 sun;
uniform float warmth;
uniform float turn;
uniform float focus;
uniform vec4 farPlace;
uniform vec4 middlePlace;
uniform vec4 nearPlace;
uniform float skyline;

const float LINES_WIDTH = 3400.0;
const float TONE_TOP = 640.0;
const float TONE_DEPTH = 1000.0;

float ridgeAt(float x, int row) {
  float along = clamp(x, 0.0, LINES_WIDTH - 2.0);
  int left = int(floor(along));
  vec4 a = texelFetch(lines, ivec2(left, row), 0);
  vec4 b = texelFetch(lines, ivec2(left + 1, row), 0);
  float from = (a.r * 255.0 * 256.0 + a.g * 255.0) / 16.0;
  float until = (b.r * 255.0 * 256.0 + b.g * 255.0) / 16.0;
  return mix(from, until, fract(along));
}

float grain(vec2 at) {
  return fract(52.9829189 * fract(dot(at, vec2(0.06711056, 0.00583715))));
}

vec3 airAt(vec2 at) {
  float rise = (skyline - at.y) / 1080.0;
  vec3 air = mix(horizon, low, smoothstep(-0.04, 0.2, rise));
  air = mix(air, high, smoothstep(0.1, 0.58, rise));
  air = mix(air, zenith, smoothstep(0.42, 1.05, rise));
  vec2 away = (at - sun.xy) / vec2(1050.0, 470.0);
  float near = exp(-dot(away, away));
  vec3 warm = glow * near * warmth * sun.z;
  return mix(1.0 - (1.0 - air) * (1.0 - warm * 0.55), glow, near * warmth * sun.z * 0.3);
}

vec3 withSun(vec3 air, vec2 at) {
  float away = distance(at, sun.xy);
  float halo = exp(-away / 170.0) * 0.6 + exp(-away / 560.0) * 0.34;
  float disc = exp(-pow(away / 50.0, 2.6));
  vec3 warm = mix(vec3(1.0), glow, 0.62 * warmth);
  air = mix(air, warm, clamp(halo * sun.z, 0.0, 1.0));
  return mix(air, vec3(1.0, 0.985, 0.94), disc * sun.z);
}

vec3 withClouds(vec3 air, vec2 at) {
  vec2 stretch = vec2(at.x / 3100.0 + turn, at.y / 760.0);
  float bank = texture(noise, stretch).r;
  float wisps = texture(noise, stretch * vec2(2.0, 3.0) + vec2(0.0, 0.37)).r;
  float cover = smoothstep(0.5, 0.86, bank * 0.72 + wisps * 0.34);
  float height = smoothstep(0.02, 0.2, (skyline - at.y) / 1080.0);
  float toward = exp(-distance(at, sun.xy) / 900.0) * sun.z;
  vec3 lining = mix(mix(low, vec3(1.0), 0.45), glow, toward * warmth * 0.8);
  return mix(air, lining, cover * height * 0.42);
}

vec3 withRidge(vec3 behind, vec2 at, vec4 place, int row, sampler2D tones, vec2 range, vec3 look) {
  vec2 photo = (at - frame * 0.5) / place.z + place.xy;
  float depth = photo.y - ridgeAt(photo.x, row);
  float edge = place.w / place.z;
  float cover = smoothstep(-edge, edge, depth);

  if (cover <= 0.0) {
    return behind;
  }

  float raw = texture(tones, vec2(photo.x / LINES_WIDTH, (photo.y - TONE_TOP) / TONE_DEPTH)).r;
  float tone = clamp((raw - range.x) / (range.y - range.x), 0.0, 1.0);
  vec3 land = mix(shadow, lit, tone * 0.86 + 0.04);
  vec3 air = airAt(vec2(at.x, min(at.y, skyline - 30.0)));

  land = mix(land, air, look.x);

  float drift = texture(noise, vec2(photo.x / 1900.0 + turn * look.z, photo.y / 900.0 + look.x)).r;
  float bank = smoothstep(look.y * 0.25, look.y, depth + (drift - 0.5) * look.y * 0.9);
  land = mix(land, mix(mist, air, 0.35), bank * 0.78);

  float facing = exp(-distance(at, sun.xy) / 520.0) * warmth * sun.z;
  land = mix(land, air, facing * 0.5 * exp(-max(depth, 0.0) / 210.0));
  land += glow * facing * 0.2 * exp(-max(depth, 0.0) / 3.5);

  return mix(behind, land, cover);
}

void main() {
  vec2 at = vec2(gl_FragCoord.x, frame.y - gl_FragCoord.y);
  vec3 view = withSun(withClouds(airAt(at), at), at);

  view = withRidge(view, at, farPlace, 0, farTone, vec2(0.70, 0.95), vec3(0.56, 330.0, 1.0));
  view = withRidge(view, at, middlePlace, 1, middleTone, vec2(0.64, 0.86), vec3(0.33, 520.0, 2.0));
  view = withRidge(view, at, nearPlace, 2, nearTone, vec2(0.42, 0.84), vec3(0.08, 760.0, 3.0));

  float floor = texture(noise, vec2(at.x / 2600.0 - turn * 2.0 + nearPlace.x / 2200.0, at.y / 700.0)).r;
  float veil = smoothstep(0.62, 1.12, at.y / frame.y + (floor - 0.5) * 0.34);
  view = mix(view, mix(mist, vec3(1.0), 0.18), veil * 0.7);

  color = vec4(clamp(view, 0.0, 1.0) + (grain(gl_FragCoord.xy) - 0.5) / 160.0, 1.0);
}`;
