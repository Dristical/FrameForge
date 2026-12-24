import type { ButtonHTMLAttributes, ReactNode } from 'react';
import styles from './Button.module.css';

type Variant = 'primary' | 'secondary' | 'ghost';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'default' | 'large';
  icon?: ReactNode;
}

export function Button({ variant = 'secondary', size = 'default', icon, className, children, ...rest }: ButtonProps) {
  const cls = [styles.button, styles[variant], size === 'large' && styles.large, className].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} {...rest}>
      {icon}
      {children}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name; also shown as tooltip. Include the shortcut, e.g. "Split (S)". */
  label: string;
  active?: boolean;
  size?: 'default' | 'large';
  children: ReactNode;
}

export function IconButton({ label, active, size = 'default', className, children, ...rest }: IconButtonProps) {
  const cls = [styles.button, styles.ghost, styles.icon, size === 'large' && styles.large, active && styles.active, className]
    .filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} aria-label={label} title={label} aria-pressed={active} {...rest}>
      {children}
    </button>
  );
}
