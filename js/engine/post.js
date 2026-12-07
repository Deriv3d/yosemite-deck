// Post: HDR scene -> subtle bloom -> filmic grade (ACES fit, S-curve, vignette, warm lift, anti-banding dither).
// uTonemap = 0 passes linear colour straight through (used while the real photo is on screen).
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null }, uTonemap: { value: 1 }, uExposure: { value: 1 }, uTime: { value: 0 },
    uVignette: { value: .55 }, uSat: { value: .95 }, uLift: { value: new THREE.Vector3(.006, .002, 0) },
    uFade: { value: 0 }, uFadeColor: { value: new THREE.Color(0, 0, 0) }, uRes: { value: new THREE.Vector2(1920, 1080) },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uTonemap, uExposure, uTime, uVignette, uSat, uFade; uniform vec3 uLift, uFadeColor; uniform vec2 uRes;
    varying vec2 vUv;
    vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14), 0., 1.); }
    float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      vec3 g = aces(c * uExposure);
      float l = dot(g, vec3(.2126,.7152,.0722));
      vec3 s = g * g * (3. - 2. * g);                       // gentle S-curve
      g = mix(g, s, .45);
      g = mix(vec3(l), g, uSat);
      g += uLift;
      vec2 q = vUv - .5; g *= 1. - dot(q, q) * uVignette;
      vec3 outc = mix(c, g, uTonemap);
      outc = mix(outc, uFadeColor, uFade);
      // dither where the 8-bit steps are: in display (sRGB) code values, then back to linear for the OutputPass
      outc = max(outc, 0.);
      vec3 e = mix(outc * 12.92, 1.055 * pow(outc, vec3(1. / 2.4)) - .055, step(.0031308, outc));
      e += (ign(gl_FragCoord.xy + fract(uTime) * 91.) - .5) / 255.;
      outc = mix(e / 12.92, pow(max(e + .055, 0.) / 1.055, vec3(2.4)), step(.04045, e));
      gl_FragColor = vec4(max(outc, 0.), 1.);
    }`,
};

export function createPost(renderer, scene, camera, w, h, samples = 4) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples });
  const composer = new EffectComposer(renderer, rt);
  // The composer draws the scene into its readBuffer (renderTarget2, a clone of rt made above), and only that buffer
  // needs MSAA and depth. renderTarget1 (rt itself) only receives the grade's full-screen quad, so it drops both,
  // which saves about 33 MB of video memory at 1568 x 882.
  composer.renderTarget1.samples = 0; composer.renderTarget1.depthBuffer = false; composer.renderTarget1.dispose();
  if (composer.readBuffer.samples !== samples) console.warn('post: the scene buffer lost its MSAA');
  const render = new RenderPass(scene, camera);
  const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.35, 0.6, 1.2);   // only emissive things bloom; lit faces, arrows and snow stay crisp
  const grade = new ShaderPass(GradeShader);
  composer.addPass(render); composer.addPass(bloom); composer.addPass(grade); composer.addPass(new OutputPass());
  return {
    composer, bloom, grade, u: grade.uniforms,
    setSize(W, H) { composer.setSize(W, H); grade.uniforms.uRes.value.set(W, H); },
    render(tonemap, time) {
      grade.uniforms.uTonemap.value = tonemap; grade.uniforms.uTime.value = time;
      bloom.strength = 0.35 * tonemap;
      composer.render();
    },
  };
}
