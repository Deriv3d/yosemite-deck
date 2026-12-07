// Shared GLSL chunks. Every material in the scene should include ENV_UNIFORMS + FOG (and PHOTO if it
// should take part in the photo-to-3D handoff). Values come from ctx.env (see state.js).
//
// World frame (three.js units = metres): X = east, Y = elevation (already multiplied by uExag),
// Z = south (= -north). "Local" map coords p = vec2(x_east, y_north) = vec2(world.x, -world.z).

export const NOISE = /* glsl */`
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3){ p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.-2.*f);
  return mix(mix(hash12(i), hash12(i+vec2(1,0)), u.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), u.x), u.y); }
float vnoise3(vec3 p){ vec3 i = floor(p), f = fract(p); vec3 u = f*f*(3.-2.*f);
  float a = mix(mix(hash13(i), hash13(i+vec3(1,0,0)), u.x), mix(hash13(i+vec3(0,1,0)), hash13(i+vec3(1,1,0)), u.x), u.y);
  float b = mix(mix(hash13(i+vec3(0,0,1)), hash13(i+vec3(1,0,1)), u.x), mix(hash13(i+vec3(0,1,1)), hash13(i+vec3(1,1,1)), u.x), u.y);
  return mix(a, b, u.z); }
float fbm2(vec2 p){ float s = 0., a = .5; for(int i=0;i<5;i++){ s += a*vnoise(p); p = p*2.03 + 17.1; a *= .5; } return s; }
float fbm3(vec3 p){ float s = 0., a = .5; for(int i=0;i<4;i++){ s += a*vnoise3(p); p = p*2.07 + 9.7; a *= .5; } return s; }
`;

export const ENV_UNIFORMS = /* glsl */`
uniform float uTime;          // presentation clock (s)
uniform float uSimTime;       // "world" clock: runs fast during timelapses (water flow, clouds use this)
uniform vec3  uSunDir;        // normalized, world frame, pointing toward the sun
uniform vec3  uSunColor;      // linear radiance
uniform vec3  uSkyAmb;        // ambient from sky (up)
uniform vec3  uGroundAmb;     // ambient from ground (down)
uniform vec3  uFogColor;      // haze colour (linear)
uniform vec3  uFogExt;        // per-channel extinction per metre (e.g. 2e-5 * vec3(.55,.75,1.))
uniform float uFogHeight;     // haze scale height (m)
uniform float uFogBase;       // elevation where haze is densest (m)
uniform float uExag;          // vertical exaggeration
uniform float uUnderwater;    // 0..1 (seafloor beat)
uniform float uTonemap;       // 0 = pass-through (photo handoff), 1 = full grade
uniform vec3  uTwiDir;        // twilight: toward the glowing sky + lit cloud deck near the hidden sun
uniform vec3  uTwiCol;        // its soft, unshadowed fill (linear; black outside twilight; see js/env/sky.js)
uniform vec3  uTwiAway;       // sky light taken back from walls facing away from it (the dark Earth's-shadow side)
uniform float uTwilight;      // civil-twilight weight 0..1 (dawn / dusk radiation fog, waterfall spray)
uniform vec4  uTwiHaze;       // twilight haze: rgb its in-scatter (linear), a its extinction per metre (0 outside twilight)
`;

// Twilight fill: a broad patch of glowing sky and lit deck (no cast shadows, a wide wrap), minus part of the sky
// ambient on steep faces (they see less of the bright upper sky), most on those that look away from the sun, into
// the dark Earth's-shadow sky (uSunDir: the sun's azimuth, held 1.2 deg up). twiLobe is the lobe alone (tree
// crowns). twiFill is for terrain: W (0..1, how much of a wall the surface is) narrows the lobe, so a wall facing
// the glow catches it (El Capitan's lit ribs and east edge) and one turned aside does not; fd (0..1) fades the
// loss with distance, because far faces are seen through haze that the same sky lights. Include after ENV_UNIFORMS.
export const TWI = /* glsl */`
vec3 twiLobe(vec3 n){ float d = dot(n, uTwiDir) * .5 + .5; return uTwiCol * (d * d); }
vec3 twiFill(vec3 n, float W, float fd){
  float d = dot(n, uTwiDir) * .5 + .5, d2 = d * d;
  return uTwiCol * mix(d2, d2 * d2 * 1.5, W) - uTwiAway * ((.3 + max(-dot(n, uSunDir), 0.)) * (1. - abs(n.y))) * fd;
}
`;

