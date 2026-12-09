import React, { useEffect, useRef } from 'react';

// Continent polygons (lat, lon) giving recognizable world landmasses inside the 3D crystal globe.
const CONTINENT_POLYGONS: Array<Array<[number, number]>> = [
  // North America
  [[70, -165], [70, -80], [50, -55], [30, -80], [18, -88], [14, -95], [32, -118], [56, -135]],
  // Greenland
  [[78, -68], [80, -22], [68, -28], [60, -45]],
  // South America
  [[11, -74], [6, -50], [-8, -35], [-24, -44], [-52, -68], [-44, -74], [-14, -76], [2, -80]],
  // Europe
  [[70, -10], [70, 42], [54, 48], [44, 34], [38, 22], [37, -9], [52, -6]],
  // Africa
  [[35, -12], [32, 32], [12, 50], [-10, 40], [-34, 24], [-34, 17], [-6, 10], [5, -12]],
  // Asia
  [[74, 45], [72, 145], [60, 165], [40, 142], [22, 122], [8, 104], [12, 76], [26, 62], [38, 36]],
  // Australia
  [[-12, 128], [-16, 148], [-37, 149], [-36, 115], [-21, 114]],
];

function pointInPoly(lat: number, lon: number, poly: Array<[number, number]>) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i];
    const [yj, xj] = poly[j];
    const intersect = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isLand(lat: number, lon: number) {
  return CONTINENT_POLYGONS.some((poly) => pointInPoly(lat, lon, poly));
}

function toCartesian(latDeg: number, lonDeg: number, radius: number) {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  return {
    x: radius * Math.cos(lat) * Math.cos(lon),
    y: radius * Math.sin(lat),
    z: radius * Math.cos(lat) * Math.sin(lon),
  };
}

function rotatePoint(p: { x: number; y: number; z: number }, yaw: number, pitch: number) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const x1 = p.x * cy - p.z * sy;
  const z1 = p.x * sy + p.z * cy;

  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const y2 = p.y * cp - z1 * sp;
  const z2 = p.y * sp + z1 * cp;
  return { x: x1, y: y2, z: z2 };
}

const HUBS = [
  { lat: 40, lon: -74 },
  { lat: -14, lon: -52 },
  { lat: 51, lon: 0 },
  { lat: 24, lon: 46 },
  { lat: 19, lon: 73 },
  { lat: 35, lon: 138 },
];

const ARCS: Array<[number, number]> = [
  [0, 1],
  [0, 2],
  [2, 3],
  [3, 4],
  [4, 5],
  [1, 3],
];

