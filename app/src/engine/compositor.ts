/**
 * WebGL2 compositor. Draws an ordered list of layers into a canvas. The same class renders the live
 * preview and every exported frame, which is what guarantees preview = export.
 *
 * Per layer, the fragment shader runs: crop → chroma key → colour grade (exposure, white balance,
 * contrast, highlights/shadows, wheels, saturation, HSL, curves, LUT) → vignette → mask → opacity →
 * blend mode. Quad edges are anti-aliased in the shader, so results don't depend on MSAA support.
 *
 * Before that, a layer's stylised effects (RGB split, glitch, VHS, grain, bars, light leak, flare,
 * flash) run as full-frame passes over the source, in stack order. A moving layer with motion blur
 * is drawn once per shutter sample into a float buffer and the average is composited.
 */
import { curveTable, HSL_CENTRES, isIdentityCurve, wheelVector } from '../core/color';
import { HSL_RANGES, type BlendMode, type ChromaKey, type ColorGrade, type Crop, type Effects, type Mask } from '../core/model';
import type { LayerFx } from '../core/renderPlan';

/** Where a motion-blur sample puts the layer (canvas pixels / degrees). */
export interface LayerPose { x: number; y: number; scale: number; angle: number; opacity: number }

export type LayerSource = VideoFrame | ImageBitmap | HTMLCanvasElement | OffscreenCanvas;

/** A 3D LUT ready for upload: RGB floats, red fastest (the .cube order). */
export interface LutData { key: string; size: number; data: Float32Array }

export interface ImageLayer {
  kind: 'image';
  source: LayerSource;
  /** Intrinsic (unrotated) pixel size of the source. */
  width: number;
  height: number;
  /** Clockwise rotation needed to display the source upright. */
  rotation: 0 | 90 | 180 | 270;
  /** 'contain' fits inside the canvas; 'native' draws at the source's pixel size. */
  fit: 'contain' | 'native';
  /** User transform in canvas pixels / degrees. */
  x: number;
  y: number;
  scale: number;
  angle: number;
  opacity: number;
  effects?: Effects;
  /** Show only the left fraction of the canvas (wipe transition). */
  wipe?: number;
  grade?: ColorGrade;
  /** The LUT the grade refers to, once loaded (null = not loaded / none). */
  lut?: LutData | null;
  crop?: Crop;
  mask?: Mask;
  chroma?: ChromaKey;
  blend?: BlendMode;
  /** Reveal a centred circle (fraction of the canvas half-diagonal). */
  reveal?: number;
  /** Stylised effects, in order. */
  fx?: LayerFx[];
  /** Motion-blur poses; the layer is drawn at each and averaged. */
  samples?: LayerPose[];
  /** The source holds colour on its left half and a matte (grey) on its right; width/height are one half. */
  packed?: boolean;
}

export interface SolidLayer {
  kind: 'solid';
  color: [number, number, number];
  opacity: number;
}

export type Layer = ImageLayer | SolidLayer;

const VERT = `#version 300 es
in vec2 a_pos;            // unit quad, -0.5..0.5
uniform mat3 u_model;     // unit quad -> canvas pixels
uniform vec2 u_resolution;
uniform vec2 u_pad;       // quad growth (in quad units) so edge anti-aliasing has room
out vec2 v_uv;
void main() {
  vec2 pos = a_pos * (1.0 + 2.0 * u_pad);
  vec2 px = (u_model * vec3(pos, 1.0)).xy;
  vec2 clip = (px / u_resolution) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_uv = pos + 0.5;
}`;

const FRAG = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform sampler2D u_curves;
uniform sampler3D u_lut;
uniform sampler2D u_dst;
uniform vec2 u_resolution;
uniform float u_opacity;
uniform float u_reveal;      // < 0: off
uniform vec4 u_solid;        // a > 0: draw this colour instead of the texture
uniform float u_brightness, u_contrast, u_saturation, u_temperature, u_blur, u_vignette, u_wipe;
// geometry
uniform mat2 u_rot;          // texture space -> display space (source rotation)
uniform vec2 u_texSize, u_dispSize;
uniform vec4 u_crop;         // left, top, right, bottom
uniform int u_aa;            // anti-alias quad edges
// mask
uniform int u_maskShape;     // 0 none, 1 rectangle, 2 ellipse, 3 linear, 4 mirror
uniform vec4 u_mask;         // x, y, width, height
uniform float u_maskRot, u_maskFeather;
uniform int u_maskInvert;
// chroma key
uniform int u_key;
uniform vec3 u_keyColor, u_keyParams;   // similarity, smoothness, spill
// grade
uniform int u_grade;
uniform float u_exposure, u_tint, u_highlights, u_shadows;
uniform vec3 u_lift, u_gamma, u_gain;
uniform int u_hslOn;
uniform vec3 u_hsl[8];
uniform float u_hslCentre[8];
uniform int u_curvesOn;
uniform float u_lutMix, u_lutSize;
// blending
uniform int u_blend;         // 0 normal, 1 multiply, 2 screen, 3 overlay, 4 darken, 5 lighten, 6 add, 7 difference
out vec4 outColor;

