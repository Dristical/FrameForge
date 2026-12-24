import { useState, type ReactNode } from 'react';
import styles from './NameForm.module.css';

/**
 * A button that opens a one-line name field in place, for "Save as…" actions (Electron has no
 * prompt()). Enter saves, Escape cancels.
 */
export function NameForm({ label, field, initial = '', icon, disabled, title, onSave }: {
  label: string; field: string; initial?: string; icon?: ReactNode; disabled?: boolean; title?: string; onSave: (name: string) => void | Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(initial);
  if (!open) {
    return (
      <button type="button" className={styles.open} disabled={disabled} title={title} onClick={() => { setName(initial); setOpen(true); }}>
        {icon}{label}
      </button>
    );
  }
  const save = () => { const n = name.trim(); if (!n) return; setOpen(false); void onSave(n); };
  return (
    <form className={styles.form} onSubmit={(e) => { e.preventDefault(); save(); }}>
      <input className={styles.input} aria-label={field} value={name} maxLength={80} autoFocus placeholder={field}
        onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }} />
      <button type="submit" className={styles.save} disabled={!name.trim()}>Save</button>
      <button type="button" className={styles.cancel} onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}
