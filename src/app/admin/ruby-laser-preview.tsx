"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { speedy } from "./speedy";
import { stockMaterial } from "@/lib/materials";
import type { ProductionFile } from "@/lib/ruby-batch";
import { RUBY_BED, svgPhysicalSize, type BedPoint } from "@/lib/ruby-bed";
import { svgImage } from "@/components/design-preview";
import { STAMP_THICKNESS_MM } from "@/workflow/policy";

type View = "Machine" | "Bed" | "Front";

export default function LaserPreview({
  file,
  origin,
}: {
  file?: ProductionFile;
  origin?: BedPoint;
}) {
  const orient = useRef<(view: View) => void>(() => {});
  const [view, select] = useState<View>("Machine");
  const viewport = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const originX = origin?.x,
    originY = origin?.y;
  const size = file ? svgPhysicalSize(file.svg) : undefined;
  useEffect(() => {
    const target = viewport.current;
    if (!target) return;
    setError(false);
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1000, 1000, 1000, -1000, 1, 14000);
    const poses = {
      Machine: { eye: [1800, 1580, 3750], y: -60, frame: 2320 },
      Bed: { eye: [0, 4450, 0.02], y: 0, frame: 1060 },
      Front: { eye: [0, 925, 4300], y: -325, frame: 1590 },
    } as const;
    camera.position.set(...poses.Machine.eye);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setError(true);
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.07;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.domElement.setAttribute(
      "aria-label",
      "Speedy 400 flexx model with a 1016 by 610 millimeter bed and material at physical scale",
    );
    target.append(renderer.domElement);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, poses.Machine.y, 0);
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.minDistance = 1100;
    controls.maxDistance = 4200;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.update();
    const textures: THREE.Texture[] = [];
    const { box, key, setLid, cutaway } = speedy(
      scene,
      textures,
      originX !== undefined && originY !== undefined ? { x: originX, y: originY } : undefined,
    );
    let frame: number = poses.Machine.frame;
    let opening = 1;
    let aspect = 1;
    let anim = 0;
    function project() {
      const span = Math.max(frame, (frame < 1200 ? 1450 : 2050) / aspect);
      camera.top = span / 2;
      camera.bottom = -span / 2;
      camera.left = (-span * aspect) / 2;
      camera.right = (span * aspect) / 2;
      camera.updateProjectionMatrix();
    }
    orient.current = (v) => {
      cancelAnimationFrame(anim);
      const pose = poses[v],
        now = performance.now(),
        start = camera.position.clone(),
        end = new THREE.Vector3(...pose.eye);
      const from = frame,
        initial = opening,
        y0 = controls.target.y;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const step = (time: number) => {
        const t = reduce ? 1 : Math.min(1, Math.max(0, (time - now) / 520)),
          ease = t * t * (3 - 2 * t);
        camera.position.lerpVectors(start, end, ease);
        controls.target.y = y0 + (pose.y - y0) * ease;
        opening = initial + ((v === "Front" ? 0 : 1) - initial) * ease;
        frame = from + (pose.frame - from) * ease;
        setLid(opening);
        cutaway(v === "Bed" && ease > 0.55);
        project();
        controls.update();
        draw();
        if (t < 1) anim = requestAnimationFrame(step);
      };
      anim = requestAnimationFrame(step);
    };
    select("Machine");
    const draw = () => renderer.render(scene, camera);
    let cancelled = false;
    const footprint = file ? svgPhysicalSize(file.svg) : undefined;
    if (file && footprint && (file.kind !== "stamp" || originX !== undefined)) {
      const image = new window.Image();
      image.src = svgImage(file.svg);
      void image
        .decode()
        .then(() => {
          if (cancelled) return;
          const { width, height } = footprint;
          const x = -RUBY_BED.width / 2 + (originX ?? 0) + width / 2;
          const z = -RUBY_BED.height / 2 + (originY ?? 0) + height / 2;
          const thickness = file.kind === "stamp" ? STAMP_THICKNESS_MM : file.thicknessMm;
          const color =
            file.kind === "stamp"
              ? "#b3a797"
              : (stockMaterial(file.materialId ?? "")?.color ?? "#a2b4c6");
          box([width, thickness, height], [x, 6 + thickness / 2, z], color);
          const texture = new THREE.Texture(image);
          texture.needsUpdate = true;
          texture.colorSpace = THREE.SRGBColorSpace;
          textures.push(texture);
          const artwork = new THREE.Mesh(
            new THREE.PlaneGeometry(width, height),
            new THREE.MeshBasicMaterial({
              map: texture,
              transparent: true,
              side: THREE.DoubleSide,
            }),
          );
          artwork.rotation.x = -Math.PI / 2;
          artwork.position.set(x, 6.2 + thickness, z);
          scene.add(artwork);
          draw();
        })
        .catch(() => {
          if (!cancelled) setError(true);
        });
    }
    controls.addEventListener("change", draw);
    const resize = new ResizeObserver(() => {
      const { width, height } = target.getBoundingClientRect();
      if (width < 1 || height < 1) return;
      renderer.setSize(width, height, false);
      aspect = width / height;
      project();
      draw();
    });
    resize.observe(target);
    return () => {
      cancelled = true;
      cancelAnimationFrame(anim);
      resize.disconnect();
      controls.dispose();
      for (const texture of textures) texture.dispose();
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
          object.geometry.dispose();
          for (const material of Array.isArray(object.material)
            ? object.material
            : [object.material])
            material.dispose();
        }
      });
      key.shadow.map?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [file, originX, originY]);
  return (
    <div className="ruby-laser-canvas" ref={viewport}>
      {error ? (
        <p>3D preview unavailable. You can still review the files.</p>
      ) : (
        <div className="model-camera" role="group" aria-label="Machine view">
          {(["Machine", "Bed", "Front"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => {
                select(v);
                orient.current(v);
              }}
            >
              {v}
            </button>
          ))}
        </div>
      )}
      {!error && file && (
        <span className="ruby-material-scale">
          {!size
            ? "Physical size unavailable"
            : file.kind === "stamp" && !origin
              ? "Stamp position not set"
              : `${file.dimensions} · actual scale`}
        </span>
      )}
    </div>
  );
}
