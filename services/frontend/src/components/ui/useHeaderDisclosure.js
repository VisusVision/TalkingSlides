import { useEffect, useRef, useState } from 'react';

export default function useHeaderDisclosure() {
  const [open, setOpen] = useState(false);
  const scopeRef = useRef(null);
  const triggerRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const dismissOnOutsideClick = (event) => {
      if (!scopeRef.current?.contains(event.target)) setOpen(false);
    };

    document.addEventListener('pointerdown', dismissOnOutsideClick);
    return () => document.removeEventListener('pointerdown', dismissOnOutsideClick);
  }, [open]);

  const dismiss = (returnFocus = false) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };
  const onKeyDown = (event) => {
    if (!open || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    dismiss(true);
  };
  const onBlur = (event) => {
    if (event.relatedTarget && !scopeRef.current?.contains(event.relatedTarget)) dismiss();
  };

  return { open, setOpen, scopeRef, triggerRef, dismiss, onKeyDown, onBlur };
}