const vec2 POISSON[12] = vec2[](
  vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696, 0.457), vec2(-0.203, 0.621),
  vec2(0.962, -0.195), vec2(0.473, -0.480), vec2(0.519, 0.767), vec2(0.185, -0.893),
  vec2(0.507, 0.064), vec2(0.896, 0.412), vec2(-0.322, -0.933), vec2(-0.792, -0.598));

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec2 cbcr(vec3 c) { return vec2(-0.1146 * c.r - 0.3854 * c.g + 0.5 * c.b, 0.5 * c.r - 0.4542 * c.g - 0.0458 * c.b); }

vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5, d = mx - mn;
  if (d < 1e-5) return vec3(0.0, 0.0, l);
  float s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
  float h = mx == c.r ? (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0) : mx == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0;
  return vec3(h * 60.0, s, l);
}
float hue2rgb(float p, float q, float t) {
  t = fract(t);
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}
vec3 hsl2rgb(vec3 h) {
  if (h.y < 1e-5) return vec3(h.z);
  float q = h.z < 0.5 ? h.z * (1.0 + h.y) : h.z + h.y - h.z * h.y, p = 2.0 * h.z - q, t = h.x / 360.0;
  return vec3(hue2rgb(p, q, t + 1.0 / 3.0), hue2rgb(p, q, t), hue2rgb(p, q, t - 1.0 / 3.0));
}

vec3 blendMode(vec3 s, vec3 d) {
  if (u_blend == 1) return s * d;
  if (u_blend == 2) return 1.0 - (1.0 - s) * (1.0 - d);
  if (u_blend == 3) return mix(2.0 * s * d, 1.0 - 2.0 * (1.0 - s) * (1.0 - d), step(0.5, d));
  if (u_blend == 4) return min(s, d);
  if (u_blend == 5) return max(s, d);
  if (u_blend == 6) return min(vec3(1.0), s + d);
  if (u_blend == 7) return abs(s - d);
  return s;
}

