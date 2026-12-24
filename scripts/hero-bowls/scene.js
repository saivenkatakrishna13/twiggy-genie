import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

// Offline renderer for the landing page bowls. It averages many jittered
// frames, each lit from a different direction with its own shadow map, which
// gives soft area-light shadows, contact occlusion and antialiasing.

const TAU = Math.PI * 2;
let seed = 7;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (a, b) => a + (b - a) * rand();
const pick = (list) => list[Math.floor(rand() * list.length)];

const material = (color, roughness = 0.7, extra = {}) =>
  new THREE.MeshPhysicalMaterial({ color, roughness, side: THREE.DoubleSide, ...extra });

const bumps = (x, z, a = 1) =>
  a * (0.03 * Math.sin(x * 5.3 + 1) * Math.cos(z * 4.7) + 0.02 * Math.sin((x - z) * 8.3));

function bowl() {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 1024;
  const g = canvas.getContext("2d");
  g.fillStyle = "#f5ead8";
  g.fillRect(0, 0, 2048, 1024);
  for (let i = 0; i < 1500; i++) {
    g.fillStyle = `rgba(${pick(["120,82,48", "150,110,70", "90,60,40"])},${between(0.12, 0.5)})`;
    g.beginPath();
    g.ellipse(rand() * 2048, rand() * 1024, between(0.8, 2.8), between(0.8, 3.4), 0, 0, TAU);
    g.fill();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const profile = new THREE.CatmullRomCurve3(
    [
      [0.02, 0.1], [0.5, 0.1], [0.56, 0.0], [0.68, 0.0], [0.76, 0.12], [1.02, 0.3], [1.24, 0.58],
      [1.36, 0.9], [1.375, 0.95], [1.345, 0.975], [1.31, 0.95], [1.19, 0.64], [0.95, 0.38], [0.02, 0.24],
    ].map(([x, y]) => new THREE.Vector3(x, y, 0)),
    false, "catmullrom", 0.25,
  ).getPoints(150).map((p) => new THREE.Vector2(Math.max(0.001, p.x), p.y));
  return new THREE.Mesh(
    new THREE.LatheGeometry(profile, 180),
    material(0xffffff, 0.48, { map, clearcoat: 0.35, clearcoatRoughness: 0.4 }),
  );
}

const mound = (base, height, radius = 1.2) => (x, z) => {
  const r = Math.min(1, Math.hypot(x, z) / radius);
  return base + height * (1 - r * r) + bumps(x, z);
};

function surface(heightAt, color, roughness, radius = 1.21, extra = {}) {
  const geometry = new THREE.CircleGeometry(radius, 128, 0, TAU);
  const rings = new THREE.RingGeometry(0.001, radius, 128, 48);
  geometry.dispose();
  rings.rotateX(-Math.PI / 2);
  const p = rings.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
  rings.computeVertexNormals();
  return new THREE.Mesh(rings, material(color, roughness, extra));
}

function spot(maxRadius) {
  const r = maxRadius * Math.sqrt(rand());
  const a = rand() * TAU;
  return [r * Math.cos(a), r * Math.sin(a)];
}

function scatter(group, geometry, mat, count, place, colors) {
  const mesh = new THREE.InstancedMesh(geometry, mat, count);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  for (let i = 0; i < count; i++) {
    dummy.scale.set(1, 1, 1);
    place(dummy, i);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    if (colors) mesh.setColorAt(i, color.set(pick(colors)).offsetHSL(0, 0, between(-0.03, 0.03)));
  }
  group.add(mesh);
}

function grains(group, heightAt, count, colors) {
  const geometry = new THREE.CapsuleGeometry(0.0165, 0.12, 4, 8);
  scatter(group, geometry, material(0xffffff, 0.5, { sheen: 0.3 }), count, (d) => {
    const [x, z] = spot(1.17);
    d.position.set(x, heightAt(x, z) + between(-0.02, 0.05), z);
    d.rotation.set(Math.PI / 2 + between(-0.5, 0.5), 0, rand() * TAU, "XZY");
    d.scale.set(1, between(0.75, 1.35), 1);
  }, colors);
}

function leafGeometry(length = 0.3, width = 0.15) {
  const g = new THREE.PlaneGeometry(1, 1, 18, 60);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) * 2;
    const v = p.getY(i) + 0.5;
    const w = width * Math.pow(Math.sin(Math.PI * Math.min(1, v * 0.96 + 0.02)), 0.75) * (1 + 0.03 * Math.sin(v * 40));
    const vein = 0.012 * Math.cos((v * 13 - Math.abs(u) * 2.2) * TAU * 0.5);
    p.setXYZ(i, u * w, 0.07 * Math.abs(u) * width * 5 - 0.16 * length * (v - 0.4) ** 2 * 4 + vein, (v - 0.5) * length);
  }
  g.computeVertexNormals();
  return g;
}

