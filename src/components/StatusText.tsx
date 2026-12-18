import type { ConsistencyStatus } from '../shared/types';

interface StatusTextProps {
  status: ConsistencyStatus;
  className?: string;
}

export function StatusText({ status, className = '' }: StatusTextProps) {
  if (status === 'exceeded') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-mono text-xs font-medium text-rose-700 whitespace-nowrap ${className}`}>
        <span aria-hidden="true">✖</span>
        <span>Exceeded</span>
      </span>
    );
  }
  if (status === 'drift') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-mono text-xs font-medium text-amber-700 whitespace-nowrap ${className}`}>
        <span aria-hidden="true">▲</span>
        <span>Drift</span>
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-xs font-medium text-emerald-700 whitespace-nowrap ${className}`}>
      <span aria-hidden="true">●</span>
      <span>Nominal</span>
    </span>
  );
}
