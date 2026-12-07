import * as React from 'react';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}

export function ModalDialog({
  open,
  onClose,
  title,
  description,
  children,
  className,
}: DialogProps) {
  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#14161A]/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kova-modal-title"
    >
      <div
        className={cn(
          'w-full max-w-lg rounded-md border border-[#E2E0DA] bg-[#FBFAF7] p-6 text-[#14161A] shadow-lg',
          className
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#E2E0DA] pb-4">
          <div>
            <h2 id="kova-modal-title" className="text-lg font-semibold text-[#14161A]">
              {title}
            </h2>
            {description && <p className="mt-1 text-sm text-[#6B6E76]">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#6B6E76] hover:bg-[#EAE8E2] hover:text-[#14161A] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}