void main() {
  if (gl_FragCoord.x > u_wipe * u_resolution.x) discard;
  if (u_solid.a > 0.0) { outColor = vec4(u_solid.rgb, 1.0) * u_opacity; return; }

  // Display-space position (0..1 across the upright frame) for crop, mask and edges.
  vec2 d = (u_rot * ((v_uv - 0.5) * u_texSize)) / u_dispSize + 0.5;
  float cover = 1.0;
  if (u_aa == 1 || u_crop != vec4(0.0)) {
    vec2 lo = u_crop.xy, hi = 1.0 - u_crop.zw;
    vec2 fw = max(fwidth(d), vec2(1e-6));
    vec2 inside = min(d - lo, hi - d) / fw;
    cover = clamp(min(inside.x, inside.y) + 0.5, 0.0, 1.0);
    if (cover <= 0.0) discard;
  }

  vec2 uv = clamp(v_uv, 0.0, 1.0);
  vec4 c = texture(u_tex, uv);
  if (u_blur > 0.0) {
    float r = u_blur * 0.025;
    for (int i = 0; i < 12; i++) c += texture(u_tex, uv + POISSON[i] * r);
    c /= 13.0;
  }
  float alpha = c.a;
  vec3 rgb = c.a > 0.0 ? c.rgb / c.a : c.rgb;           // un-premultiply for colour maths

  if (u_key == 1) {
    float dist = distance(cbcr(rgb), cbcr(u_keyColor));
    float t0 = u_keyParams.x * 0.4, t1 = t0 + u_keyParams.y * 0.3 + 0.002;
    alpha *= smoothstep(t0, t1, dist);
    float spill = (1.0 - smoothstep(t0, t1 + u_keyParams.z * 0.3, dist)) * u_keyParams.z;
    rgb = mix(rgb, vec3(luma(rgb)), spill);
  }

  if (u_grade == 1) rgb *= exp2(u_exposure * 2.0);
  rgb += u_brightness * 0.3;
  rgb = (rgb - 0.5) * (1.0 + u_contrast) + 0.5;
  if (u_grade == 1) {
    float l = clamp(luma(rgb), 0.0, 1.0);
    rgb += u_shadows * 0.3 * (1.0 - smoothstep(0.0, 0.55, l));
    rgb += u_highlights * 0.3 * smoothstep(0.45, 1.0, l);
    rgb = clamp(rgb, 0.0, 1.0);
    rgb = rgb * (1.0 + u_gain) + u_lift * (1.0 - rgb);
    rgb = pow(max(rgb, 0.0), 1.0 / max(1.0 + u_gamma, vec3(0.05)));
  }
  float grey = luma(rgb);
  rgb = mix(vec3(grey), rgb, 1.0 + u_saturation);
  rgb += vec3(u_temperature * 0.08, u_temperature * 0.02, -u_temperature * 0.08);
  if (u_grade == 1) rgb += vec3(u_tint * 0.04, -u_tint * 0.08, u_tint * 0.04);
  if (u_hslOn == 1) {
    vec3 h = rgb2hsl(clamp(rgb, 0.0, 1.0));
    float shift = 0.0, sat = 0.0, lum = 0.0;
    float chroma = smoothstep(0.02, 0.25, h.y);
    for (int i = 0; i < 8; i++) {
      float dh = abs(mod(h.x - u_hslCentre[i] + 180.0, 360.0) - 180.0);
      float w = (1.0 - smoothstep(0.0, 45.0, dh)) * chroma;
      shift += w * u_hsl[i].x; sat += w * u_hsl[i].y; lum += w * u_hsl[i].z;
    }
    h.x = mod(h.x + shift * 30.0 + 360.0, 360.0);
    h.y = clamp(h.y * (1.0 + sat), 0.0, 1.0);
    h.z = clamp(h.z + lum * 0.25, 0.0, 1.0);
    rgb = hsl2rgb(h);
  }
  rgb = clamp(rgb, 0.0, 1.0);
  if (u_curvesOn == 1) {
    vec3 k = rgb * (255.0 / 256.0) + 0.5 / 256.0;
    rgb = vec3(texture(u_curves, vec2(k.r, 0.5)).r, texture(u_curves, vec2(k.g, 0.5)).g, texture(u_curves, vec2(k.b, 0.5)).b);
  }
  if (u_lutMix > 0.0) {
    vec3 k = rgb * ((u_lutSize - 1.0) / u_lutSize) + 0.5 / u_lutSize;
    rgb = mix(rgb, texture(u_lut, k).rgb, u_lutMix);
  }
  float dv = length(uv - 0.5) * 1.414;
  rgb *= 1.0 - u_vignette * smoothstep(0.35, 1.0, dv);
  rgb = clamp(rgb, 0.0, 1.0);

  if (u_maskShape > 0) {
    float aspect = u_dispSize.x / u_dispSize.y;
    vec2 m = (d - 0.5 - u_mask.xy) * vec2(aspect, 1.0);
    float cs = cos(u_maskRot), sn = sin(u_maskRot);
    m = mat2(cs, -sn, sn, cs) * m;
    vec2 hs = max(vec2(u_mask.z * aspect, u_mask.w) * 0.5, vec2(1e-4));
    float sd;
    if (u_maskShape == 1) { vec2 q = abs(m) - hs; sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); }
    else if (u_maskShape == 2) sd = (length(m / hs) - 1.0) * min(hs.x, hs.y);
    else if (u_maskShape == 3) sd = m.y;
    else sd = abs(m.y) - hs.y;
    float f = max(u_maskFeather * 0.5, fwidth(sd));
    float vis = 1.0 - smoothstep(-f, f, sd);
    alpha *= u_maskInvert == 1 ? 1.0 - vis : vis;
  }

  if (u_reveal >= 0.0) {
    float rr = length(gl_FragCoord.xy - 0.5 * u_resolution) / (0.5 * length(u_resolution));
    alpha *= 1.0 - smoothstep(u_reveal * 1.04 - 0.02, u_reveal * 1.04, rr);
  }
  alpha *= cover * u_opacity;
  if (u_blend != 0) rgb = blendMode(rgb, texture(u_dst, gl_FragCoord.xy / u_resolution).rgb);
  outColor = vec4(rgb * alpha, alpha);   // premultiplied
}`;

/** Full-frame passes: stylised effects over a source texture, and plain copies. */
const VERT_FS = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() { gl_Position = vec4(a_pos * 2.0, 0.0, 1.0); v_uv = a_pos + 0.5; }`;

const FRAG_FX = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_src;
uniform int u_type;          // 0 copy, 1 rgbSplit, 2 glitch, 3 vhs, 4 grain, 5 bars, 6 lightLeak, 7 flare, 8 flash, 9 unpack matte
uniform float u_amount, u_speed, u_time, u_seed;
uniform mat2 u_rot;          // texture space -> display space
uniform vec2 u_texSize, u_dispSize;
out vec4 o;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + u_seed * 91.7) * 43758.5453); }
vec2 toTex(vec2 d) { return (transpose(u_rot) * ((d - 0.5) * u_dispSize)) / u_texSize + 0.5; }
vec2 toDisp(vec2 t) { return (u_rot * ((t - 0.5) * u_texSize)) / u_dispSize + 0.5; }
vec4 at(vec2 d) { return texture(u_src, clamp(toTex(d), 0.0, 1.0)); }
vec3 unpm(vec4 c) { return c.a > 0.0 ? c.rgb / c.a : vec3(0.0); }
vec3 screen(vec3 a, vec3 b) { return 1.0 - (1.0 - a) * (1.0 - b); }

