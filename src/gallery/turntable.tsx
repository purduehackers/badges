"use client";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Icon } from "@/components/ph/icon";

// Trace the extruded silhouette in object space. The color texture stores the
// artwork on the front face and its alpha describes the original cut path.
const fragment = `
uniform sampler2D art;
uniform vec2 aspect;
uniform vec2 turn;
uniform vec2 viewport;
uniform float retro;
uniform float depth;
uniform float gloss;
uniform float transmission;
uniform float spectral;
varying vec2 tex;
float bayer(vec2 p){
 vec2 b = mod(floor(p),2.);
 return 2.*b.x + 3.*b.y - 4.*b.x*b.y;
}
mat2 rot(float a) {return mat2(cos(a),sin(a),-sin(a),cos(a));}
vec3 localPoint(vec3 p) {
 p.yz=rot(turn.y)*p.yz;
 p.xz=rot(turn.x)*p.xz;
 return p;
}
void main(){
 vec2 screen=(tex-.5)*viewport/min(viewport.x,viewport.y)*2.14;
 vec3 o=localPoint(vec3(screen,3.0));
 vec3 d=localPoint(vec3(screen*.09,-1.0));
 vec3 h=vec3(aspect,depth);
 vec3 i0=(-h-o)/(d+vec3(.00001)), i1=(h-o)/(d+vec3(.00001));
 vec3 a=min(i0,i1), b=max(i0,i1);
 float start=max(max(a.x,a.y),a.z),stop=min(min(b.x,b.y),b.z);
 if(start>stop) discard;
 float stepT=max(.004,(stop-start)/64.);
 vec3 p=o+d*start;
 vec4 ink=vec4(0.);
 for(int i=0;i<=64;i++){
  ink=texture2D(art,clamp(.5+.5*p.xy/aspect,.001,.999));
  if(ink.a>.48) break;
  p+=d*stepT;
  if(p.z>h.z+.001||p.z< -h.z-.001||abs(p.x)>h.x||abs(p.y)>h.y)discard;
 }
 if(ink.a<.48)discard;
 float edge=step(abs(p.z),h.z-.001);
 float f=abs(localPoint(vec3(0.,0.,1.)).z);
 float stripe=pow(max(0.,1.-abs(p.x*.67+p.y*.34+sin(turn.x*2.)*.78)),7.);
 float rim=pow(1.-f,2.);
 vec3 color=ink.rgb*(.82+.21*f)+gloss*(stripe*vec3(.24,.25,.27)+rim*.24);
 if(spectral>.5)color+=.16*sin(vec3(0.,2.1,4.2)+p.x*3.+turn.x*4.+turn.y*2.);
 float opacity=1.-transmission*f*(1.-smoothstep(.68,.98,min(ink.r,min(ink.g,ink.b))));
 if(edge>.5){
   color=ink.rgb*(.55+.18*sin(p.z*95.))+gloss*(.08+.22*stripe+.12*rim);
   opacity=1.;
 }
 vec2 px=gl_FragCoord.xy;
 float bias=(4.*bayer(px)+bayer(px*.5)+.5)/16.;
 color=mix(color,floor(color*6.+bias)/6.,retro);
 gl_FragColor=vec4(color,opacity);
}`;

