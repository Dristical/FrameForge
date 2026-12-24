import { useCallback, useRef } from 'react';
import styles from './Splitter.module.css';

interface SplitterProps {
  /** 'x' resizes widths (vertical bar), 'y' resizes heights (horizontal bar). */
  axis: 'x' | 'y';
  value: number;
  min: number;
  max: number;
  /** +1 when dragging right/down grows the value, -1 when it shrinks it. */
  direction?: 1 | -1;
  onChange(value: number): void;
  label: string;
}

/** Drag handle between panels. Keyboard accessible: arrow keys resize by 16px. */
export function Splitter({ axis, value, min, max, direction = 1, onChange, label }: SplitterProps) {
  const start = useRef<{ pos: number; value: number } | null>(null);
  const clamp = useCallback((v: number) => Math.min(max, Math.max(min, v)), [min, max]);

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { pos: axis === 'x' ? e.clientX : e.clientY, value };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    const delta = (axis === 'x' ? e.clientX : e.clientY) - start.current.pos;
    onChange(clamp(start.current.value + delta * direction));
  };
  const onPointerUp = () => { start.current = null; };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const grow = axis === 'x' ? ['ArrowRight'] : ['ArrowDown'];
    const shrink = axis === 'x' ? ['ArrowLeft'] : ['ArrowUp'];
    if (grow.includes(e.key)) onChange(clamp(value + 16 * direction));
    else if (shrink.includes(e.key)) onChange(clamp(value - 16 * direction));
  };

  return (
    <div
      role="separator"
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className={axis === 'x' ? styles.x : styles.y}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onKeyDown={onKeyDown}
    />
  );
}
