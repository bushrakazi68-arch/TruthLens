import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Mic } from 'lucide-react';
import {
  DRAG_THRESHOLD_PX,
  FAB_SIZE,
  type FloatingPosition,
  clampFloatingPosition,
  loadFloatingPosition,
  saveFloatingPosition,
} from './FloatingPositionManager';

const VoiceAssistantPage = lazy(() =>
  import('./VoiceAssistantPage').then((m) => ({ default: m.VoiceAssistantPage })),
);

export const GlobalVoiceAssistant: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [pos, setPos] = useState<FloatingPosition>(() => {
    if (typeof window === 'undefined') return { x: 24, y: 24 };
    return loadFloatingPosition(window.innerWidth, window.innerHeight);
  });
  const [isDragging, setIsDragging] = useState(false);

  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const onResize = () => {
      setPos((prev) => clampFloatingPosition(prev, window.innerWidth, window.innerHeight));
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: pos.x,
      originY: pos.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || !d.active || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      d.moved = true;
      setIsDragging(true);
    }
    if (d.moved) {
      const next = clampFloatingPosition(
        { x: d.originX + dx, y: d.originY + dy },
        window.innerWidth,
        window.innerHeight,
      );
      setPos(next);
    }
  };

  const finishPointer = (e: React.PointerEvent<HTMLButtonElement>, cancelled = false) => {
    const d = dragRef.current;
    if (!d || !d.active || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}

    if (d.moved) {
      const clamped = clampFloatingPosition(pos, window.innerWidth, window.innerHeight);
      setPos(clamped);
      saveFloatingPosition(clamped);
    } else if (!cancelled) {
      setIsOpen(true);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setIsOpen(true);
    }
  };

  return (
    <>
      {!isOpen && (
        <button
          type="button"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => finishPointer(e, false)}
          onPointerCancel={(e) => finishPointer(e, true)}
          onKeyDown={handleKeyDown}
          aria-label="Open TruthLens Multilingual Voice Assistant"
          title="TruthLens Voice Assistant (drag to move, tap to open)"
          style={{
            left: `${pos.x}px`,
            top: `${pos.y}px`,
            width: `${FAB_SIZE}px`,
            height: `${FAB_SIZE}px`,
            touchAction: 'none',
          }}
          className={`fixed z-40 rounded-full flex items-center justify-center border border-[var(--accent-border)] bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-[0_12px_30px_-6px_rgba(0,0,0,0.45)] transition-transform ${
            isDragging ? 'scale-105 cursor-grabbing' : 'hover:scale-105 active:scale-95 cursor-grab'
          }`}
        >
          {/* Subtle TruthLens pulse ring */}
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-full border border-[var(--accent-primary)] opacity-35 animate-ping pointer-events-none"
            style={{ animationDuration: '2.8s' }}
          />
          <Mic className="w-6 h-6 relative z-10" />
        </button>
      )}

      {isOpen && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--page-bg)] text-xs text-[var(--text-muted)]">
              Loading Voice Intelligence…
            </div>
          }
        >
          <VoiceAssistantPage onExit={() => setIsOpen(false)} />
        </Suspense>
      )}
    </>
  );
};