function sprig(group, x, y, z, size = 1, color = 0x5fb04a) {
  const mat = material(color, 0.42, { clearcoat: 0.35 });
  const s = new THREE.Group();
  [[0, 0.17, 0.35], [1.7, 0.15, 0.3], [-1.7, 0.15, 0.3], [3.0, 0.1, 0.45], [0.8, 0.09, 0.75], [-0.9, 0.09, 0.8]].forEach(
    ([a, d, lift], i) => {
      const leaf = new THREE.Mesh(leafGeometry(i < 3 ? 0.34 : 0.22, i < 3 ? 0.11 : 0.075), mat);
      leaf.position.z = d;
      const arm = new THREE.Group();
      arm.rotation.set(-lift, a, 0, "YXZ");
      arm.add(leaf);
      s.add(arm);
    },
  );
  s.position.set(x, y, z);
  s.scale.setScalar(size);
  s.rotation.y = rand() * TAU;
  group.add(s);
}

function flecks(group, heightAt, count, colors, scale = 1, radius = 1.1) {
  scatter(group, leafGeometry(0.1, 0.035), material(0xffffff, 0.55), count, (d) => {
    const [x, z] = spot(radius);
    d.position.set(x, heightAt(x, z) + 0.045, z);
    d.rotation.set(between(-0.5, 0.5), rand() * TAU, between(-0.5, 0.5));
    d.scale.setScalar(between(0.6, 1.3) * scale);
  }, colors);
}

const tube = (points, radius, segments = 40) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), segments, radius, 8);

function strips(group, heightAt, count, colors, { length = 0.4, radius = 0.02, lift = 0.05, spread = 0.95, roughness = 0.4, curl = 0.1 } = {}) {
  for (let i = 0; i < count; i++) {
    const [x, z] = spot(spread);
    const a = rand() * TAU;
    const bend = between(-curl, curl);
    const points = [-0.5, -0.17, 0.17, 0.5].map((t) => {
      const px = x + Math.cos(a) * t * length + Math.sin(a) * bend * (1 - 4 * t * t);
      const pz = z + Math.sin(a) * t * length - Math.cos(a) * bend * (1 - 4 * t * t);
      return [px, heightAt(px, pz) + lift + between(-0.01, 0.045), pz];
    });
    group.add(new THREE.Mesh(tube(points, radius * between(0.8, 1.2), 24), material(pick(colors), roughness, { clearcoat: 0.3 })));
  }
}

