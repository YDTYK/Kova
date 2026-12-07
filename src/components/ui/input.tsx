import * as React from 'react';
import { cn } from '../../lib/utils';

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, type = 'text', ...props }, ref) => (
  <input
    ref={ref}
    type={type}
    className={cn(
      'flex h-10 w-full rounded-md border border-[#D7D4CC] bg-white px-3 py-2 text-sm text-[#14161A] placeholder:text-[#8A8D95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3D5BFF] focus-visible:border-[#3D5BFF] disabled:cursor-not-allowed disabled:opacity-50',
      className
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      'flex min-h-[88px] w-full rounded-md border border-[#D7D4CC] bg-white px-3 py-2 text-sm text-[#14161A] placeholder:text-[#8A8D95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3D5BFF] focus-visible:border-[#3D5BFF] disabled:cursor-not-allowed disabled:opacity-50',
      className
    )}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

export const Label = React.forwardRef<
  HTMLLabelElement,
  React.LabelHTMLAttributes<HTMLLabelElement>
>(({ className, ...props }, ref) => (
  <label
    ref={ref}
    className={cn('block text-xs font-medium text-[#3A3D44] mb-1.5', className)}
    {...props}
  />
));
Label.displayName = 'Label';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      'flex h-10 w-full rounded-md border border-[#D7D4CC] bg-white px-3 py-2 text-sm text-[#14161A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3D5BFF] focus-visible:border-[#3D5BFF] disabled:cursor-not-allowed disabled:opacity-50',
      className
    )}
    {...props}
  />
));
Select.displayName = 'Select';
