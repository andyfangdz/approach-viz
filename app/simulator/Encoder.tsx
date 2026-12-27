import { useEffect, useRef, type ReactNode } from 'react';

// The inner and outer caps are siblings, so a detent can only reach one ring.
export function Encoder({
  label,
  turn,
  children,
  disabled = false,
  className = ''
}: {
  label: string;
  turn: (steps: number) => void;
  children?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ y: number; moved: boolean } | null>(null);
  useEffect(() => {
    const button = ref.current;
    function scroll(e: WheelEvent) {
      if (!disabled && e.deltaY) {
        e.preventDefault();
        turn(-Math.sign(e.deltaY) * (e.shiftKey ? 10 : 1));
      }
    }
    button?.addEventListener('wheel', scroll, { passive: false });
    return () => button?.removeEventListener('wheel', scroll);
  });
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      className={'encoder ' + className}
      aria-label={label}
      title={label + ' · Click sides, drag up/down, scroll or use arrow keys. Shift ×10.'}
      onKeyDown={(e) => {
        if (['ArrowRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft'].includes(e.key)) {
          e.preventDefault();
          turn((e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 1));
        }
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { y: e.clientY, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const ticks = Math.trunc((d.y - e.clientY) / 5);
        if (ticks) {
          d.y -= ticks * 5;
          d.moved = true;
          turn(ticks * (e.shiftKey ? 10 : 1));
        }
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (d && !d.moved) {
          const box = e.currentTarget.getBoundingClientRect();
          turn((e.clientX < box.left + box.width / 2 ? -1 : 1) * (e.shiftKey ? 10 : 1));
        }
      }}
      onClick={(e) => {
        if (e.detail === 0) turn(e.shiftKey ? -1 : 1);
      }}
    >
      {children}
    </button>
  );
}