function paneer(group, x, y, z, size = 0.3) {
  // A subdivided box rounded by hand, so flat faces have vertices to color.
  const geometry = new THREE.BoxGeometry(size, size * 0.74, size, 30, 30, 30);
  const p = geometry.attributes.position;
  const half = new THREE.Vector3(size / 2, size * 0.37, size / 2).subScalar(0.04);
  const v = new THREE.Vector3(), inner = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    inner.copy(v).clamp(half.clone().negate(), half);
    v.sub(inner).setLength(0.04 + 0.004 * Math.sin(i * 1.7)).add(inner);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  const colors = [];
  const a = new THREE.Color("#fff3cf"), b = new THREE.Color("#f39a1c"), c = new THREE.Color("#8a3203"), out = new THREE.Color();
  const phase = rand() * 9;
  for (let i = 0; i < p.count; i++) {
    const px = p.getX(i) / size, py = p.getY(i) / size, pz = p.getZ(i) / size;
    const edge = Math.max(Math.abs(px), Math.abs(pz), Math.abs(py) * 1.25);
    const noise = 0.5 + 0.5 * Math.sin(px * 10 + phase) * Math.cos(pz * 8 - phase) * Math.cos(py * 6);
    const second = [Math.abs(px), Math.abs(pz), Math.abs(py) * 1.25].sort((m, n) => n - m)[1];
    out.copy(a).lerp(b, THREE.MathUtils.clamp((noise - 0.5) * 1.1 + (second - 0.3) * 3.6 * edge + between(-0.1, 0.1), 0, 1));
    out.lerp(c, THREE.MathUtils.clamp((second - 0.4) * 7 * (0.2 + noise) + (noise - 0.9) * 4, 0, 0.8));
    colors.push(out.r, out.g, out.b);
  }
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(geometry, material(0xffffff, 0.48, { vertexColors: true, clearcoat: 0.25, clearcoatRoughness: 0.5 }));
  mesh.position.set(x, y, z);
  mesh.rotation.set(between(-0.45, 0.45), rand() * TAU, between(-0.45, 0.45));
  group.add(mesh);
}

function cashew(group, x, y, z) {
  const points = Array.from({ length: 7 }, (_, i) => {
    const a = (i / 6) * 2.5 - 1.25;
    return [0.1 * Math.cos(a), 0, 0.12 * Math.sin(a)];
  });
  const mesh = new THREE.Mesh(tube(points, 0.044, 30), material(0xf0c98a, 0.45, { clearcoat: 0.3 }));
  const caps = [points[0], points[6]].map((p) => {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.044, 16, 12), mesh.material);
    cap.position.set(...p);
    return cap;
  });
  mesh.add(...caps);
  mesh.position.set(x, y, z);
  mesh.rotation.set(between(-0.5, 0.5), rand() * TAU, between(-0.4, 0.4));
  group.add(mesh);
}

function onionRings(group, heightAt, count, colors = ["#6fae45", "#9acb6a", "#4d8f36"], radius = 1) {
  scatter(group, new THREE.TorusGeometry(0.042, 0.013, 10, 24), material(0xffffff, 0.4, { clearcoat: 0.4 }), count, (d) => {
    const [x, z] = spot(radius);
    d.position.set(x, heightAt(x, z) + 0.07, z);
    d.rotation.set(Math.PI / 2 + between(-0.7, 0.7), between(-0.7, 0.7), 0);
    d.scale.setScalar(between(0.7, 1.35));
    d.scale.z *= 1.7;
  }, colors);
}

