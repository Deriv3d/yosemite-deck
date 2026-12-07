// Photo-to-3D handoff: the Tunnel View photo is projected from its solved camera onto the terrain
// (with an occlusion test against a depth map rendered from that camera) and onto a far sky dome.
// The camera was solved against the DEM horizon (tools/calibrate_camera2.py): pinhole intrinsics
// fx, fy, cx, cy in photo pixels, so both the projector and the viewer use exact projection matrices.
import * as THREE from 'three';

export function headingPitchToDir(hd, pt) {   // local frame (x east, y north, z up)
  const h = THREE.MathUtils.degToRad(hd), p = THREE.MathUtils.degToRad(pt);
  return [Math.sin(h) * Math.cos(p), Math.cos(h) * Math.cos(p), Math.sin(p)];
}

// OpenGL projection from pinhole intrinsics (pixels, y down): u = cx + fx*X/-Z, v = cy - fy*Y/-Z
export function intrinsicsMatrix(fx, fy, cx, cy, W, H, near, far, out = new THREE.Matrix4()) {
  const A = -(far + near) / (far - near), B = -2 * far * near / (far - near);
  return out.set(
    2 * fx / W, 0, 1 - 2 * cx / W, 0,
    0, 2 * fy / H, 2 * cy / H - 1, 0,
    0, 0, A, B,
    0, 0, -1, 0);
}

// horizontal FOV (deg) -> vertical FOV (deg) at a given aspect
export const hToV = (h, aspect = 16 / 9) => THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(h) / 2) / aspect));

export async function createPhoto(ctx) {
  const cal = await (await fetch('data/photo_camera.json')).json();
  const tex = await new THREE.TextureLoader().loadAsync('img/tunnel-view.jpg');
  tex.colorSpace = THREE.SRGBColorSpace; tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;

  const IW = cal.imageW, IH = cal.imageH;
  const fx = cal.fx ?? cal.focalPx, fy = cal.fy ?? cal.focalPx, cx = cal.cx ?? IW / 2, cy = cal.cy ?? IH / 2;
  // the stage (1920x1080) shows the photo "cover"-fitted: 1920 wide, centred vertically (top at -100.8 px)
  const SW = 1920, SH = 1080, k = SW / IW, oy = (SH - IH * k) / 2;
  const st = { fx: fx * k, fy: fy * k, cx: cx * k, cy: cy * k + oy };
  const stageVfov = THREE.MathUtils.radToDeg(2 * Math.atan(SH / 2 / st.fy));

  const uniforms = {
    uPhotoTex: { value: tex }, uPhotoDepth: { value: null },
    uPhotoVP: { value: new THREE.Matrix4() }, uPhotoEye: { value: new THREE.Vector3() },
    uPhotoRect: { value: new THREE.Vector4(0, 0, 1, 1) }, uPhotoMix: { value: 0 },
  };
  const cam = new THREE.PerspectiveCamera(cal.vfovDeg, IW / IH, 5, 400000);
  const dir = headingPitchToDir(cal.headingDeg, cal.pitchDeg);

  // Pose in local coords; world = (x, z*exag, -y). Roll: +deg turns the camera's right axis up.
  function pose(target, exag = 1) {
    const [ex, ey, ez] = cal.eye;
    target.position.set(ex, ez * exag, -ey);
    target.up.set(0, 1, 0);
    target.lookAt(ex + dir[0] * 1000, (ez + dir[2] * 1000) * exag, -(ey + dir[1] * 1000));
    target.rotateZ(THREE.MathUtils.degToRad(cal.rollDeg));
    target.updateMatrixWorld(true);
  }
  // exact projection for the viewer camera while it is locked to the photo (stage pixels)
  function stageProj(near, far, out) { return intrinsicsMatrix(st.fx, st.fy, st.cx, st.cy, SW, SH, near, far, out); }
  // Director key for the photo's viewpoint (fov is vertical, for the 16:9 stage)
  function shot(dist = 3000) {
    const [ex, ey, ez] = cal.eye;
    return { p: [ex, ey, ez], t: [ex + dir[0] * dist, ey + dir[1] * dist, ez + dir[2] * dist], fov: stageVfov, roll: cal.rollDeg };
  }

  // one channel (R32F): the map only holds a distance, so RGBA would be three-quarters waste (about 16 MB)
  const rt = new THREE.WebGLRenderTarget(1400, Math.round(1400 * IH / IW), { type: THREE.FloatType, format: THREE.RedFormat, depthBuffer: true });
  rt.texture.minFilter = rt.texture.magFilter = THREE.NearestFilter;
  uniforms.uPhotoDepth.value = rt.texture;
  // the terrain samples uPhotoDepth, so while it renders INTO rt the sampler must point elsewhere: WebGL
  // otherwise flags a feedback loop and silently skips the draws (the occlusion map then stays empty)
  const noDepth = new THREE.DataTexture(new Float32Array([1e9, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  noDepth.needsUpdate = true;

  // far dome that carries the photo's sky (and anything beyond the terrain)
  const domeMat = new THREE.ShaderMaterial({
    uniforms: { ...uniforms },
    vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform sampler2D uPhotoTex; uniform mat4 uPhotoVP; uniform float uPhotoMix; uniform vec4 uPhotoRect; varying vec3 vW;
      void main(){ vec4 c = uPhotoVP * vec4(vW,1.); vec2 uv = c.xy / c.w * .5 + .5;
        if (c.w <= 0. || uPhotoMix <= 0. || any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) discard;
        float fe = .07 * (1. - uPhotoMix) + 1e-4;     // soft frame edge as the camera leaves the photo's viewpoint
        float e = smoothstep(0., fe, uv.x) * (1. - smoothstep(1. - fe, 1., uv.x)) * smoothstep(0., fe, uv.y) * (1. - smoothstep(1. - fe, 1., uv.y));
        gl_FragColor = vec4(texture2D(uPhotoTex, mix(uPhotoRect.xy, uPhotoRect.zw, uv)).rgb, uPhotoMix * e); }`,
    side: THREE.BackSide, transparent: true, depthWrite: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(150000, 64, 32), domeMat);
  dome.renderOrder = -1; dome.frustumCulled = false;

  return {
    cal, uniforms, cam, dome, pose, shot, stageProj, stageVfov,
    // call after terrain exists: renders the occlusion map from the photo camera
    bake(renderer, scene, terrain, exag = 1) {
      pose(cam, exag);
      intrinsicsMatrix(fx, fy, cx, cy, IW, IH, cam.near, cam.far, cam.projectionMatrix);
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
      uniforms.uPhotoVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      uniforms.uPhotoEye.value.copy(cam.position);
      const vis = []; scene.traverse(o => { if (o.isMesh || o.isPoints || o.isLine || o.isSprite) { vis.push([o, o.visible]); if (!terrain.meshes.includes(o)) o.visible = false; } });
      terrain.setMode(1);
      const prevBg = scene.background; scene.background = null;
      uniforms.uPhotoDepth.value = noDepth;
      renderer.setRenderTarget(rt); renderer.setClearColor(new THREE.Color(1e9, 0, 0), 1); renderer.clear();
      renderer.render(scene, cam);
      renderer.setRenderTarget(null); renderer.setClearColor(0x000000, 1);
      uniforms.uPhotoDepth.value = rt.texture;
      terrain.setMode(0); scene.background = prevBg;
      for (const [o, v] of vis) o.visible = v;
      dome.position.copy(cam.position);
    },
  };
}