export const FOG = /* glsl */`
// Aerial perspective: per-channel extinction with height falloff + sun-forward inscatter.
vec3 applyFog(vec3 col, vec3 wpos){
  vec3 ro = cameraPosition; vec3 rd = wpos - ro; float d = length(rd); rd /= max(d, 1e-3);
  float k = 1.0 / max(uFogHeight, 1.);
  float h0 = (ro.y / max(uExag,1e-3)) - uFogBase, h1 = (wpos.y / max(uExag,1e-3)) - uFogBase;
  // integral of exp(-k*h) along the ray (closed form)
  float dh = h1 - h0;
  float od = abs(dh) > 1. ? (exp(-k*max(h0,0.)) - exp(-k*max(h1,0.))) / (k*dh) : exp(-k*max(h0,0.));
  vec3 tr = exp(-uFogExt * d * max(od, 0.0));
  float sd = max(dot(rd, uSunDir), 0.);
  vec3 ins = uFogColor + uSunColor * (0.06 * pow(sd, 6.) + 0.25 * pow(sd, 48.));
  col = col * tr + ins * (1. - tr);
  // twilight haze: a low layer (700 m scale height) lit by the whole glowing sky, from 2 km out. It lifts and
  // softens the distant walls the way the photo's dawn air does (Half Dome reads light against the glow). The
  // cloud deck, kilometres up, is left out of it.
  if (uTwiHaze.a > 0.) {
    float k2 = 1. / 700.;
    float od2 = abs(dh) > 1. ? (exp(-k2 * max(h0, 0.)) - exp(-k2 * max(h1, 0.))) / (k2 * dh) : exp(-k2 * max(h0, 0.));
    float tq = exp(-uTwiHaze.a * max(d - 2000., 0.) * max(od2, 0.) * (1. - smoothstep(3500., 5000., wpos.y / max(uExag, 1e-3))));
    col = col * tq + uTwiHaze.rgb * (1. - tq);
  }
  return col;
}
`;

export const PHOTO = /* glsl */`
uniform sampler2D uPhotoTex;     // the Tunnel View photo (sRGB-decoded to linear by three)
uniform sampler2D uPhotoDepth;   // R = distance from photo eye (m), rendered once
uniform mat4  uPhotoVP;          // photo camera viewProjection (world -> clip)
uniform vec3  uPhotoEye;         // photo camera position (world)
uniform vec4  uPhotoRect;        // uv crop of the photo the camera sees: (u0, v0, u1, v1)
uniform float uPhotoMix;         // 0..1
// returns photo colour in rgb, weight in a (0 if not visible from the photo camera)
vec4 photoSample(vec3 wpos, float depthTest){
  if (uPhotoMix <= 0.0) return vec4(0.);
  vec4 c = uPhotoVP * vec4(wpos, 1.); if (c.w <= 0.) return vec4(0.);
  vec2 ndc = c.xy / c.w; vec2 uv = ndc * .5 + .5;
  if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) return vec4(0.);
  float w = 1.;
  if (depthTest > 0.5) {
    float dz = texture2D(uPhotoDepth, uv).r; float dd = distance(wpos, uPhotoEye);
    w = 1. - smoothstep(dz * 2. + 2000., dz * 3. + 4000., dd);   // only km-deep hidden ground drops the photo: a smear near ridges reads better mid-fade than a 3-D-lit strip
  }
  // soft frame edge once the camera has moved off the photo's viewpoint (none at the exact handoff)
  float fe = .07 * (1. - uPhotoMix) + 1e-4;
  w *= smoothstep(0., fe, uv.x) * (1. - smoothstep(1. - fe, 1., uv.x)) * smoothstep(0., fe, uv.y) * (1. - smoothstep(1. - fe, 1., uv.y));
  vec2 puv = mix(uPhotoRect.xy, uPhotoRect.zw, uv);
  return vec4(texture2D(uPhotoTex, puv).rgb, w * uPhotoMix);
}
`;
