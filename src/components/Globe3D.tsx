import React, { useEffect, useRef } from 'react';

/**
 * Landing-page globe, drawn on a 2D canvas (Stitch design: amber-orange core, silver
 * wire cage with metallic continents, India as a dark plate, twin orbit rings, newsroom
 * hubs and verification arcs, standing on an obsidian pedestal).
 */

type LatLon = [number, number];

interface Continent {
  highlight: boolean;
  pts: LatLon[];
}

const CONTINENTS: Continent[] = [
  // India & South Asia (highlighted)
  { highlight: true, pts: [[8, 77], [10, 76], [15, 74], [20, 73], [23, 69], [25, 67], [28, 70], [32, 74], [35, 77], [31, 79], [28, 84], [27, 89], [22, 89], [19, 85], [15, 80], [10, 79], [8, 77]] },
  // Eurasia / Asia
  { highlight: false, pts: [[35, 77], [42, 75], [50, 70], [58, 68], [66, 75], [70, 90], [68, 115], [62, 135], [52, 140], [42, 132], [35, 128], [30, 121], [22, 114], [18, 108], [10, 104], [14, 100], [20, 96], [24, 90]] },
  // Europe & Middle East
  { highlight: false, pts: [[36, -6], [43, -9], [48, -4], [54, 8], [60, 5], [68, 16], [70, 28], [65, 42], [56, 52], [45, 48], [38, 44], [30, 35], [22, 38], [14, 44], [12, 50], [24, 58], [26, 65], [35, 36], [38, 24], [41, 14], [44, 8]] },
  // Africa
  { highlight: false, pts: [[35, -6], [36, 10], [32, 20], [31, 32], [20, 38], [11, 51], [2, 45], [-10, 40], [-25, 33], [-34, 20], [-26, 15], [-12, 13], [4, 9], [5, -5], [14, -17], [26, -14], [35, -6]] },
  // North America
  { highlight: false, pts: [[70, -160], [70, -130], [62, -95], [52, -56], [42, -70], [30, -81], [25, -81], [20, -90], [15, -88], [18, -104], [28, -112], [36, -122], [48, -125], [60, -145], [70, -160]] },
  // South America
  { highlight: false, pts: [[10, -75], [10, -62], [2, -50], [-6, -35], [-18, -39], [-34, -54], [-52, -68], [-54, -72], [-40, -73], [-20, -70], [-4, -80], [10, -75]] },
  // Australia
  { highlight: false, pts: [[-12, 130], [-14, 142], [-25, 153], [-38, 146], [-35, 136], [-32, 115], [-20, 118], [-12, 130]] },
];

interface Hub {
  name: string;
  lat: number;
  lon: number;
  primary: boolean;
}

const HUBS: Hub[] = [
  { name: 'Delhi', lat: 28.6, lon: 77.2, primary: true },
  { name: 'Mumbai', lat: 19.1, lon: 72.9, primary: true },
  { name: 'Bengaluru', lat: 12.9, lon: 77.6, primary: true },
  { name: 'Kolkata', lat: 22.6, lon: 88.4, primary: true },
  { name: 'London', lat: 51.5, lon: -0.1, primary: false },
  { name: 'Singapore', lat: 1.3, lon: 103.8, primary: false },
  { name: 'Dubai', lat: 25.2, lon: 55.3, primary: false },
];

const ARCS: Array<[Hub, Hub]> = [
  [HUBS[4], HUBS[0]],
  [HUBS[5], HUBS[3]],
  [HUBS[6], HUBS[1]],
  [HUBS[0], HUBS[2]],
];

const DEG = Math.PI / 180;

interface Globe3DProps {
  revolving?: boolean;
}

