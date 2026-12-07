import * as React from 'react';
import { cn } from '../../lib/utils';

export function Separator({
  className,
  orientation = 'horizontal',
}: {
  className?: string;
  orientation?: 'horizontal' | 'vertical';
}) {
  return (
    <div
      role="separator"
      aria-orientation={orientation}
      className={cn(
        'shrink-0 bg-[#E2E0DA]',
        orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px',
        className
      )}
    />
  );
}

interface SwitchProps {
  id?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel?: string;
  disabled?: boolean;
}

export function Switch({ id, checked, onCheckedChange, ariaLabel, disabled }: SwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3D5BFF] disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-[#3D5BFF] border-[#3D5BFF]' : 'bg-[#E2E0DA] border-[#D0CDC5]'
      )}
    >
      <span
        className={cn(
          'pointer-events-none block h-4 w-4 rounded-sm bg-white transition-transform duration-150',
          checked ? 'translate-x-6' : 'translate-x-1'
        )}
      />
    </button>
  );
}

/**
 * Geometric, unboxed semantic status indicator.
 * Avoids pill capsules per zero-pill design discipline while pairing color with clear label text.
 */
export function StatusLabel({
  tone,
  label,
  className,
}: {
  tone: 'neutral' | 'cobalt' | 'success' | 'warning' | 'danger';
  label: string;
  className?: string;
}) {
  const toneStyles: Record<typeof tone, { marker: string; text: string }> = {
    neutral: { marker: 'bg-[#6B6E76]', text: 'text-[#3A3D44]' },
    cobalt: { marker: 'bg-[#3D5BFF]', text: 'text-[#253ECC]' },
    success: { marker: 'bg-[#15803D]', text: 'text-[#166534]' },
    warning: { marker: 'bg-[#B45309]', text: 'text-[#92400E]' },
    danger: { marker: 'bg-[#B91C1C]', text: 'text-[#991B1B]' },
  };

  return (
    <span className={cn('inline-flex items-center gap-2 text-xs font-medium whitespace-nowrap', toneStyles[tone].text, className)}>
      <span className={cn('h-2 w-2 shrink-0 rounded-[2px]', toneStyles[tone].marker)} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