const DISHES = {
  "paneer-biryani"(g) {
    const h = mound(0.72, 0.42);
    g.add(surface(h, 0xd98a2b, 0.8));
    grains(g, h, 6200, ["#fff0d0", "#ffe9bd", "#fbcf78", "#f5a92e", "#ea8413", "#fdf3dc"]);
    strips(g, h, 34, ["#7a3510", "#94481a", "#5e260a"], { length: 0.3, radius: 0.013, lift: 0.07, curl: 0.13 });
    [[0.05, 0.12], [0.5, 0.28], [-0.48, 0.34], [-0.38, -0.32], [0.42, -0.36], [0.08, 0.68], [-0.82, -0.02], [0.86, -0.08], [0.02, -0.72]]
      .forEach(([x, z]) => paneer(g, x, h(x, z) + 0.12, z, between(0.27, 0.33)));
    [[0.3, 0.55], [-0.2, 0.55], [-0.65, 0.12], [0.68, 0.02], [0.18, -0.2], [-0.1, -0.45]].forEach(([x, z]) => cashew(g, x, h(x, z) + 0.09, z));
    flecks(g, h, 46, ["#3f8f3a", "#2f7a30", "#5aa548"]);
    sprig(g, 0.12, h(0.1, 0.1) + 0.27, -0.06, 1.1);
  },
  "veg-hakka-noodles"(g) {
    const h = mound(0.7, 0.4);
    g.add(surface(h, 0x8a4a18, 0.7));
    const colors = ["#dd9233", "#cf7f24", "#e8a94e", "#bd6c1b"];
    for (let i = 0; i < 330; i++) {
      const [cx, cz] = spot(0.9);
      const r = between(0.2, 0.46), start = rand() * TAU, sweep = between(2.2, 5.6), squash = between(0.6, 1), layer = (i / 330) * 0.15 - 0.02;
      const wobble = rand() * 9;
      const points = Array.from({ length: 12 }, (_, k) => {
        const a = start + (k / 11) * sweep;
        let x = cx + r * Math.cos(a) * (1 + 0.12 * Math.sin(a * 3 + wobble)), z = cz + r * squash * Math.sin(a);
        const d = Math.hypot(x, z);
        if (d > 1.17) { x *= 1.17 / d; z *= 1.17 / d; }
        return [x, h(x, z) + layer + 0.03 * Math.sin(a * 2.3 + wobble), z];
      });
      g.add(new THREE.Mesh(tube(points, 0.0265, 80), material(pick(colors), 0.32, { clearcoat: 0.55, clearcoatRoughness: 0.25 })));
    }
    strips(g, h, 20, ["#f0722a", "#e8601c"], { length: 0.42, radius: 0.021, lift: 0.15 });
    strips(g, h, 14, ["#4f9a3c", "#6db352"], { length: 0.4, radius: 0.024, lift: 0.15 });
    strips(g, h, 11, ["#d8332a", "#c22a22"], { length: 0.4, radius: 0.024, lift: 0.15 });
    strips(g, h, 12, ["#e9f0cf", "#d3e6ae"], { length: 0.46, radius: 0.018, lift: 0.15 });
    onionRings(g, (x, z) => h(x, z) + 0.09, 58);
    sprig(g, -0.05, h(0, 0) + 0.21, 0.02, 0.95, 0x66b452);
  },
  "dal-makhani"(g) {
    const h = (x, z) => 0.83 + bumps(x, z, 0.28);
    g.add(surface(h, 0x5e1f10, 0.24, 1.27, { clearcoat: 0.9, clearcoatRoughness: 0.12 }));
    scatter(g, new THREE.SphereGeometry(0.055, 18, 14), material(0xffffff, 0.26, { clearcoat: 0.85, clearcoatRoughness: 0.15 }), 620, (d) => {
      const [x, z] = spot(1.2);
      d.position.set(x, h(x, z) - between(0.0, 0.03), z);
      d.rotation.set(between(-0.4, 0.4), rand() * TAU, between(-0.4, 0.4));
      const s = between(0.65, 1.15);
      d.scale.set(1.3 * s, 0.75 * s, 0.9 * s);
    }, ["#4a1810", "#5c2214", "#7a3119", "#38110c", "#8b3f20"]);
    const swirl = Array.from({ length: 120 }, (_, i) => {
      const t = i / 119, a = t * TAU * 2.35 + 0.6, r = 0.12 + 0.78 * t;
      const x = r * Math.cos(a), z = r * Math.sin(a);
      return [x, h(x, z) + 0.026, z];
    });
    const cream = new THREE.Mesh(tube(swirl, 0.036, 420), material(0xfff4e0, 0.28, { clearcoat: 0.6 }));
    g.add(cream);
    const butter = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.13, 0.26, 8, 0.045), material(0xffd766, 0.25, { clearcoat: 0.8 }));
    butter.position.set(-0.04, 0.93, 0.03);
    butter.rotation.set(0.08, 0.5, -0.06);
    g.add(butter);
    strips(g, h, 13, ["#f1cf74", "#e8bd58"], { length: 0.27, radius: 0.014, lift: 0.05, spread: 0.6 });
    flecks(g, h, 34, ["#3f8f3a", "#2f7a30", "#5aa548"], 1.1);
    sprig(g, 0.44, 0.9, 0.3, 0.95);
    sprig(g, -0.52, 0.9, -0.32, 0.7);
  },
  raita(g) {
    const h = (x, z) => 0.82 + bumps(x, z, 0.7);
    g.add(surface(h, 0xfffaf0, 0.32, 1.27, { clearcoat: 0.55, clearcoatRoughness: 0.2 }));
    scatter(g, new THREE.CylinderGeometry(0.15, 0.15, 0.035, 32), material(0xffffff, 0.35, { clearcoat: 0.5 }), 17, (d) => {
      const [x, z] = spot(0.95);
      d.position.set(x, h(x, z) + between(0.0, 0.03), z);
      d.rotation.set(between(-0.35, 0.35), 0, between(-0.35, 0.35));
    }, ["#cfe59c", "#bfdc86", "#dcedb4"]);
    scatter(g, new THREE.IcosahedronGeometry(0.036, 0), material(0xffffff, 0.3, { clearcoat: 0.7 }), 60, (d) => {
      const [x, z] = spot(1.05);
      d.position.set(x, h(x, z) + 0.015, z);
      d.rotation.set(rand() * 3, rand() * 3, rand() * 3);
    }, ["#a81e3a", "#c22b48", "#8f1530"]);
    scatter(g, new THREE.IcosahedronGeometry(0.012, 0), material(0xffffff, 0.9), 260, (d) => {
      const [x, z] = spot(0.9);
      d.position.set(x, h(x, z) + 0.02, z);
    }, ["#b5451b", "#7a3b18", "#c9662c"]);
    flecks(g, h, 36, ["#3f8f3a", "#2f7a30"]);
    sprig(g, 0.06, 0.88, 0.05, 1.15);
  },
  "veg-manchurian"(g) {
    const base = mound(0.6, 0.12);
    g.add(surface(base, 0x541c0a, 0.2, 1.22, { clearcoat: 0.9 }));
    const spots = [];
    const ring = (n, r, y, off) => { for (let i = 0; i < n; i++) spots.push([r * Math.cos((i / n) * TAU + off), y, r * Math.sin((i / n) * TAU + off)]); };
    ring(8, 0.88, 0.82, 0.2); ring(5, 0.46, 0.98, 0.5); spots.push([0.02, 1.18, 0.02]);
    for (const [x, y, z] of spots) {
      const geometry = new THREE.SphereGeometry(between(0.27, 0.31), 72, 54);
      const p = geometry.attributes.position, o = rand() * 20;
      const v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        const n = Math.sin(v.x * 15 + o) * Math.cos(v.y * 14 - o) + Math.sin(v.z * 17 + o * 2) * 0.8 + Math.sin((v.x + v.y - v.z) * 31 + o) * 0.45;
        v.multiplyScalar(1 + 0.032 * n);
        p.setXYZ(i, v.x, v.y, v.z);
      }
      geometry.computeVertexNormals();
      const ball = new THREE.Mesh(geometry, material(pick(["#8f3a12", "#7f2f0e", "#a04718"]), 0.24, { clearcoat: 0.95, clearcoatRoughness: 0.14 }));
      ball.position.set(x, y, z);
      ball.rotation.set(rand() * 3, rand() * 3, 0);
      g.add(ball);
    }
    const top = (x, z) => Math.max(...spots.map(([sx, sy, sz]) => { const d = Math.hypot(x - sx, z - sz); return d < 0.28 ? sy + Math.sqrt(0.0784 - d * d) : 0.7; }));
    onionRings(g, (x, z) => top(x, z) - 0.05, 85, undefined, 1.08);
    strips(g, (x, z) => top(x, z) - 0.03, 7, ["#d8332a"], { length: 0.16, radius: 0.016, spread: 0.7 });
    sprig(g, 0.02, 1.47, 0.02, 0.85);
  },
  "jeera-rice"(g) {
    const h = mound(0.72, 0.44);
    g.add(surface(h, 0xefe3c6, 0.85));
    grains(g, h, 6200, ["#fffaf0", "#fff6e4", "#fffdf7", "#fbeed2"]);
    scatter(g, new THREE.CapsuleGeometry(0.0105, 0.05, 4, 8), material(0xffffff, 0.7), 300, (d) => {
      const [x, z] = spot(1.1);
      d.position.set(x, h(x, z) + 0.062, z);
      d.rotation.set(Math.PI / 2 + between(-0.4, 0.4), 0, rand() * TAU, "XZY");
    }, ["#6d431c", "#7f5226", "#573314"]);
    flecks(g, h, 58, ["#3f8f3a", "#2f7a30", "#5aa548"]);
    sprig(g, 0.0, h(0, 0) + 0.05, 0.05, 1.15);
  },
};