export function Turntable({
  src,
  label,
  finish,
  thicknessMm = 3.175,
}: {
  src: string;
  label: string;
  finish: string;
  thicknessMm?: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [retro, setRetro] = useState(true),
    [ready, setReady] = useState(false);
  const [flat, setFlat] = useState(false),
    [lost, setLost] = useState(false);
  const pose = useRef({ x: -0.36, y: 0.15 });
  const draw = useRef<() => void>(() => {});
  const pointer = useRef<{ x: number; y: number; id: number } | undefined>(undefined);
  useEffect(() => {
    let stopped = false;
    let dispose: undefined | (() => void);
    const el = host.current;
    if (!el || flat) return;
    setReady(false);
    void import("three")
      .then(async (T) => {
        const texture = await new T.TextureLoader().loadAsync(src);
        if (stopped) {
          texture.dispose();
          return;
        }
        const renderer = new T.WebGLRenderer({ alpha: true, antialias: false });
        const img = texture.image as HTMLImageElement,
          extent = Math.max(img.width, img.height);
        texture.minFilter = T.LinearFilter;
        texture.generateMipmaps = false;
        const uniforms = {
          art: { value: texture },
          aspect: { value: new T.Vector2(img.width / extent, img.height / extent) },
          turn: { value: new T.Vector2() },
          viewport: { value: new T.Vector2() },
          depth: { value: (0.069 * thicknessMm) / 3.175 },
          gloss: {
            value:
              (
                {
                  mirror: 2.3,
                  metal: 1.45,
                  wood: 0.09,
                  matte: 0,
                  pearlescent: 0.75,
                  glitter: 1.35,
                } as Record<string, number>
              )[finish] ?? 1,
          },
          transmission: {
            value: finish === "transparent" ? 0.19 : finish === "translucent" ? 0.065 : 0,
          },
          spectral: { value: finish === "iridescent" ? 1 : 0 },
          retro: { value: retro ? 1 : 0 },
        };
        const shader = new T.ShaderMaterial({
          uniforms,
          transparent: true,
          vertexShader: "varying vec2 tex;void main(){tex=uv;gl_Position=vec4(position.xy,0.,1.);}",
          fragmentShader: fragment,
        });
        const geo = new T.PlaneGeometry(2, 2),
          scene = new T.Scene(),
          camera = new T.Camera();
        const quad = new T.Mesh(geo, shader);
        quad.frustumCulled = false;
        scene.add(quad);
        const canvas = renderer.domElement;
        const fallback = () => setLost(true);
        canvas.addEventListener("webglcontextlost", fallback);
        el.append(canvas);
        const render = () => {
          uniforms.turn.value.set(pose.current.x, pose.current.y);
          renderer.render(scene, camera);
        };
        draw.current = render;
        const resize = () => {
          const scale = retro ? 0.54 : Math.min(devicePixelRatio, 2);
          const w = Math.max(1, Math.round(el.clientWidth * scale)),
            h = Math.max(1, Math.round(el.clientHeight * scale));
          renderer.setSize(w, h, false);
          uniforms.viewport.value.set(w, h);
          render();
        };
        const observer = new ResizeObserver(resize);
        dispose = () => {
          observer.disconnect();
          canvas.removeEventListener("webglcontextlost", fallback);
          canvas.remove();
          geo.dispose();
          shader.dispose();
          texture.dispose();
          renderer.dispose();
          renderer.forceContextLoss();
          draw.current = () => {};
        };
        observer.observe(el);
        resize();
        setReady(true);
      })
      .catch(() => {
        if (!stopped) setLost(true);
      });
    return () => {
      stopped = true;
      dispose?.();
    };
  }, [src, retro, flat, finish, thicknessMm]);
  const rotate = (x: number, y: number) => {
    pose.current.x += x;
    pose.current.y = Math.max(-1.35, Math.min(1.35, pose.current.y + y));
    draw.current();
  };
  const showArt = flat || lost;
  return (
    <div className="turntable">
      {(!ready || showArt) && (
        <Image
          className="flat-art"
          loading="eager"
          width={640}
          height={640}
          unoptimized
          src={src}
          alt={label}
        />
      )}
      {!showArt && (
        <div
          className="turn-surface"
          ref={host}
          tabIndex={0}
          role="img"
          aria-label={label + ". Drag or use arrow keys to rotate."}
          onKeyDown={(e) => {
            if (e.key.startsWith("Arrow")) {
              e.preventDefault();
              e.stopPropagation();
              rotate(
                e.key === "ArrowLeft" ? -0.16 : e.key === "ArrowRight" ? 0.16 : 0,
                e.key === "ArrowUp" ? -0.16 : e.key === "ArrowDown" ? 0.16 : 0,
              );
            }
          }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            pointer.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
          }}
          onLostPointerCapture={() => (pointer.current = undefined)}
          onPointerMove={(e) => {
            const p = pointer.current;
            if (p?.id === e.pointerId) {
              rotate((e.clientX - p.x) * 0.012, (e.clientY - p.y) * 0.012);
              p.x = e.clientX;
              p.y = e.clientY;
            }
          }}
        />
      )}
      {!lost && (
        <div className="turn-controls">
          <div>
            {["Retro", "Smooth", "Flat"].map((name, i) => (
              <button
                key={name}
                aria-pressed={flat ? i === 2 : retro ? i === 0 : i === 1}
                onClick={() => {
                  setFlat(i === 2);
                  setRetro(i === 0);
                }}
              >
                {name}
              </button>
            ))}
          </div>
          {!flat && (
            <button
              aria-label="Reset angle"
              onClick={() => {
                pose.current = { x: 0, y: 0 };
                draw.current();
              }}
            >
              <Icon name="refresh" />
            </button>
          )}
        </div>
      )}
      <span className="turn-tip">{showArt ? "Flat artwork" : "Drag to rotate"}</span>
    </div>
  );
}
