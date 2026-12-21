"use client";

import * as React from "react";
import { X } from "lucide-react";
import { HiraiyaWordmark } from "@/components/brand/hiraiya-logo";

export interface MobileDrawerProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/**
 * Accessible slide-over mobile/tablet navigation drawer backed by native `<dialog>`.
 * Provides focus trapping, Escape dismissal, backdrop dismissal, body scroll lock,
 * and automatic focus restoration to the invoking menu button.
 */
export function MobileDrawer({ open, onClose, children, footer }: MobileDrawerProps) {
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  const previousFocusRef = React.useRef<HTMLElement | null>(null);

  React.useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      if (!dialog.open) {
        dialog.showModal();
      }
      document.body.style.overflow = "hidden";
    } else if (dialog.open) {
      dialog.close();
      document.body.style.overflow = "";
      previousFocusRef.current?.focus();
    }

    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  const handleCancel = (event: React.SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault();
    onClose();
  };

  const handleBackdropClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (event.target === dialogRef.current) {
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-label="Navigation menu"
      onCancel={handleCancel}
      onClick={handleBackdropClick}
      className="hiraiya-dialog on-dark m-0 h-dvh max-h-dvh w-[min(280px,85vw)] max-w-[280px] border-r border-white/15 bg-surface-sidebar p-0 text-ink-on-dark shadow-xl"
    >
      <div className="flex h-full flex-col">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/10 px-4">
          <HiraiyaWordmark variant="reverse" className="w-28" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation menu"
            className="flex h-10 w-10 items-center justify-center rounded-md text-ink-on-dark transition-colors hover:bg-white/10"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-4">{children}</div>

        {footer && <div className="shrink-0 border-t border-white/10 px-4 py-3">{footer}</div>}
      </div>
    </dialog>
  );
}
