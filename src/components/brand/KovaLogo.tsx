import React from 'react';
import { cn } from '../../lib/utils';

export type KovaBrandVariant = 'primary' | 'reversed' | 'mono-dark' | 'mono-light';

interface KovaLogoProps {
  variant?: KovaBrandVariant;
  className?: string;
  height?: number;
}

export function KovaSymbol({ variant = 'primary', className, height = 32 }: KovaLogoProps) {
  const isMono = variant === 'mono-dark' || variant === 'mono-light';
  const mainFill =
    variant === 'primary' || variant === 'mono-dark'
      ? variant === 'mono-dark'
        ? '#000000'
        : '#14161A'
      : variant === 'mono-light'
      ? '#FFFFFF'
      : '#F3F2EE';

  const accentFill =
    variant === 'primary' ? '#3D5BFF' : variant === 'reversed' ? '#5C7BFF' : 'transparent';

  return (
    <svg
      width={height}
      height={height}
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn('shrink-0', className)}
      aria-label="KOVA symbol"
      role="img"
    >
      {isMono ? (
        <>
          <rect x="0" y="0" width="22" height="40" fill={mainFill} />
          <rect x="0" y="80" width="22" height="40" fill={mainFill} />
        </>
      ) : (
        <>
          <rect x="0" y="0" width="22" height="120" fill={mainFill} />
          <rect x="0" y="40" width="22" height="40" fill={accentFill} />
        </>
      )}
      <polygon points="22,40 120,0 120,22 22,62" fill={mainFill} />
      <polygon points="22,58 120,98 120,120 22,80" fill={mainFill} />
    </svg>
  );
}

export function KovaLockup({ variant = 'primary', className, height = 28 }: KovaLogoProps) {
  const isMono = variant === 'mono-dark' || variant === 'mono-light';
  const mainColor =
    variant === 'primary'
      ? '#14161A'
      : variant === 'reversed'
      ? '#F3F2EE'
      : variant === 'mono-dark'
      ? '#000000'
      : '#FFFFFF';

  const accentColor =
    variant === 'primary' ? '#3D5BFF' : variant === 'reversed' ? '#5C7BFF' : 'transparent';

  const aspectRatio = 412 / 150;
  const width = Math.round(height * aspectRatio);

  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 412 150"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn('shrink-0', className)}
      aria-label="KOVA"
      role="img"
    >
      {/* Symbol */}
      <g transform="translate(0,15) scale(1.0)">
        {isMono ? (
          <>
            <rect x="0" y="0" width="22" height="40" fill={mainColor} />
            <rect x="0" y="80" width="22" height="40" fill={mainColor} />
          </>
        ) : (
          <>
            <rect x="0" y="0" width="22" height="120" fill={mainColor} />
            <rect x="0" y="40" width="22" height="40" fill={accentColor} />
          </>
        )}
        <polygon points="22,40 120,0 120,22 22,62" fill={mainColor} />
        <polygon points="22,58 120,98 120,120 22,80" fill={mainColor} />
      </g>
      {/* Wordmark */}
      <g transform="translate(160,15)" fill="none" stroke={mainColor} strokeWidth="16">
        <path d="M8 0 V100 M8 60 L48 36 M8 60 L52 100" />
        <circle cx="84" cy="68" r="24" />
        <path d="M122 36 L140 100 L158 36" />
        <circle cx="210" cy="68" r="24" />
        <path d="M234 36 V100" />
      </g>
    </svg>
  );
}

export function KovaAppIcon({ className, height = 40 }: Omit<KovaLogoProps, 'variant'>) {
  return (
    <svg
      width={height}
      height={height}
      viewBox="0 0 180 180"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn('shrink-0', className)}
      aria-label="KOVA app icon"
      role="img"
    >
      <rect width="180" height="180" rx="40" fill="#14161A" />
      <g transform="translate(36,36) scale(0.6)">
        <rect x="0" y="0" width="22" height="120" fill="#F3F2EE" />
        <rect x="0" y="40" width="22" height="40" fill="#5C7BFF" />
        <polygon points="22,40 120,0 120,22 22,62" fill="#F3F2EE" />
        <polygon points="22,58 120,98 120,120 22,80" fill="#F3F2EE" />
      </g>
    </svg>
  );
}