void main() {
  if (u_type == 0) { o = texture(u_src, v_uv); return; }
  if (u_type == 9) {           // colour | matte side by side -> premultiplied RGBA (u_texSize = packed size)
    float seam = 0.5 / u_texSize.x;
    vec3 rgb = texture(u_src, vec2(min(v_uv.x * 0.5, 0.5 - seam), v_uv.y)).rgb;
    float a = texture(u_src, vec2(max(0.5 + v_uv.x * 0.5, 0.5 + seam), v_uv.y)).r;
    a = clamp((a - 0.02) / 0.96, 0.0, 1.0);
    o = vec4(rgb * a, a);
    return;
  }
  vec2 d = toDisp(v_uv);       // effects work in the upright picture
  vec4 c = at(d);
  float A = u_amount;
  float t = u_time * (0.3 + u_speed * 2.0);
  if (u_type == 1) {           // RGB split
    vec2 off = vec2(1.0, 0.3) * A * 0.012 * (1.0 + 0.5 * sin(t * 6.0));
    vec4 r = at(d + off), b = at(d - off);
    o = vec4(r.r, c.g, b.b, max(c.a, max(r.a, b.a)));
    return;
  }
  if (u_type == 2) {           // glitch: bursts of displaced slices and colour blocks
    float frame = floor(t * 12.0);
    float burst = step(0.55 - A * 0.4, hash(vec2(frame, 7.0)));
    float rows = 6.0 + floor(hash(vec2(frame, 3.0)) * 24.0);
    float row = floor(d.y * rows);
    float shift = (hash(vec2(row, frame)) - 0.5) * 0.15 * A * burst * step(0.6, hash(vec2(row * 1.7, frame + 1.0)));
    vec2 dd = vec2(d.x + shift, d.y);
    vec4 g = at(dd);
    float split = 0.01 * A * burst;
    o = vec4(at(dd + vec2(split, 0.0)).r, g.g, at(dd - vec2(split, 0.0)).b, g.a);
    float blk = step(0.97 - A * 0.05, hash(vec2(floor(d.x * 16.0), floor(d.y * 9.0)) + frame)) * burst;
    o.rgb = mix(o.rgb, o.a * vec3(hash(vec2(frame, 1.0)), hash(vec2(frame, 2.0)), 1.0), blk * 0.6);
    return;
  }
  if (u_type == 3) {           // VHS: wobble, chroma bleed, scanlines, noise, rolling tracking band
    float wob = (sin(d.y * 40.0 + t * 3.0) * 0.5 + sin(d.y * 7.0 - t * 1.3)) * 0.0015 * A;
    float jitter = (hash(vec2(floor(d.y * 240.0), floor(t * 30.0))) - 0.5) * 0.002 * A;
    vec2 dd = vec2(d.x + wob + jitter, d.y);
    vec4 base = at(dd);
    vec3 rgb = unpm(base);
    vec3 sh = unpm(at(dd + vec2(0.006 * A, 0.0)));
    float y = dot(rgb, vec3(0.299, 0.587, 0.114));
    rgb = mix(rgb, y + (sh - dot(sh, vec3(0.299, 0.587, 0.114))), A * 0.8);
    rgb = mix(rgb, vec3(dot(rgb, vec3(0.3333))), 0.2 * A);
    rgb *= 1.0 - 0.12 * A * (0.5 + 0.5 * sin(d.y * u_dispSize.y * 1.6));
    rgb += (hash(floor(d * u_dispSize) + floor(t * 30.0)) - 0.5) * 0.08 * A;
    rgb += smoothstep(0.03, 0.0, abs(fract(d.y * 0.5 + t * 0.15) - 0.5)) * A * 0.15;
    o = vec4(clamp(rgb, 0.0, 1.0) * base.a, base.a);
    return;
  }
  vec3 rgb = unpm(c);
  if (u_type == 4) {           // film grain
    float n = hash(floor(d * u_dispSize) + floor(t * 24.0) * vec2(13.1, 7.7)) - 0.5;
    rgb += n * 0.22 * A * (1.0 - dot(rgb, vec3(0.2126, 0.7152, 0.0722)) * 0.5);
  } else if (u_type == 5) {    // cinematic bars (amount 1 ≈ 2.39:1 on a 16:9 picture)
    float bar = A * 0.13;
    if (d.y < bar || d.y > 1.0 - bar) { o = vec4(0.0, 0.0, 0.0, 1.0); return; }
  } else if (u_type == 6) {    // light leak: drifting warm glows, screen-blended
    vec2 p1 = vec2(0.15 + 0.35 * (0.5 + 0.5 * sin(t * 0.7 + u_seed * 6.28)), 0.25 + 0.2 * cos(t * 0.5));
    vec2 p2 = vec2(0.85 - 0.3 * (0.5 + 0.5 * sin(t * 0.43 + 2.0)), 0.75 + 0.15 * sin(t * 0.61));
    float aspect = u_dispSize.x / u_dispSize.y;
    vec2 q1 = (d - p1) * vec2(aspect, 1.0), q2 = (d - p2) * vec2(aspect, 1.0);
    vec3 leak = vec3(1.0, 0.45, 0.12) * exp(-dot(q1, q1) * 5.0) + vec3(1.0, 0.25, 0.45) * exp(-dot(q2, q2) * 7.0)
      + vec3(1.0, 0.75, 0.4) * smoothstep(0.4, 0.0, d.x) * 0.35;
    rgb = screen(rgb, clamp(leak * A, 0.0, 1.0));
  } else if (u_type == 7) {    // lens flare from a slowly moving light
    float aspect = u_dispSize.x / u_dispSize.y;
    vec2 lp = vec2(0.25 + 0.15 * sin(t * 0.3 + u_seed * 6.28), 0.25 + 0.08 * cos(t * 0.23));
    vec2 q = (d - lp) * vec2(aspect, 1.0);
    vec3 fl = vec3(1.0, 0.9, 0.75) * (exp(-length(q) * 9.0) + exp(-abs(q.y) * 160.0) * exp(-abs(q.x) * 2.5) * 0.6);
    for (int i = 1; i <= 3; i++) {             // ghosts along the line through the centre
      vec2 gp = 0.5 - (lp - 0.5) * (0.4 + 0.45 * float(i));
      float r = length((d - gp) * vec2(aspect, 1.0));
      fl += vec3(0.4, 0.7, 1.0) * 0.18 * smoothstep(0.07 * float(i), 0.05 * float(i), r) * smoothstep(0.0, 0.04 * float(i), r);
    }
    rgb = screen(rgb, clamp(fl * A, 0.0, 1.0));
  } else if (u_type == 8) {    // flash: bright pulses on a beat
    float period = 1.5 - u_speed * 1.2;
    rgb = mix(rgb, vec3(1.0), exp(-fract(u_time / period) * 8.0) * A);
  }
  o = vec4(clamp(rgb, 0.0, 1.0) * c.a, c.a);
}`;

const FX_IDS: Record<LayerFx['type'], number> = { rgbSplit: 1, glitch: 2, vhs: 3, grain: 4, bars: 5, lightLeak: 6, flare: 7, flash: 8 };

function link(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'a_pos');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Program error: ${gl.getProgramInfoLog(p)}`);
  return p;
}

