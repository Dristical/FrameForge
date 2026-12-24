/** Small form controls shared by the inspector panels. */
import styles from '../Inspector.module.css';

export function Section({ title, actions, children }: { title?: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={styles.section}>
      {title && <div className={styles.sectionHead}><h3 className={styles.sectionTitle}>{title}</h3>{actions}</div>}
      {children}
    </section>
  );
}

export function Slider({ label, ariaLabel, min, max, step, value, format, onChange, disabled }: {
  label: string; ariaLabel?: string; min: number; max: number; step: number; value: number; format: (v: number) => string; onChange: (v: number) => void; disabled?: boolean;
}) {
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <label className={styles.field}>
      <span className={styles.label}>{label}</span>
      <span className={styles.sliderRow}>
        <input type="range" className={styles.range} min={min} max={max} step={step} value={value} aria-label={ariaLabel ?? label} disabled={disabled}
          style={{ '--fill': `${fill}%` } as React.CSSProperties} onChange={(e) => onChange(Number(e.target.value))} />
        <span className={styles.value}>{format(value)}</span>
      </span>
    </label>
  );
}

export function Row({ label, value }: { label: string; value: string }) {
  return <div className={styles.field}><span className={styles.label}>{label}</span><span className={styles.value}>{value}</span></div>;
}

/** -1..1 shown as a signed percentage. */
export const signed = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;
