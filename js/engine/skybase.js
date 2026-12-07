// Base sky + time-of-day lighting. A sky module (js/env/sky.js) can hide the mesh and/or take over
// lighting (set ownsLighting = true on its returned object); until then this keeps every slide lit.
import * as THREE from 'three';
import { ENV_UNIFORMS } from './glsl.js';

const sm = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// tod is a fractional day count. Day runs 0.20 -> 0.80 (sunrise -> sunset), noon 0.50; whole days
// added during a timelapse spin the sun around and land on the same time of day.
export function sunAngles(tod) {
  const d = ((tod % 1) + 1) % 1;
  if (d >= 0.2 && d <= 0.8) { const s = (d - 0.2) / 0.6; return { el: 62 * Math.sin(Math.PI * s), az: 105 + 150 * s }; }
  const s = ((d - 0.8 + 1) % 1) / 0.4; return { el: -30 * Math.sin(Math.PI * s), az: 255 + 210 * s };
}

export function applyTimeOfDay(env, tod) {
  const { el, az } = sunAngles(tod);
  const e = THREE.MathUtils.degToRad(Math.max(el, -6)), a = THREE.MathUtils.degToRad(az);
  // local (east, north, up) -> world (x, y=up, z=-north)
  env.uSunDir.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
  const vis = sm(-3, 2, el), warm = sm(26, 2, el), day = sm(-10, 8, el);
  env.uSunColor.value.setRGB(mix(2.5, 2.6, warm) * vis, mix(2.38, 1.45, warm) * vis, mix(2.2, .62, warm) * vis);
  env.uSkyAmb.value.setRGB(mix(.008, mix(.16, .20, warm), day), mix(.012, mix(.22, .18, warm), day), mix(.028, mix(.33, .26, warm), day));
  env.uGroundAmb.value.setRGB(mix(.003, mix(.06, .07, warm), day), mix(.004, mix(.055, .05, warm), day), mix(.008, mix(.05, .035, warm), day));
  env.uFogColor.value.setRGB(mix(.008, mix(.50, .78, warm), day), mix(.011, mix(.58, .56, warm), day), mix(.024, mix(.72, .46, warm), day));
  return { el, az };
}

export function createSkyBase(ctx) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...ctx.env },
    vertexShader: /* glsl */`varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: /* glsl */`
      ${ENV_UNIFORMS}
      varying vec3 vDir;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        vec3 d = normalize(vDir);
        float day = smoothstep(-.16, .10, uSunDir.y);
        vec3 zen = mix(vec3(.003, .006, .018), vec3(.06, .16, .44), day);
        vec3 hor = uFogColor;
        vec3 col = mix(hor, zen, pow(clamp(d.y, 0., 1.), .42));
        if (d.y < 0.) col = hor * mix(1., .55, clamp(-d.y * 5., 0., 1.));
        float mu = max(dot(d, uSunDir), 0.);
        col += uSunColor * (.018 * pow(mu, 5.) + .07 * pow(mu, 40.) + 4. * smoothstep(.99986, .99995, mu));
        // a few stars at night
        vec2 g = floor(vec2(atan(d.z, d.x) * 380., d.y * 380.));
        float st = step(.9965, h21(g)) * smoothstep(.05, .3, d.y) * (1. - day);
        col += vec3(st) * .6;
        gl_FragColor = vec4(col, 1.);
      }`,
    side: THREE.BackSide, depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(180000, 48, 24), mat);
  mesh.renderOrder = -2; mesh.frustumCulled = false;
  return { mesh, update(camera) { mesh.position.copy(camera.position); } };
}
