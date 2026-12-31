'use client';

/** A shared Dialog that is open for as long as it's rendered. The browser puts focus back on whatever opened it. */
import { useEffect, useRef, type ReactNode } from 'react';
import { Dialog, DialogHeader } from '../../_components/dialog';
import styles from './reconcile.module.css';

export function Modal({ title, sub, danger, wide, busy = false, onClose, children }: {
  title: string;
  sub?: ReactNode;
  danger?: boolean;
  wide?: boolean;
  /** While saving, Esc and a click outside do nothing. */
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
  }, []);
  return (
    <Dialog
      ref={ref}
      danger={danger}
      className={wide ? `${styles.modal} ${styles.wide}` : styles.modal}
      aria-label={title}
      closeOnBackdrop={!busy}
      onCancel={(e) => { if (busy) e.preventDefault(); }}
      onClose={onClose}
    >
      <DialogHeader title={title} sub={sub} />
      {children}
    </Dialog>
  );
}