/** A texture with a framebuffer that draws into it. */
interface Target { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number }

function compile(gl: WebGL2RenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Shader error: ${gl.getShaderInfoLog(s)}`);
  return s;
}

/** 3x3 column-major matrix helpers for 2D affine transforms. */
type Mat3 = Float32Array;
const mul = (a: Mat3, b: Mat3): Mat3 => {
  const o = new Float32Array(9);
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) o[c * 3 + r] = a[r]! * b[c * 3]! + a[3 + r]! * b[c * 3 + 1]! + a[6 + r]! * b[c * 3 + 2]!;
  return o;
};
const translate = (x: number, y: number): Mat3 => new Float32Array([1, 0, 0, 0, 1, 0, x, y, 1]);
const scale = (x: number, y: number): Mat3 => new Float32Array([x, 0, 0, 0, y, 0, 0, 0, 1]);
const rotate = (deg: number): Mat3 => {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return new Float32Array([c, s, 0, -s, c, 0, 0, 0, 1]);
};

/** Model matrix: fit (contain/native) → user scale/rotation → user offset from canvas centre. */
export function layerMatrix(l: Pick<ImageLayer, 'width' | 'height' | 'rotation' | 'fit' | 'x' | 'y' | 'scale' | 'angle'>, canvasW: number, canvasH: number): Mat3 {
  const swap = l.rotation === 90 || l.rotation === 270;
  const dispW = swap ? l.height : l.width;
  const dispH = swap ? l.width : l.height;
  const k = l.fit === 'contain' ? Math.min(canvasW / dispW, canvasH / dispH) : 1;
  return mul(
    translate(canvasW / 2 + l.x, canvasH / 2 + l.y),
    mul(rotate(l.angle), mul(scale(l.scale, l.scale), mul(rotate(l.rotation), scale(l.width * k, l.height * k)))),
  );
}

/** Size of a layer's bounding box on the canvas (for hit-testing in the preview). */
export function layerBounds(l: Pick<ImageLayer, 'width' | 'height' | 'rotation' | 'fit' | 'scale'>, canvasW: number, canvasH: number) {
  const swap = l.rotation === 90 || l.rotation === 270;
  const dispW = swap ? l.height : l.width;
  const dispH = swap ? l.width : l.height;
  const k = l.fit === 'contain' ? Math.min(canvasW / dispW, canvasH / dispH) : 1;
  return { width: dispW * k * l.scale, height: dispH * k * l.scale };
}

const BLEND_IDS: Record<BlendMode, number> = { normal: 0, multiply: 1, screen: 2, overlay: 3, darken: 4, lighten: 5, add: 6, difference: 7 };
const MASK_IDS = { none: 0, rectangle: 1, ellipse: 2, linear: 3, mirror: 4 } as const;
const UNIFORMS = [
  'u_model', 'u_resolution', 'u_pad', 'u_opacity', 'u_solid', 'u_brightness', 'u_contrast', 'u_saturation', 'u_temperature', 'u_blur', 'u_vignette', 'u_wipe',
  'u_tex', 'u_curves', 'u_lut', 'u_dst', 'u_rot', 'u_texSize', 'u_dispSize', 'u_crop', 'u_aa', 'u_maskShape', 'u_mask', 'u_maskRot', 'u_maskFeather',
  'u_maskInvert', 'u_key', 'u_keyColor', 'u_keyParams', 'u_grade', 'u_exposure', 'u_tint', 'u_highlights', 'u_shadows', 'u_lift', 'u_gamma', 'u_gain',
  'u_hslOn', 'u_hsl', 'u_hslCentre', 'u_curvesOn', 'u_lutMix', 'u_lutSize', 'u_blend', 'u_reveal',
];
const FX_UNIFORMS = ['u_src', 'u_type', 'u_amount', 'u_speed', 'u_time', 'u_seed', 'u_rot', 'u_texSize', 'u_dispSize'];

const hex3 = (h: string): [number, number, number] => {
  const n = parseInt(h.slice(1, 7), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

export class Compositor {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private textures: WebGLTexture[] = [];
  private u: Record<string, WebGLUniformLocation | null>;
  private curveTex: WebGLTexture;
  private curveKey = '';
  private curveCache = new Map<string, Uint8Array>();
  private lutTex = new Map<string, WebGLTexture>();
  private emptyLut: WebGLTexture;
  private dstTex: WebGLTexture;
  private dstSize = [0, 0];
  private fxProgram: WebGLProgram;
  private fu: Record<string, WebGLUniformLocation | null>;
  private fxTargets: Target[] = [];
  private acc: Target | null = null;
  private unpackTarget: Target | null = null;
  private floatAcc: boolean;

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas) {
    // antialias off: edges are anti-aliased in the shader, so every machine renders the same and
    // the framebuffer can be copied for blend modes.
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: false, antialias: false, preserveDrawingBuffer: true }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 is not available on this device');
    this.gl = gl;
    const p = link(gl, VERT, FRAG);
    this.program = p;
    this.fxProgram = link(gl, VERT_FS, FRAG_FX);
    this.fu = Object.fromEntries(FX_UNIFORMS.map((n) => [n, gl.getUniformLocation(this.fxProgram, n)]));
    this.floatAcc = !!gl.getExtension('EXT_color_buffer_float');
    gl.useProgram(p);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.u = Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(p, n)]));
    gl.uniform1i(this.u.u_tex!, 0);
    gl.uniform1i(this.u.u_curves!, 1);
    gl.uniform1i(this.u.u_lut!, 2);
    gl.uniform1i(this.u.u_dst!, 3);
    gl.uniform1fv(this.u.u_hslCentre!, HSL_CENTRES);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

    this.curveTex = this.makeTex2D(gl.LINEAR);
    this.dstTex = this.makeTex2D(gl.NEAREST);
    // A 1³ placeholder keeps the 3D sampler valid when no LUT is used.
    this.emptyLut = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, this.emptyLut);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    gl.activeTexture(gl.TEXTURE0);
  }

  private makeTex2D(filter: number): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  resize(width: number, height: number): void {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  private texture(i: number): WebGLTexture {
    if (!this.textures[i]) this.textures[i] = this.makeTex2D(this.gl.LINEAR);
    return this.textures[i]!;
  }

  private lutTexture(lut: LutData): WebGLTexture {
    const gl = this.gl;
    let t = this.lutTex.get(lut.key);
    if (!t) {
      t = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_3D, t);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]] as const) {
        gl.texParameteri(gl.TEXTURE_3D, k, v);
      }
      // 3D uploads from arrays are refused (INVALID_OPERATION) while premultiply/flip are on.
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, lut.size, lut.size, lut.size, 0, gl.RGB, gl.FLOAT, lut.data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.activeTexture(gl.TEXTURE0);
      this.lutTex.set(lut.key, t);
    }
    return t;
  }

  private bindCurves(curves: ColorGrade['curves']): boolean {
    if ((['master', 'red', 'green', 'blue'] as const).every((c) => isIdentityCurve(curves[c]))) return false;
    const key = JSON.stringify(curves);
    if (key !== this.curveKey) {
      let table = this.curveCache.get(key);
      if (!table) {
        table = curveTable(curves);
        if (this.curveCache.size > 64) this.curveCache.clear();
        this.curveCache.set(key, table);
      }
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, table);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.activeTexture(gl.TEXTURE0);
      this.curveKey = key;
    }
    return true;
  }

  /** A render target of at least this size (recreated when the size changes). */
  private target(slot: Target | null | undefined, w: number, h: number, float: boolean): Target {
    if (slot && slot.w === w && slot.h === h) return slot;
    const gl = this.gl;
    if (slot) { gl.deleteTexture(slot.tex); gl.deleteFramebuffer(slot.fbo); }
    const tex = this.makeTex2D(gl.LINEAR);
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, w, h };
  }

  /**
   * Run a layer's effects over its source texture (unit 0), ping-ponging between two targets.
   * Returns the texture holding the result.
   */
  private runFx(layer: ImageLayer, src: WebGLTexture): WebGLTexture {
    const gl = this.gl, fu = this.fu;
    const list = layer.fx!;
    const w = layer.width, h = layer.height;
    gl.useProgram(this.fxProgram);
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, w, h);
    const swap = layer.rotation === 90 || layer.rotation === 270;
    const r = rotate(layer.rotation);
    gl.uniformMatrix2fv(fu.u_rot!, false, new Float32Array([r[0]!, r[1]!, r[3]!, r[4]!]));
    gl.uniform2f(fu.u_texSize!, w, h);
    gl.uniform2f(fu.u_dispSize!, swap ? h : w, swap ? w : h);
    gl.uniform1i(fu.u_src!, 0);
    gl.activeTexture(gl.TEXTURE0);
    let input = src;
    list.forEach((f, i) => {
      const slot = i % 2;
      const t = this.fxTargets[slot] = this.target(this.fxTargets[slot], w, h, false);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
      gl.bindTexture(gl.TEXTURE_2D, input);
      gl.uniform1i(fu.u_type!, FX_IDS[f.type]);
      gl.uniform1f(fu.u_amount!, f.amount);
      gl.uniform1f(fu.u_speed!, f.speed);
      gl.uniform1f(fu.u_time!, f.time);
      gl.uniform1f(fu.u_seed!, f.seed);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      input = t.tex;
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.enable(gl.BLEND);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    return input;
  }

  /** Turn a packed colour | matte frame into a premultiplied RGBA texture of one half's size. */
  private unpack(layer: ImageLayer, src: WebGLTexture): WebGLTexture {
    const gl = this.gl, fu = this.fu;
    const w = layer.width, h = layer.height;
    const t = this.unpackTarget = this.target(this.unpackTarget, w, h, false);
    gl.useProgram(this.fxProgram);
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src);
    gl.uniform1i(fu.u_src!, 0);
    gl.uniform1i(fu.u_type!, 9);
    gl.uniform2f(fu.u_texSize!, w * 2, h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.enable(gl.BLEND);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    return t.tex;
  }

  /** Copy what has been drawn so far, for a layer with a blend mode to read. */
  private captureDestination(w: number, h: number) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.dstTex);
    if (this.dstSize[0] !== w || this.dstSize[1] !== h) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.dstSize = [w, h];
    }
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Clear to `background` and draw layers bottom-first. */
  render(layers: Layer[], background: [number, number, number] = [0, 0, 0]): void {
    const gl = this.gl, u = this.u;
    const w = this.canvas.width, h = this.canvas.height;
    gl.viewport(0, 0, w, h);
    gl.clearColor(background[0], background[1], background[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.uniform2f(u.u_resolution!, w, h);
    layers.forEach((layer, i) => {
      if (layer.opacity <= 0 && !(layer.kind === 'image' && layer.samples?.some((pose) => pose.opacity > 0))) return;
      gl.uniform1f(u.u_opacity!, Math.min(1, layer.opacity));
      if (layer.kind === 'solid') {
        gl.uniform4f(u.u_solid!, layer.color[0], layer.color[1], layer.color[2], 1);
        gl.uniform1f(u.u_wipe!, 1);
        gl.uniform2f(u.u_pad!, 0, 0);
        gl.uniformMatrix3fv(u.u_model!, false, mul(translate(w / 2, h / 2), scale(w, h)));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return;
      }
      const fx = layer.effects;
      gl.uniform4f(u.u_solid!, 0, 0, 0, 0);
      gl.uniform1f(u.u_brightness!, fx?.brightness ?? 0);
      gl.uniform1f(u.u_contrast!, fx?.contrast ?? 0);
      gl.uniform1f(u.u_saturation!, fx?.saturation ?? 0);
      gl.uniform1f(u.u_temperature!, fx?.temperature ?? 0);
      gl.uniform1f(u.u_blur!, fx?.blur ?? 0);
      gl.uniform1f(u.u_vignette!, fx?.vignette ?? 0);
      gl.uniform1f(u.u_wipe!, layer.wipe ?? 1);

      // Geometry: display-space mapping, crop, and padding for edge anti-aliasing.
      const swap = layer.rotation === 90 || layer.rotation === 270;
      const dispW = swap ? layer.height : layer.width, dispH = swap ? layer.width : layer.height;
      const r = rotate(layer.rotation);
      gl.uniformMatrix2fv(u.u_rot!, false, new Float32Array([r[0]!, r[1]!, r[3]!, r[4]!]));
      gl.uniform2f(u.u_texSize!, layer.width, layer.height);
      gl.uniform2f(u.u_dispSize!, dispW, dispH);
      const c = layer.crop;
      gl.uniform4f(u.u_crop!, c?.left ?? 0, c?.top ?? 0, c?.right ?? 0, c?.bottom ?? 0);
      const bounds = layerBounds(layer, w, h);
      const padPx = 1.5;
      gl.uniform2f(u.u_pad!, padPx / Math.max(1, swap ? bounds.height : bounds.width), padPx / Math.max(1, swap ? bounds.width : bounds.height));
      gl.uniform1i(u.u_aa!, 1);

      const m = layer.mask;
      gl.uniform1i(u.u_maskShape!, m ? MASK_IDS[m.shape] : 0);
      if (m && m.shape !== 'none') {
        gl.uniform4f(u.u_mask!, m.x, m.y, m.width, m.height);
        gl.uniform1f(u.u_maskRot!, (m.rotation * Math.PI) / 180);
        gl.uniform1f(u.u_maskFeather!, m.feather);
        gl.uniform1i(u.u_maskInvert!, m.invert ? 1 : 0);
      }

      const k = layer.chroma;
      gl.uniform1i(u.u_key!, k?.enabled ? 1 : 0);
      if (k?.enabled) {
        gl.uniform3f(u.u_keyColor!, ...hex3(k.color));
        gl.uniform3f(u.u_keyParams!, k.similarity, k.smoothness, k.spill);
      }

      const g = layer.grade;
      gl.uniform1i(u.u_grade!, g ? 1 : 0);
      let hslOn = 0, curvesOn = 0, lutMix = 0;
      if (g) {
        gl.uniform1f(u.u_exposure!, g.exposure);
        gl.uniform1f(u.u_tint!, g.tint);
        gl.uniform1f(u.u_highlights!, g.highlights);
        gl.uniform1f(u.u_shadows!, g.shadows);
        gl.uniform3f(u.u_lift!, ...wheelVector(g.lift).map((v) => v * 0.5) as [number, number, number]);
        gl.uniform3f(u.u_gamma!, ...wheelVector(g.gamma));
        gl.uniform3f(u.u_gain!, ...wheelVector(g.gain));
        const hsl = HSL_RANGES.flatMap((rg) => [g.hsl[rg].h, g.hsl[rg].s, g.hsl[rg].l]);
        if (hsl.some((v) => v !== 0)) { hslOn = 1; gl.uniform3fv(u.u_hsl!, hsl); }
        if (this.bindCurves(g.curves)) curvesOn = 1;
        if (g.lut && layer.lut) {
          lutMix = g.lut.intensity;
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_3D, this.lutTexture(layer.lut));
          gl.activeTexture(gl.TEXTURE0);
          gl.uniform1f(u.u_lutSize!, layer.lut.size);
        }
      }
      if (!lutMix) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_3D, this.emptyLut); gl.activeTexture(gl.TEXTURE0); }
      gl.uniform1i(u.u_hslOn!, hslOn);
      gl.uniform1i(u.u_curvesOn!, curvesOn);
      gl.uniform1f(u.u_lutMix!, lutMix);

      const blend = BLEND_IDS[layer.blend ?? 'normal'];
      gl.uniform1i(u.u_blend!, blend);
      if (blend) this.captureDestination(w, h);

      gl.uniform1f(u.u_reveal!, layer.reveal ?? -1);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture(i));
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer.source);
      const base = layer.packed ? this.unpack(layer, this.texture(i)) : this.texture(i);
      const srcTex = layer.fx?.length ? this.runFx(layer, base) : base;
      gl.bindTexture(gl.TEXTURE_2D, srcTex);

      if (!layer.samples || layer.samples.length < 2) {
        gl.uniformMatrix3fv(u.u_model!, false, layerMatrix(layer, w, h));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return;
      }
      // Motion blur: add each pose's draw, weighted 1/n, into a float buffer, then composite it.
      const acc = this.acc = this.target(this.acc, w, h, this.floatAcc);
      gl.bindTexture(gl.TEXTURE_2D, srcTex); // creating the buffer may have rebound unit 0
      gl.bindFramebuffer(gl.FRAMEBUFFER, acc.fbo);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.blendFunc(gl.ONE, gl.ONE);
      const n = layer.samples.length;
      for (const s of layer.samples) {
        gl.uniform1f(u.u_opacity!, Math.min(1, Math.max(0, s.opacity)) / n);
        gl.uniformMatrix3fv(u.u_model!, false, layerMatrix({ ...layer, ...s }, w, h));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.fxProgram);
      gl.uniform1i(this.fu.u_type!, 0);
      gl.uniform1i(this.fu.u_src!, 0);
      gl.bindTexture(gl.TEXTURE_2D, acc.tex);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.useProgram(this.program);
    });
  }

  dispose(): void {
    for (const t of this.textures) this.gl.deleteTexture(t);
    for (const t of this.lutTex.values()) this.gl.deleteTexture(t);
    for (const t of [...this.fxTargets, this.acc, this.unpackTarget]) if (t) { this.gl.deleteTexture(t.tex); this.gl.deleteFramebuffer(t.fbo); }
    this.fxTargets = [];
    this.acc = null;
    this.unpackTarget = null;
    this.textures = [];
    this.lutTex.clear();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