function lightSamples(count) {
  const list = [];
  const key = new THREE.Vector3(-0.55, 0.95, 0.42).normalize();
  for (let i = 0; i < count; i++) {
    const u = (i + 0.5) / count, a = i * 2.399963;
    if (i % 3 === 0) {
      const d = key.clone().add(new THREE.Vector3(between(-0.26, 0.26), between(-0.2, 0.2), between(-0.26, 0.26))).normalize();
      list.push({ d, color: 0xffecd2, power: 4.6 });
    } else {
      const y = Math.sqrt(1 - u * 0.93), r = Math.sqrt(1 - y * y);
      list.push({ d: new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a)), color: 0xeef2ff, power: 2.15 });
    }
  }
  return list;
}

const aces = (x) => Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
const srgb = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);

window.renderBowl = async (name, size, samples, quality) => {
  seed = [...name].reduce((n, c) => n * 31 + c.charCodeAt(0), 7) | 0;
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0, 0);
  const scene = new THREE.Scene();
  const env = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.03);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.24;
  const group = new THREE.Group();
  group.add(bowl());
  DISHES[name](group);
  group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(group);
  const camera = new THREE.PerspectiveCamera(20, 1, 0.1, 40);
  camera.position.set(0, 8.0, 5.5);
  camera.lookAt(0, 0.62, 0);
  const light = new THREE.DirectionalLight();
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  Object.assign(light.shadow.camera, { left: -1.8, right: 1.8, top: 1.8, bottom: -1.8, near: 1, far: 14 });
  light.shadow.normalBias = 0.012;
  light.shadow.bias = -0.0004;
  light.target.position.set(0, 0.6, 0);
  scene.add(light, light.target);
  const target = new THREE.WebGLRenderTarget(size, size, { type: THREE.FloatType });
  const sum = new Float32Array(size * size * 4), frame = new Float32Array(size * size * 4);
  const list = lightSamples(samples);
  for (const s of list) {
    light.position.copy(s.d).multiplyScalar(7).add(light.target.position);
    light.color.set(s.color);
    light.intensity = s.power;
    camera.setViewOffset(size, size, rand() - 0.5, rand() - 0.5, size, size);
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, size, size, frame);
    for (let i = 0; i < sum.length; i++) sum[i] += Math.min(frame[i], 12);
  }
  const image = new ImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const from = ((size - 1 - y) * size + x) * 4, to = (y * size + x) * 4;
    const alpha = sum[from + 3] / samples;
    if (alpha <= 0) continue;
    for (let c = 0; c < 3; c++) image.data[to + c] = 255 * srgb(aces((sum[from + c] / samples / alpha) * 1.02));
    image.data[to + 3] = 255 * alpha;
  }
  let [l, t, r, b] = [size, size, 0, 0];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (image.data[(y * size + x) * 4 + 3] > 4) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
  const pad = Math.round(size * 0.012);
  const canvas = document.createElement("canvas");
  canvas.width = r - l + 1 + pad * 2;
  canvas.height = b - t + 1 + pad * 2;
  canvas.getContext("2d").putImageData(image, pad - l, pad - t);
  renderer.dispose();
  return { url: canvas.toDataURL("image/webp", quality), width: canvas.width, height: canvas.height };
};
window.ready = true;
