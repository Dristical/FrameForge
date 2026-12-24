import type { CSSProperties, ReactNode } from 'react';
import styles from './Panel.module.css';

interface PanelProps {
  title?: ReactNode;
  actions?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
  style?: CSSProperties;
  'aria-label'?: string;
}

export function Panel({ title, actions, className, bodyClassName, children, style, ...rest }: PanelProps) {
  return (
    <section className={[styles.panel, className].filter(Boolean).join(' ')} style={style} aria-label={rest['aria-label']}>
      {(title || actions) && (
        <header className={styles.header}>
          {title && <h2 className={styles.title}>{title}</h2>}
          {actions && <div className={styles.actions}>{actions}</div>}
        </header>
      )}
      <div className={[styles.body, bodyClassName].filter(Boolean).join(' ')}>{children}</div>
    </section>
  );
}
