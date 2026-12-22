import * as THREE from "three";

// Original three-dimensional serving bowl. Loaded lazily by BowlArt as its own
// chunk so the initial page never waits for Three.js. It renders on demand,
// caps pixel ratio at 1.5, pauses offscreen or on hidden tabs, and disposes
// every GPU resource and listener on unmount.

export type BowlSceneHandle = {
  turn: () => void;
  dispose: () => void;
};

type MountOptions = {
  onReady?: () => void;
  onContextLost?: () => void;
};

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

export function mountBowlScene(host: HTMLElement, options: MountOptions = {}): BowlSceneHandle {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: "low-power",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.domElement.setAttribute("aria-hidden", "true");
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.opacity = "0";
  renderer.domElement.style.transition = "opacity 240ms ease-out";
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
  camera.position.set(0, 3.05, 5.05);
  camera.lookAt(0, 0.42, 0);

  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(resource: T): T => {
    disposables.push(resource);
    return resource;
  };

  // Lighting: broad warm key, soft cool fill and warm rim.
  const hemi = new THREE.HemisphereLight(0xfff3e2, 0x4a3024, 1.25);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffe7c4, 2.7);
  key.position.set(4.2, 6.2, 4.4);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xc4d9ff, 0.55);
  fill.position.set(-4.5, 2.4, 3.2);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffd0a4, 1.25);
  rim.position.set(-3.2, 4.2, -4.6);
  scene.add(rim);

  const stage = new THREE.Group();
  scene.add(stage);
  const bowl = new THREE.Group();
  bowl.position.y = -0.1;
  bowl.rotation.y = 0.85;
  stage.add(bowl);

  // Materials
  const glaze = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xb53b17,
      roughness: 0.3,
      metalness: 0,
      clearcoat: 0.55,
      clearcoatRoughness: 0.28,
      side: THREE.DoubleSide,
    }),
  );
  const clay = track(new THREE.MeshStandardMaterial({ color: 0x6a3c26, roughness: 0.92 }));
  const cream = track(new THREE.MeshStandardMaterial({ color: 0xf7e7c9, roughness: 0.62 }));
  const innerGlaze = track(new THREE.MeshStandardMaterial({ color: 0x8f2d11, roughness: 0.55 }));
  const rice = track(new THREE.MeshStandardMaterial({ color: 0xfff7e8, roughness: 0.96 }));
  const grain = track(new THREE.MeshStandardMaterial({ color: 0xfffdf5, roughness: 0.9 }));
  const paneer = track(new THREE.MeshStandardMaterial({ color: 0xfbe4b8, roughness: 0.72 }));
  const sear = track(new THREE.MeshStandardMaterial({ color: 0x9a5a1f, roughness: 0.85 }));
  const herb = track(new THREE.MeshStandardMaterial({ color: 0x2f6b44, roughness: 0.86 }));
  const limeRind = track(new THREE.MeshStandardMaterial({ color: 0x4e8c3a, roughness: 0.62 }));
  const limePith = track(new THREE.MeshStandardMaterial({ color: 0xf3f2c4, roughness: 0.9 }));
  const steamMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xfff8ec,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    }),
  );

  // Shallow ceramic bowl from a revolved curved profile with a thick rim,
  // visible interior and foot ring.
  const profile: [number, number][] = [
    [0.0, 0.11],
    [0.5, 0.11],
    [0.6, 0.03],
    [0.71, 0.03],
    [0.78, 0.13],
    [0.93, 0.24],
    [1.12, 0.44],
    [1.26, 0.63],
    [1.34, 0.75],
    [1.37, 0.82],
    [1.33, 0.86],
    [1.27, 0.82],
    [1.2, 0.68],
    [1.06, 0.48],
    [0.87, 0.3],
    [0.62, 0.21],
    [0.0, 0.21],
  ];
  const bowlGeo = track(
    new THREE.LatheGeometry(
      profile.map(([x, y]) => new THREE.Vector2(x, y)),
      96,
    ),
  );
  const bowlMesh = new THREE.Mesh(bowlGeo, glaze);
  bowl.add(bowlMesh);

  const footGeo = track(new THREE.TorusGeometry(0.64, 0.055, 12, 48));
  const foot = new THREE.Mesh(footGeo, clay);
  foot.rotation.x = Math.PI / 2;
  foot.position.y = 0.035;
  bowl.add(foot);

  // Narrow cream stripe just under the rim.
  const stripeGeo = track(new THREE.TorusGeometry(1.335, 0.021, 8, 96));
  const stripe = new THREE.Mesh(stripeGeo, cream);
  stripe.rotation.x = Math.PI / 2;
  stripe.position.y = 0.69;
  bowl.add(stripe);

  const floorGeo = track(new THREE.CircleGeometry(0.64, 48));
  const floor = new THREE.Mesh(floorGeo, innerGlaze);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.215;
  bowl.add(floor);

  // Softly irregular rice mound.
  const riceGeo = track(new THREE.SphereGeometry(0.78, 36, 22, 0, Math.PI * 2, 0, Math.PI / 2));
  {
    const positions = riceGeo.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i);
      const y = positions.getY(i);
      const z = positions.getZ(i);
      const bump =
        1 +
        0.045 * Math.sin(x * 7.3 + 0.6) +
        0.04 * Math.cos(z * 8.1 - 0.4) +
        0.025 * Math.sin((x + z) * 11.2);
      positions.setXYZ(i, x * bump, y * 0.56 * bump, z * bump);
    }
    positions.needsUpdate = true;
    riceGeo.computeVertexNormals();
  }
  const riceMound = new THREE.Mesh(riceGeo, rice);
  riceMound.position.y = 0.2;
  bowl.add(riceMound);

  // Instanced grains with stable seeded positions on the mound.
  const random = seeded(20261222);
  const grainGeo = track(new THREE.SphereGeometry(0.032, 7, 5));
  const grainMesh = new THREE.InstancedMesh(grainGeo, grain, 34);
  {
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 34; i++) {
      const radius = 0.68 * Math.sqrt(random());
      const angle = random() * Math.PI * 2;
      const x = radius * Math.cos(angle);
      const z = radius * Math.sin(angle);
      const dome = Math.sqrt(Math.max(0, 1 - (radius / 0.8) ** 2));
      const y = 0.2 + 0.54 * 0.56 * dome + 0.018 + random() * 0.02;
      dummy.position.set(x, y, z);
      dummy.rotation.set(random() * Math.PI, random() * Math.PI, random() * Math.PI);
      dummy.scale.set(1.9 + random() * 0.7, 0.72, 0.72);
      dummy.updateMatrix();
      grainMesh.setMatrixAt(i, dummy.matrix);
    }
    grainMesh.instanceMatrix.needsUpdate = true;
  }
  bowl.add(grainMesh);

  // Instanced herb leaves.
  const herbGeo = track(new THREE.SphereGeometry(0.075, 8, 6));
  const herbMesh = new THREE.InstancedMesh(herbGeo, herb, 16);
  {
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 16; i++) {
      const radius = 0.7 * Math.sqrt(random());
      const angle = random() * Math.PI * 2;
      const x = radius * Math.cos(angle);
      const z = radius * Math.sin(angle);
      const dome = Math.sqrt(Math.max(0, 1 - (radius / 0.82) ** 2));
      const y = 0.2 + 0.54 * 0.56 * dome + 0.035 + random() * 0.02;
      dummy.position.set(x, y, z);
      dummy.rotation.set(random() * 0.6, random() * Math.PI, random() * 0.6);
      dummy.scale.set(1.1 + random() * 0.5, 0.28, 0.6 + random() * 0.3);
      dummy.updateMatrix();
      herbMesh.setMatrixAt(i, dummy.matrix);
    }
    herbMesh.instanceMatrix.needsUpdate = true;
  }
  bowl.add(herbMesh);

  // Three browned paneer cubes with sear marks, seated on the mound.
  const cubeGeo = track(new THREE.BoxGeometry(0.27, 0.23, 0.27));
  const searGeo = track(new THREE.BoxGeometry(0.17, 0.012, 0.032));
  const cubes: { position: [number, number, number]; rotation: [number, number, number] }[] = [
    { position: [0.3, 0.58, 0.16], rotation: [0.16, 0.5, -0.1] },
    { position: [-0.26, 0.56, 0.22], rotation: [-0.12, -0.35, 0.16] },
    { position: [0.02, 0.63, -0.3], rotation: [0.22, 0.9, 0.08] },
  ];
  for (const config of cubes) {
    const cube = new THREE.Group();
    const body = new THREE.Mesh(cubeGeo, paneer);
    cube.add(body);
    const markA = new THREE.Mesh(searGeo, sear);
    markA.position.set(0, 0.121, -0.045);
    markA.rotation.y = 0.22;
    cube.add(markA);
    const markB = new THREE.Mesh(searGeo, sear);
    markB.position.set(0.02, 0.121, 0.05);
    markB.rotation.y = -0.18;
    cube.add(markB);
    cube.position.set(...config.position);
    cube.rotation.set(...config.rotation);
    bowl.add(cube);
  }

  // Lime wedge resting near the rim.
  const lime = new THREE.Group();
  const wedgeGeo = track(
    new THREE.CylinderGeometry(0.27, 0.27, 0.1, 24, 1, false, 0, Math.PI / 2),
  );
  const rind = new THREE.Mesh(wedgeGeo, limeRind);
  lime.add(rind);
  const pithGeo = track(
    new THREE.CylinderGeometry(0.235, 0.235, 0.108, 24, 1, false, 0.05, Math.PI / 2 - 0.1),
  );
  const pith = new THREE.Mesh(pithGeo, limePith);
  pith.position.y = 0.006;
  lime.add(pith);
  lime.position.set(0.82, 0.46, 0.42);
  lime.rotation.set(0.15, -0.5, 0.28);
  bowl.add(lime);

  // Steam ribbons. Their scale and opacity animate only on a turn.
  const steam = new THREE.Group();
  const steamCurves = [
    [
      [0.05, 0.78, 0.05],
      [-0.08, 1.02, 0.02],
      [0.08, 1.26, -0.03],
      [-0.04, 1.52, 0.02],
    ],
    [
      [0.28, 0.74, -0.15],
      [0.42, 0.98, -0.12],
      [0.24, 1.2, -0.16],
      [0.36, 1.42, -0.12],
    ],
    [
      [-0.25, 0.72, 0.1],
      [-0.36, 0.94, 0.14],
      [-0.2, 1.14, 0.1],
      [-0.3, 1.34, 0.14],
    ],
  ];
  for (const points of steamCurves) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    const tube = track(new THREE.TubeGeometry(curve, 22, 0.014, 6, false));
    steam.add(new THREE.Mesh(tube, steamMat));
  }
  steam.position.y = 0.04;
  bowl.add(steam);

  // Grounded contact shadow from a generated radial gradient texture.
  const shadowCanvas = document.createElement("canvas");
  shadowCanvas.width = 256;
  shadowCanvas.height = 256;
  const shadowContext = shadowCanvas.getContext("2d");
  if (shadowContext) {
    const gradient = shadowContext.createRadialGradient(128, 128, 18, 128, 128, 124);
    gradient.addColorStop(0, "rgba(40, 22, 8, 0.5)");
    gradient.addColorStop(0.55, "rgba(40, 22, 8, 0.24)");
    gradient.addColorStop(1, "rgba(40, 22, 8, 0)");
    shadowContext.fillStyle = gradient;
    shadowContext.fillRect(0, 0, 256, 256);
  }
  const shadowTexture = track(new THREE.CanvasTexture(shadowCanvas));
  const shadowMat = track(
    new THREE.MeshBasicMaterial({
      map: shadowTexture,
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    }),
  );
  const shadowGeo = track(new THREE.PlaneGeometry(3.6, 3.6));
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -0.02;
  scene.add(shadow);

  for (const material of [
    glaze,
    clay,
    cream,
    innerGlaze,
    rice,
    grain,
    paneer,
    sear,
    herb,
    limeRind,
    limePith,
    steamMat,
  ]) {
    disposables.push(material);
  }

  // Interaction state.
  const BASE_ROTATION_Y = 0.45;
  const MAX_TILT = THREE.MathUtils.degToRad(6);
  const MAX_DRAG = 0.9;
  let tiltX = 0;
  let tiltZ = 0;
  let targetTiltX = 0;
  let targetTiltZ = 0;
  let dragOffset = 0;
  let targetDragOffset = 0;
  let dragging = false;
  let pointerStartX = 0;
  let pointerStartOffset = 0;
  let moved = 0;
  let turnStart: number | null = null;
  let turnDirection = 1;
  let steamBurst: number | null = null;
  const entranceStart = performance.now();
  let animating = true;
  let rafId: number | null = null;
  let disposed = false;
  let inView = true;
  let visible = document.visibilityState !== "hidden";
  let ready = false;

  function render() {
    renderer.render(scene, camera);
  }

  function requestFrame() {
    if (disposed || rafId !== null) return;
    if (!inView || !visible) return;
    rafId = requestAnimationFrame(frame);
  }

  function frame(now: number) {
    rafId = null;
    if (disposed || !inView || !visible) return;
    let active = false;

    // Entrance: ease up 10px with a small rotation and settle within 550ms.
    const entranceElapsed = now - entranceStart;
    if (entranceElapsed < 550) {
      const t = easeOutCubic(clamp(entranceElapsed / 550, 0, 1));
      bowl.position.y = -0.1 + 0.1 * t;
      bowl.rotation.y = BASE_ROTATION_Y + 0.4 * (1 - t);
      active = true;
    } else {
      bowl.position.y = 0;
      active = animating;
    }

    // Parallax and drag easing.
    const smooth = 0.14;
    tiltX += (targetTiltX - tiltX) * smooth;
    tiltZ += (targetTiltZ - tiltZ) * smooth;
    if (Math.abs(targetTiltX - tiltX) > 0.0008 || Math.abs(targetTiltZ - tiltZ) > 0.0008) {
      active = true;
    }
    if (!dragging) {
      targetDragOffset += (0 - targetDragOffset) * 0.12;
      if (Math.abs(targetDragOffset) > 0.0008) active = true;
    }
    dragOffset += (targetDragOffset - dragOffset) * 0.18;
    if (Math.abs(targetDragOffset - dragOffset) > 0.0008) active = true;

    stage.rotation.x = clamp(tiltX, -MAX_TILT, MAX_TILT);
    stage.rotation.z = clamp(tiltZ, -MAX_TILT, MAX_TILT);

    // Short turn from the accessible control or a tap.
    let turnOffset = 0;
    if (turnStart !== null) {
      const t = clamp((now - turnStart) / 460, 0, 1);
      turnOffset = Math.sin(Math.PI * easeOutCubic(t)) * 0.95 * turnDirection;
      active = true;
      if (t >= 1) {
        turnStart = null;
        if (steamBurst === null) steamBurst = now;
      }
    }
    if (entranceElapsed >= 550) {
      bowl.rotation.y = BASE_ROTATION_Y + dragOffset + turnOffset;
    }

    if (steamBurst !== null) {
      const t = clamp((now - steamBurst) / 620, 0, 1);
      steam.position.y = 0.04 + t * 0.16;
      steamMat.opacity = 0.34 * (1 - t) + 0.08;
      steam.scale.setScalar(1 + t * 0.06);
      active = true;
      if (t >= 1) {
        steam.position.y = 0.04;
        steamMat.opacity = 0.34;
        steam.scale.setScalar(1);
        steamBurst = null;
      }
    }

    render();
    if (!ready) {
      ready = true;
      renderer.domElement.style.opacity = "1";
      options.onReady?.();
    }
    if (active) {
      requestFrame();
    } else {
      animating = false;
    }
  }

  function resize() {
    if (disposed) return;
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    render();
    requestFrame();
  }

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  resize();

  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      inView = entries.some((entry) => entry.isIntersecting);
      if (inView) requestFrame();
    },
    { threshold: 0.01 },
  );
  intersectionObserver.observe(host);

  function onVisibility() {
    visible = document.visibilityState !== "hidden";
    if (visible) requestFrame();
  }
  document.addEventListener("visibilitychange", onVisibility);

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    dragging = true;
    moved = 0;
    pointerStartX = event.clientX;
    pointerStartOffset = targetDragOffset;
    animating = true;
    try {
      host.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture can fail if the pointer is already released.
    }
  }

  function onPointerMove(event: PointerEvent) {
    if (dragging) {
      const dx = event.clientX - pointerStartX;
      moved = Math.max(moved, Math.abs(dx));
      targetDragOffset = clamp(pointerStartOffset + dx * 0.012, -MAX_DRAG, MAX_DRAG);
      requestFrame();
      return;
    }
    if (event.pointerType === "mouse") {
      const rect = host.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const nx = clamp((event.clientX - rect.left) / rect.width - 0.5, -0.5, 0.5);
      const ny = clamp((event.clientY - rect.top) / rect.height - 0.5, -0.5, 0.5);
      targetTiltZ = -nx * 2 * MAX_TILT;
      targetTiltX = ny * 2 * MAX_TILT;
      animating = true;
      requestFrame();
    }
  }

  function endDrag(event: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    targetDragOffset = 0;
    try {
      host.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore release failures.
    }
    if (moved < 6) {
      turn();
    } else {
      requestFrame();
    }
  }

  function onPointerLeave() {
    targetTiltX = 0;
    targetTiltZ = 0;
    if (!dragging) requestFrame();
  }

  function onPointerCancel(event: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    targetDragOffset = 0;
    try {
      host.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore release failures.
    }
    requestFrame();
  }

  host.addEventListener("pointerdown", onPointerDown);
  host.addEventListener("pointermove", onPointerMove);
  host.addEventListener("pointerup", endDrag);
  host.addEventListener("pointercancel", onPointerCancel);
  host.addEventListener("pointerleave", onPointerLeave);

  function turn() {
    if (disposed) return;
    turnDirection = -turnDirection;
    turnStart = performance.now();
    animating = true;
    requestFrame();
  }

  function onContextLost(event: Event) {
    event.preventDefault();
    if (disposed) return;
    if (rafId !== null) cancelAnimationFrame(rafId);
    rafId = null;
    options.onContextLost?.();
  }
  renderer.domElement.addEventListener("webglcontextlost", onContextLost);

  animating = true;
  requestFrame();

  return {
    turn,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = null;
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      host.removeEventListener("pointerdown", onPointerDown);
      host.removeEventListener("pointermove", onPointerMove);
      host.removeEventListener("pointerup", endDrag);
      host.removeEventListener("pointercancel", onPointerCancel);
      host.removeEventListener("pointerleave", onPointerLeave);
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      for (const resource of disposables) {
        try {
          resource.dispose();
        } catch {
          // Best-effort cleanup.
        }
      }
      renderer.dispose();
      if (renderer.domElement.parentElement === host) {
        host.removeChild(renderer.domElement);
      }
    },
  };
}
