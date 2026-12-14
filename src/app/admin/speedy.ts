import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RUBY_BED, type BedPoint } from "@/lib/ruby-bed";

type V = [number, number, number];
// Positions are in millimeters, relative to the center of the usable bed.
// The cabinet and console are illustrative, never a source of device status.
export function speedy(scene: T.Scene, textures: T.Texture[], origin?: BedPoint) {
  const ceramic = "#dedfe1",
    ice = "#eff1f4",
    iron = "#252932",
    ink = "#10141b",
    steel = "#929eac",
    red = "#d52a34";
  const materials = new Map<string, T.MeshStandardMaterial>();
  function surface(color: string) {
    let m = materials.get(color);
    if (!m) {
      const metal = color === steel;
      m = new T.MeshStandardMaterial({
        color,
        roughness: metal ? 0.29 : color === red ? 0.32 : 0.54,
        metalness: metal ? 0.54 : 0.09,
      });
      materials.set(color, m);
    }
    return m;
  }
  function solid(g: T.BufferGeometry, at: V, c: string, parent: T.Object3D = scene) {
    const obj = new T.Mesh(g, surface(c));
    obj.position.set(...at);
    obj.castShadow = obj.receiveShadow = true;
    parent.add(obj);
    return obj;
  }
  function box(size: V, at: V, c: string, parent: T.Object3D = scene, r = 0) {
    return solid(
      r ? new RoundedBoxGeometry(...size, 2, r) : new T.BoxGeometry(...size),
      at,
      c,
      parent,
    );
  }
  function rod(from: V, to: V, r: number, color: string, parent: T.Object3D = scene) {
    const a = new T.Vector3(...from),
      b = new T.Vector3(...to);
    const obj = solid(
      new T.CylinderGeometry(r, r, a.distanceTo(b), 16),
      a.clone().lerp(b, 0.5).toArray(),
      color,
      parent,
    );
    obj.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), b.sub(a).normalize());
    return obj;
  }
  function decal(
    w: number,
    h: number,
    at: V,
    paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
    parent: T.Object3D = scene,
  ) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * 1.5);
    canvas.height = Math.round(h * 1.5);
    const c = canvas.getContext("2d")!;
    paint(c, canvas.width, canvas.height);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 4;
    textures.push(map);
    const obj = new T.Mesh(
      new T.PlaneGeometry(w, h),
      new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }),
    );
    obj.position.set(...at);
    parent.add(obj);
    return obj;
  }
  // Floating cabinet, casters, lower shelf and rear grille.
  box([1340, 515, 848], [0, -283, -16], iron, scene, 12);
  box([1320, 28, 839], [0, -796, -13], iron, scene, 8);
  box([1160, 256, 24], [0, -666, -375], ink);
  for (let i = -5; i <= 5; i++)
    box([10, 262, 9], [95 * i, -666, -357], "#363b44").rotation.z = 0.41;
  box([1120, 126, 58], [0, -470, 413], ceramic, scene, 6);
  box([1120, 365, 63], [0, -218, 424], red, scene, 8);
  box([1110, 25, 16], [0, -29, 441], "#961e29", scene, 3);
  box([1100, 7, 20], [0, -11, 438], "#ee4142", scene, 2);
  box([1090, 75, 48], [0, 45, -403], ceramic, scene, 7);
  box([1090, 38, 54], [0, 106, -410], iron, scene, 5);
  for (const sign of [-1, 1]) {
    const x = 635 * sign;
    box([148, 310, 862], [x, -665, 0], iron, scene, 9);
    box([158, 664, 918], [x, -204, 0], ceramic, scene, 10);
    box([160, 19, 914], [x, 132, 0], ice, scene, 5);
    box([120, 620, 814], [x + 17 * sign, -199, 0], "#d0d3d9", scene, 7);
    box([126, 598, 795], [x + 14.8 * sign, -199, 0], ceramic, scene, 6);
    for (const z of [-361, 361]) {
      box([78, 37, 62], [x, -823, z], steel, scene, 6);
      rod([x - 24, -849, z], [x + 24, -849, z], 29, ink);
      rod([x - 26, -849, z], [x + 26, -849, z], 13, steel);
      for (const y of [68, -475]) rod([sign * 709, y, z], [sign * 717, y, z], 6, steel);
    }
    decal(250, 154, [sign * 714, -367, -156], (c, w, h) => {
      c.fillStyle = "#59616f";
      for (let y = 10; y < h - 7; y += 18)
        for (let i = 0; i < 3; i++) c.fillRect((i * w) / 3, y, w / 3 - 16, 6);
    }).rotation.y = (sign * Math.PI) / 2;
    box([32, 55, 744], [sign * 544, 23, 0], ice, scene, 3);
    box([18, 9, 715], [sign * 542, 55, 0], steel, scene, 2);
    box([5, 9, 572], [sign * 529, 35, 0], "#fefeff");
    box([12, 12, 710], [sign * 517, 5, 0], ink);
    box([87, 11, 70], [sign * 521, 126, -382], iron, scene, 3);
  }
  decal(1050, 322, [0, -221, 456.5], (c, w, h) => {
    c.fillStyle = "#fff";
    c.font = "italic 64px Arial";
    c.fillText("Speedy", 24, 103);
    c.font = "italic bold 64px Arial";
    c.fillText("400", 248, 103);
    c.font = "italic 38px Arial";
    c.fillText("flexx", 367, 102);
    c.font = "italic 900 121px Arial";
    c.textAlign = "right";
    c.fillText("trotec", w - 38, h - 92);
    c.font = "27px Arial";
    c.fillText("laser. marking cutting engraving", w - 38, h - 50);
    c.fillStyle = "#8b101d";
    for (let i = 0; i < 34; i++) c.fillRect(2 + i * 46, 2, 34, 7);
  });
  // The print surface is kept at y=5. Sheet footprints start at the rear left.
  const { width: w, height: d } = RUBY_BED;
  box([1096, 40, 760], [0, -20, 2], ink);
  box([w, 10, d], [0, 0, 0], "#59626e");
  decal(w, d, [0, 5.35, 0], (c, x, y) => {
    const g = c.createLinearGradient(0, 0, x, y);
    g.addColorStop(0, "#646b78");
    g.addColorStop(0.37, "#a1acb8");
    g.addColorStop(1, "#545d6b");
    c.fillStyle = g;
    c.fillRect(0, 0, x, y);
    c.fillStyle = "#28323b";
    for (let u = 0; u < x; u += x / 80)
      for (let v = 0; v < y; v += y / 48) c.fillRect(u + 6, v + 6, 4, 4);
    c.fillStyle = "#edf5ff";
    for (let i = 0; i < 160; i++) c.fillRect((i * x) / 160, 0, 1.5, i % 4 ? 5 : 13);
    for (let i = 0; i < 96; i++) c.fillRect(0, (i * y) / 96, i % 4 ? 5 : 13, 1.5);
  }).rotation.x = -Math.PI / 2;
  const px = (origin?.x ?? 135) - w / 2,
    pz = (origin?.y ?? 23) - d / 2;
  const gantryStart = scene.children.length;
  box([1098, 52, 54], [0, 83, pz - 28], steel, scene, 5);
  box([1074, 16, 12], [0, 90, pz], iron);
  box([1074, 6, 11], [0, 74, pz], ice);
  box([61, 67, 56], [px, 79, pz - 9], iron, scene, 5);
  box([29, 65, 55], [px - 17, 77, pz], red, scene, 4);
  rod([px, 61, pz], [px, 26, pz], 13, iron);
  rod([px, 28, pz], [px, 20, pz], 7, steel);
  const gantry = scene.children.slice(gantryStart);
  if (origin) rod([px, 10, pz], [px, 11, pz], 4, red);
  // Compact physical controls on the right side of the older enclosure.
  box([110, 5, 189], [635, 143, 292], "#b3b8bc", scene, 2);
  box([106, 3, 184], [635, 147, 292], ice, scene, 1);
  for (const x of [604, 635, 666])
    for (const z of [232, 260, 288, 316, 344]) {
      rod(
        [x, 148, z],
        [x, 152, z],
        10,
        z === 232 && x === 666 ? red : z === 288 && x === 635 ? iron : "#788492",
      );
      rod([x, 152, z], [x, 153, z], 4, ceramic);
    }
  rod([610, 141, 162], [610, 150, 162], 21, "#eabc36");
  rod([610, 150, 162], [610, 172, 162], 15, red);
  rod([661, 141, 162], [661, 154, 162], 12, steel);
  // Glazed lid. Long, soft light strips are reflected in the coating.
  const lid = new T.Group();
  lid.position.set(0, 149, -405);
  scene.add(lid);
  for (const x of [-551, 551]) box([33, 22, 851], [x, 0, 425], iron, lid, 5);
  for (const z of [16, 827]) box([1127, 24, 45], [0, 0, z], ink, lid, 5);
  box([1152, 32, 36], [0, -13, 847], steel, lid, 5);
  box([1123, 8, 15], [0, -32, 853], ice, lid, 3);
  const glass = new T.Mesh(
    new T.BoxGeometry(1076, 5, 774),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec2 v; varying vec3 n; varying vec3 e; void main(){v=uv;vec4 p=modelViewMatrix*vec4(position,1.);e=-p.xyz;n=normalMatrix*normal;gl_Position=projectionMatrix*p;}`,
      fragmentShader: `varying vec2 v;varying vec3 n;varying vec3 e;
 void main(){
 float f=pow(1.-abs(dot(normalize(n),normalize(e))),3.);
 float x=v.x-.36*v.y+.25*normalize(e).x;
 float band=smoothstep(.06,.1,x)*(1.-smoothstep(.25,.26,x))+.55*step(.276,x)*(1.-step(.292,x));
 vec3 col=mix(vec3(.025,.285,.13),vec3(.20,.71,.32),v.y);
 gl_FragColor=vec4(col+band*vec3(.23,.19,.24),.65+.16*f+band*.08);
 }`,
    }),
  );
  glass.position.set(0, 0, 420);
  lid.add(glass);
  const supports = [-1, 1].map((s) => ({
    start: new T.Vector3(s * 546, 88, -137),
    end: new T.Vector3(s * 546, -15, 448),
    rod: rod([0, 0, 0], [0, 1, 0], 6, steel),
    sleeve: rod([0, 0, 0], [0, 1, 0], 11, iron),
  }));
  function setLid(open: number) {
    lid.rotation.x = -open * 1.14;
    for (const arm of supports) {
      const b = arm.end.clone().applyQuaternion(lid.quaternion).add(lid.position);
      const dir = b.clone().sub(arm.start),
        len = dir.length();
      for (const [part, t] of [
        [arm.rod, 1],
        [arm.sleeve, 0.51],
      ] as const) {
        part.scale.y = t * len;
        part.position.copy(arm.start).lerp(b, t / 2);
        part.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir.normalize());
      }
    }
  }
  setLid(1);
  const shadow = decal(2600, 1930, [0, -883, 0], (c, x, y) => {
    c.save();
    c.translate(x / 2, y / 2);
    c.scale(x / 2, y / 2);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, "rgba(0,0,0,0.98)");
    g.addColorStop(0.53, "rgba(0,0,0,0.76)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = g;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  });
  shadow.rotation.x = -Math.PI / 2;
  scene.add(new T.HemisphereLight(0xf5f7ff, 0x8291a3, 1.75));
  const key = new T.DirectionalLight(0xfff8f3, 2.65);
  key.position.set(-900, 2000, 1620);
  key.castShadow = true;
  key.shadow.mapSize.set(1536, 1536);
  Object.assign(key.shadow.camera, {
    left: -1260,
    right: 1260,
    top: 1260,
    bottom: -1260,
    near: 5,
    far: 5100,
  });
  key.shadow.normalBias = 1.5;
  key.shadow.bias = -0.00025;
  key.shadow.radius = 4;
  scene.add(key);
  const rim = new T.DirectionalLight(0xb0d8ff, 2.2);
  rim.position.set(1000, 600, -1100);
  scene.add(rim);
  function cutaway(enabled: boolean) {
    lid.visible = !enabled;
    for (const arm of supports) arm.rod.visible = arm.sleeve.visible = !enabled;
    for (const obj of gantry) obj.visible = !enabled;
  }
  return { box, key, setLid, cutaway };
}
