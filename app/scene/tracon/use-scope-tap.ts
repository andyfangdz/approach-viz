import { useEffect, useEffectEvent } from 'react';
import { useThree } from '@react-three/fiber';

/** Match a primary tap on the scope, ignoring pans, pinches and canceled touches. */
export function useScopeTap(
  enabled: boolean,
  onTap: (x: number, y: number, width: number, height: number) => void
) {
  const tap = useEffectEvent(onTap);
  const canvas = useThree((state) => state.gl.domElement);
  useEffect(() => {
    if (!enabled) return;
    let down: { x: number; y: number; id: number } | null = null;
    const start = (event: PointerEvent) => {
      down =
        event.isPrimary && event.button === 0
          ? { x: event.clientX, y: event.clientY, id: event.pointerId }
          : null;
    };
    const cancel = () => {
      down = null;
    };
    const move = (event: PointerEvent) => {
      if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) cancel();
    };
    const finish = (event: PointerEvent) => {
      move(event);
      if (down?.id !== event.pointerId) return;
      cancel();
      const rect = canvas.getBoundingClientRect();
      tap(event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height);
    };
    canvas.addEventListener('pointerdown', start);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointercancel', cancel);
    canvas.addEventListener('pointerup', finish);
    return () => {
      canvas.removeEventListener('pointerdown', start);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointercancel', cancel);
      canvas.removeEventListener('pointerup', finish);
    };
  }, [enabled, canvas]);
}