export const Globe3D: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rotRef = useRef({ yaw: 1.85, pitch: 0.22, dragging: false, lastX: 0, lastY: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = 500;
    const H = 430;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.scale(dpr, dpr);

    const landDots: Array<{ x: number; y: number; z: number }> = [];
    for (let lat = -78; lat <= 78; lat += 3.6) {
      const step = Math.max(3.8, 3.8 / Math.max(0.28, Math.cos((lat * Math.PI) / 180)));
      for (let lon = -180; lon < 180; lon += step) {
        if (isLand(lat, lon)) {
          landDots.push(toCartesian(lat, lon, 1));
        }
      }
    }

    const cx = W / 2;
    const cy = 194;
    const R = 152;
    let tick = 0;
    let frameId = 0;

    const project = (pt: { x: number; y: number; z: number }) => {
      const perspective = 620 / (620 - pt.z * R);
      return {
        sx: cx + pt.x * R * perspective,
        sy: cy - pt.y * R * perspective,
        z: pt.z,
        scale: perspective,
      };
    };

    const drawOrbitalRing = (tiltX: number, tiltZ: number, frontHalf: boolean) => {
      const rx = 216;
      const ry = 44;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i <= 140; i++) {
        const a = (i / 140) * Math.PI * 2;
        const x0 = Math.cos(a) * rx;
        const z0 = Math.sin(a) * rx;
        const y1 = Math.sin(tiltX) * z0 * 0.32 + Math.sin(a) * ry * 0.36;
        const x1 = x0 * Math.cos(tiltZ) - y1 * Math.sin(tiltZ);
        const y2 = x0 * Math.sin(tiltZ) + y1 * Math.cos(tiltZ);
        const isFront = z0 >= 0;
        if (isFront !== frontHalf) {
          started = false;
          continue;
        }
        if (!started) {
          ctx.moveTo(cx + x1, cy + y2);
          started = true;
        } else {
          ctx.lineTo(cx + x1, cy + y2);
        }
      }
      ctx.strokeStyle = frontHalf ? 'rgba(165, 243, 252, 0.52)' : 'rgba(56, 189, 248, 0.14)';
      ctx.lineWidth = frontHalf ? 2.0 : 1.0;
      ctx.stroke();
    };

    const draw = () => {
      tick += 0.014;
      const rot = rotRef.current;
      if (!rot.dragging) rot.yaw += 0.0034;

      ctx.clearRect(0, 0, W, H);

      // Ambient sapphire/teal atmospheric halo behind sphere
      const halo = ctx.createRadialGradient(cx, cy, R * 0.45, cx, cy, R * 1.55);
      halo.addColorStop(0, 'rgba(20, 230, 184, 0.22)');
      halo.addColorStop(0.55, 'rgba(14, 116, 144, 0.12)');
      halo.addColorStop(1, 'transparent');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, W, H);

      // Heavy obsidian pedestal cradle sitting flush beneath the crystal sphere
      const pedY = cy + R - 2;
      const pedGlow = ctx.createRadialGradient(cx, pedY + 8, 25, cx, pedY + 8, 175);
      pedGlow.addColorStop(0, 'rgba(20, 230, 184, 0.35)');
      pedGlow.addColorStop(1, 'transparent');
      ctx.fillStyle = pedGlow;
      ctx.beginPath();
      ctx.ellipse(cx, pedY + 12, 172, 28, 0, 0, Math.PI * 2);
      ctx.fill();

      // Pedestal lower beveled chassis
      ctx.beginPath();
      ctx.ellipse(cx, pedY + 15, 148, 21, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#03090E';
      ctx.fill();
      ctx.strokeStyle = 'rgba(20, 230, 184, 0.78)';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Pedestal metallic upper plateau
      const topDisc = ctx.createLinearGradient(cx - 130, pedY, cx + 130, pedY);
      topDisc.addColorStop(0, '#071620');
      topDisc.addColorStop(0.5, '#123344');
      topDisc.addColorStop(1, '#06131C');
      ctx.beginPath();
      ctx.ellipse(cx, pedY + 5, 134, 17, 0, 0, Math.PI * 2);
      ctx.fillStyle = topDisc;
      ctx.fill();
      ctx.strokeStyle = 'rgba(165, 243, 252, 0.65)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Back half of dual tilted crystal orbital rings
      drawOrbitalRing(0.52, -0.32, false);
      drawOrbitalRing(-0.42, 0.26, false);

      // Translucent deep sapphire crystal glass sphere body
      const glassGrad = ctx.createRadialGradient(cx - 52, cy - 58, 10, cx, cy, R);
      glassGrad.addColorStop(0, 'rgba(125, 211, 252, 0.34)');
      glassGrad.addColorStop(0.38, 'rgba(13, 56, 76, 0.56)');
      glassGrad.addColorStop(0.82, 'rgba(5, 20, 30, 0.90)');
      glassGrad.addColorStop(1, 'rgba(56, 189, 248, 0.45)');
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fillStyle = glassGrad;
      ctx.fill();

      // Crisp inner Fresnel ring
      ctx.beginPath();
      ctx.arc(cx, cy, R - 2, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Subtle wireframe parallels
      for (const lat of [-45, -15, 15, 45]) {
        ctx.beginPath();
        let started = false;
        for (let lon = 0; lon <= 360; lon += 10) {
          const r = rotatePoint(toCartesian(lat, lon, 1), rot.yaw, rot.pitch);
          if (r.z < -0.05) {
            started = false;
            continue;
          }
          const p = project(r);
          if (!started) {
            ctx.moveTo(p.sx, p.sy);
            started = true;
          } else ctx.lineTo(p.sx, p.sy);
        }
        ctx.strokeStyle = 'rgba(103, 232, 249, 0.10)';
        ctx.lineWidth = 0.65;
        ctx.stroke();
      }

      // Luminous dotted continent landmasses
      for (const dot of landDots) {
        const r = rotatePoint(dot, rot.yaw, rot.pitch);
        const p = project(r);
        const isFront = r.z >= 0;
        const alpha = isFront ? 0.38 + r.z * 0.58 : 0.07;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, (isFront ? 1.35 : 0.95) * p.scale, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(186, 230, 253, ${alpha})`;
        ctx.fill();
      }

      // Great-circle transmission arcs & animated signal pulses
      ARCS.forEach(([ai, bi], idx) => {
        const A = toCartesian(HUBS[ai].lat, HUBS[ai].lon, 1);
        const B = toCartesian(HUBS[bi].lat, HUBS[bi].lon, 1);
        const steps = 26;
        let pulsePt: { sx: number; sy: number; z: number } | null = null;
        const pulseStep = Math.floor(((tick * 0.65 + idx * 0.19) % 1) * steps);

        ctx.beginPath();
        let started = false;
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const x = A.x * (1 - t) + B.x * t;
          const y = A.y * (1 - t) + B.y * t;
          const z = A.z * (1 - t) + B.z * t;
          const len = Math.hypot(x, y, z) || 1;
          const elev = 1 + Math.sin(t * Math.PI) * 0.14;
          const r = rotatePoint(
            { x: (x / len) * elev, y: (y / len) * elev, z: (z / len) * elev },
            rot.yaw,
            rot.pitch,
          );
          const p = project(r);
          if (s === pulseStep) pulsePt = p;
          if (r.z < -0.1) {
            started = false;
            continue;
          }
          if (!started) {
            ctx.moveTo(p.sx, p.sy);
            started = true;
          } else ctx.lineTo(p.sx, p.sy);
        }
        ctx.strokeStyle = 'rgba(20, 230, 184, 0.72)';
        ctx.lineWidth = 1.3;
        ctx.stroke();

        if (pulsePt && pulsePt.z >= 0) {
          ctx.beginPath();
          ctx.arc(pulsePt.sx, pulsePt.sy, 2.5, 0, Math.PI * 2);
          ctx.fillStyle = '#A5F3FC';
          ctx.fill();
        }
      });

      // Glowing signal hubs
      for (const hub of HUBS) {
        const r = rotatePoint(toCartesian(hub.lat, hub.lon, 1.01), rot.yaw, rot.pitch);
        if (r.z < 0.05) continue;
        const p = project(r);
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, 7.5 * p.scale, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(20, 230, 184, 0.28)';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(p.sx, p.sy, 3.2 * p.scale, 0, Math.PI * 2);
        ctx.fillStyle = '#14E6B8';
        ctx.fill();
      }

      // Outer crystal glass rim & top-left crescent reflection
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.55)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, R - 8, -Math.PI * 0.86, -Math.PI * 0.38);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
      ctx.lineWidth = 2.8;
      ctx.lineCap = 'round';
      ctx.stroke();

      // Front half of dual tilted crystal orbital rings
      drawOrbitalRing(0.52, -0.32, true);
      drawOrbitalRing(-0.42, 0.26, true);

      frameId = requestAnimationFrame(draw);
    };

    frameId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frameId);
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    rotRef.current.dragging = true;
    rotRef.current.lastX = e.clientX;
    rotRef.current.lastY = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rot = rotRef.current;
    if (!rot.dragging) return;
    const dx = e.clientX - rot.lastX;
    const dy = e.clientY - rot.lastY;
    rot.lastX = e.clientX;
    rot.lastY = e.clientY;
    rot.yaw += dx * 0.008;
    rot.pitch = Math.max(-0.85, Math.min(0.85, rot.pitch + dy * 0.008));
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    rotRef.current.dragging = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  return (
    <div className="relative flex items-center justify-center select-none">
      <canvas
        ref={canvasRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="w-[340px] h-[292px] sm:w-[460px] sm:h-[395px] xl:w-[500px] xl:h-[430px] cursor-grab active:cursor-grabbing touch-none"
        aria-label="Interactive 3D TruthLens global propagation sphere — drag to spin"
      />
    </div>
  );
};