export const Globe3D: React.FC<Globe3DProps> = ({ revolving = true }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({
    lonOffset: -78 * DEG, // start centred on India (78°E)
    latTilt: 16 * DEG,
    dragging: false,
    lastX: 0,
    lastY: 0,
    pulse: 0,
  });
  const revolvingRef = useRef(revolving);

  useEffect(() => {
    revolvingRef.current = revolving;
  }, [revolving]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const isNarrow = window.innerWidth < 768;
    const dpr = isNarrow ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    const size = 460;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    const cx = size / 2;
    const cy = size / 2 - 14;
    const R = 168;
    const coreR = R * 0.94;
    const pedY = cy + R + 14;
    const st = stateRef.current;

    // Pre-render static shadow, sphere core, specular highlight, and pedestal ring once.
    const staticCanvas = document.createElement('canvas');
    staticCanvas.width = size * dpr;
    staticCanvas.height = size * dpr;
    const sctx = staticCanvas.getContext('2d');
    if (sctx) {
      sctx.scale(dpr, dpr);
      const shadow = sctx.createRadialGradient(cx, pedY, 6, cx, pedY, R * 1.05);
      shadow.addColorStop(0, 'rgba(120, 52, 20, 0.30)');
      shadow.addColorStop(0.55, 'rgba(160, 80, 40, 0.12)');
      shadow.addColorStop(1, 'rgba(160, 80, 40, 0)');
      sctx.save();
      sctx.translate(cx, pedY);
      sctx.scale(1, 0.16);
      sctx.translate(-cx, -pedY);
      sctx.fillStyle = shadow;
      sctx.beginPath();
      sctx.arc(cx, pedY, R * 1.05, 0, Math.PI * 2);
      sctx.fill();
      sctx.restore();

      sctx.beginPath();
      sctx.ellipse(cx, pedY - 2, R * 0.98, 20, 0, 0, Math.PI * 2);
      sctx.strokeStyle = 'rgba(255, 87, 11, 0.38)';
      sctx.lineWidth = 1.2;
      sctx.stroke();

      const sphere = sctx.createRadialGradient(cx - coreR * 0.34, cy - coreR * 0.34, coreR * 0.06, cx, cy, coreR);
      sphere.addColorStop(0, '#FFE4A3');
      sphere.addColorStop(0.32, '#FF9E2C');
      sphere.addColorStop(0.72, '#FF570B');
      sphere.addColorStop(1, '#B83300');
      sctx.beginPath();
      sctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      sctx.fillStyle = sphere;
      sctx.fill();
    }

    const indiaGrad = ctx.createLinearGradient(cx - 40, cy - 40, cx + 50, cy + 50);
    indiaGrad.addColorStop(0, '#1F2937');
    indiaGrad.addColorStop(1, '#0F1720');
    const metalGrad = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
    metalGrad.addColorStop(0, 'rgba(248, 250, 252, 0.92)');
    metalGrad.addColorStop(0.5, 'rgba(203, 213, 225, 0.85)');
    metalGrad.addColorStop(1, 'rgba(148, 163, 184, 0.82)');
    const specGrad = ctx.createRadialGradient(cx - coreR * 0.42, cy - coreR * 0.42, 4, cx - coreR * 0.35, cy - coreR * 0.35, coreR * 0.72);
    specGrad.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
    specGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.12)');
    specGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');

    const project = (latDeg: number, lonDeg: number, radiusScale = 1) => {
      const r = R * radiusScale;
      const lat = latDeg * DEG;
      const lon = lonDeg * DEG + st.lonOffset;
      const x0 = r * Math.cos(lat) * Math.sin(lon);
      const y0 = -r * Math.sin(lat);
      const z0 = r * Math.cos(lat) * Math.cos(lon);
      const y1 = y0 * Math.cos(st.latTilt) - z0 * Math.sin(st.latTilt);
      const z1 = y0 * Math.sin(st.latTilt) + z0 * Math.cos(st.latTilt);
      const persp = 1400 / (1400 - z1);
      return { x: cx + x0 * persp, y: cy + y1 * persp, z: z1 };
    };

    const projectRing = (angleDeg: number, radiusScale: number, pitchDeg: number, rollDeg: number) => {
      const r = R * radiusScale;
      const a = angleDeg * DEG;
      const pitch = pitchDeg * DEG;
      const roll = rollDeg * DEG;
      const x0 = r * Math.cos(a);
      const z0 = r * Math.sin(a);
      const y1 = -z0 * Math.sin(pitch);
      const z1 = z0 * Math.cos(pitch);
      const x2 = x0 * Math.cos(roll) - y1 * Math.sin(roll);
      const y2 = x0 * Math.sin(roll) + y1 * Math.cos(roll);
      const persp = 1400 / (1400 - z1);
      return { x: cx + x2 * persp, y: cy + y2 * persp, z: z1 };
    };

    const drawOrbitalRing = (frontPass: boolean) => {
      const rings = [
        { radius: 1.24, pitch: 22, roll: -18, front: 'rgba(226, 232, 240, 0.92)', back: 'rgba(148, 163, 184, 0.32)' },
        { radius: 1.28, pitch: 20, roll: 20, front: 'rgba(255, 87, 11, 0.65)', back: 'rgba(196, 62, 0, 0.24)' },
      ];
      rings.forEach((ring) => {
        ctx.beginPath();
        let started = false;
        for (let deg = 0; deg <= 360; deg += 4) {
          const p = projectRing(deg, ring.radius, ring.pitch, ring.roll);
          if (p.z > 0 === frontPass) {
            if (!started) {
              ctx.moveTo(p.x, p.y);
              started = true;
            } else ctx.lineTo(p.x, p.y);
          } else started = false;
        }
        ctx.strokeStyle = frontPass ? ring.front : ring.back;
        ctx.lineWidth = frontPass ? 1.8 : 1.2;
        ctx.stroke();
      });
    };

    const strokeGrid = (frontPass: boolean, latStep: number, lonStep: number, latSeg: number, lonSeg: number) => {
      for (let lat = -60; lat <= 60; lat += latStep) {
        ctx.beginPath();
        let started = false;
        for (let lon = -180; lon <= 180; lon += lonSeg) {
          const p = project(lat, lon, 1);
          if (p.z > 0 === frontPass) {
            if (!started) {
              ctx.moveTo(p.x, p.y);
              started = true;
            } else ctx.lineTo(p.x, p.y);
          } else started = false;
        }
        if (frontPass) {
          ctx.strokeStyle = 'rgba(241, 245, 249, 0.78)';
          ctx.lineWidth = 1.5;
        }
        ctx.stroke();
      }
      for (let lon = -180; lon < 180; lon += lonStep) {
        ctx.beginPath();
        let started = false;
        for (let lat = -84; lat <= 84; lat += latSeg) {
          const p = project(lat, lon, 1);
          if (p.z > 0 === frontPass) {
            if (!started) {
              ctx.moveTo(p.x, p.y);
              started = true;
            } else ctx.lineTo(p.x, p.y);
          } else started = false;
        }
        if (frontPass) {
          ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
          ctx.lineWidth = 1.5;
        }
        ctx.stroke();
      }
    };

    const draw = () => {
      ctx.clearRect(0, 0, size, size);

      drawOrbitalRing(false);
      ctx.drawImage(staticCanvas, 0, 0, size, size);

      // Clipped sphere interior (back wireframe + specular crescent)
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.clip();

      ctx.strokeStyle = 'rgba(120, 42, 8, 0.22)';
      ctx.lineWidth = 1.0;
      strokeGrid(false, 30, 30, 12, 12);

      CONTINENTS.forEach((c) => {
        const pts = c.pts.map((pt) => project(pt[0], pt[1], 0.96));
        if (pts.filter((p) => p.z < 0).length < 2) return;
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.fill();
      });

      ctx.fillStyle = specGrad;
      ctx.fillRect(cx - coreR, cy - coreR, coreR * 2, coreR * 2);
      ctx.restore();

      // Single clip pass for all front-hemisphere metallic continents
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();
      CONTINENTS.forEach((c) => {
        const pts = c.pts.map((pt) => project(pt[0], pt[1], 0.985));
        if (pts.filter((p) => p.z > 0).length < 2) return;
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        if (c.highlight) {
          ctx.fillStyle = indiaGrad;
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.8;
        } else {
          ctx.fillStyle = metalGrad;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
          ctx.lineWidth = 1.1;
        }
        ctx.fill();
        ctx.stroke();
      });
      ctx.restore();

      strokeGrid(true, 30, 30, 10, 10);
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.9)';
      ctx.lineWidth = 2;
      ctx.stroke();

      drawOrbitalRing(true);

      // Verification arcs with travelling pulse
      ARCS.forEach(([a, b], idx) => {
        const steps = 28;
        ctx.beginPath();
        let drew = false;
        const pulseIndex = Math.floor(((st.pulse + idx * 0.25) % 1) * steps);
        let pulsePt: { x: number; y: number } | null = null;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const lat = a.lat + (b.lat - a.lat) * t;
          const lon = a.lon + (b.lon - a.lon) * t;
          const elev = 1.01 + Math.sin(t * Math.PI) * 0.14;
          const p = project(lat, lon, elev);
          if (p.z > 0) {
            if (!drew) {
              ctx.moveTo(p.x, p.y);
              drew = true;
            } else ctx.lineTo(p.x, p.y);
            if (i === pulseIndex) pulsePt = p;
          } else drew = false;
        }
        ctx.strokeStyle = 'rgba(15, 23, 32, 0.65)';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        if (pulsePt) {
          ctx.beginPath();
          ctx.arc(pulsePt.x, pulsePt.y, 3.6, 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.strokeStyle = '#FF570B';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      });

      // Newsroom hubs
      HUBS.forEach((h) => {
        const p = project(h.lat, h.lon, 1.01);
        if (p.z <= 0) return;
        if (h.primary) {
          const ringR = 5.5 + Math.sin(st.pulse * Math.PI * 2) * 2.5;
          ctx.beginPath();
          ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, h.primary ? 4 : 2.6, 0, Math.PI * 2);
        ctx.fillStyle = h.primary ? '#FF570B' : '#0F1720';
        ctx.fill();
        if (h.primary) {
          ctx.font = '600 10px "Space Mono", monospace';
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(h.name, p.x + 8, p.y + 3);
        }
      });
    };

    let frameId = 0;
    let lastDraw = 0;
    let inView = true;
    let running = false;
    const minFrameMs = isNarrow ? 80 : 50;

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              inView = entries.some((e) => e.isIntersecting);
            },
            { threshold: 0.05 },
          )
        : null;
    io?.observe(canvas);

    draw();
    let startTimer = 0;
    const tick = (now: number) => {
      if (!inView || document.hidden) {
        if (!prefersReduced && running) frameId = requestAnimationFrame(tick);
        return;
      }
      if (st.dragging || now - lastDraw >= minFrameMs) {
        lastDraw = now;
        if (!st.dragging && revolvingRef.current && !prefersReduced) {
          st.lonOffset -= isNarrow ? 0.012 : 0.008;
          st.pulse = (st.pulse + (isNarrow ? 0.02 : 0.015)) % 1;
        }
        draw();
      }
      if (!prefersReduced && running) frameId = requestAnimationFrame(tick);
    };
    const startLoop = () => {
      if (running || prefersReduced) return;
      running = true;
      frameId = requestAnimationFrame(tick);
    };
    const onFirstInteract = () => startLoop();
    canvas.addEventListener('pointerdown', onFirstInteract, { once: true });
    if (!prefersReduced) {
      startTimer = window.setTimeout(startLoop, isNarrow ? 3000 : 2200);
    }
    return () => {
      running = false;
      window.clearTimeout(startTimer);
      canvas.removeEventListener('pointerdown', onFirstInteract);
      cancelAnimationFrame(frameId);
      io?.disconnect();
    };
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = stateRef.current;
    st.dragging = true;
    st.lastX = e.clientX;
    st.lastY = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = stateRef.current;
    if (!st.dragging) return;
    const dx = e.clientX - st.lastX;
    const dy = e.clientY - st.lastY;
    st.lastX = e.clientX;
    st.lastY = e.clientY;
    st.lonOffset += dx * 0.008;
    st.latTilt = Math.max(-0.9, Math.min(0.9, st.latTilt + dy * 0.006));
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    stateRef.current.dragging = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* pointer already released */
    }
  };

  return (
    <div className="relative flex items-center justify-center select-none">
      <canvas
        ref={canvasRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="w-[320px] h-[320px] sm:w-[400px] sm:h-[400px] xl:w-[460px] xl:h-[460px] cursor-grab active:cursor-grabbing touch-none"
        aria-label="Interactive 3D TruthLens global propagation sphere — drag to spin"
      />
    </div>
  );
};
