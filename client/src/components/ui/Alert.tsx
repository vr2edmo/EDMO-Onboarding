import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { cn } from '../../lib/cn.ts';

export type AlertTone = 'info' | 'success' | 'warning' | 'error';

const styles: Record<AlertTone, { box: string; Icon: typeof Info }> = {
  info: { box: 'bg-info-soft border-info-line text-info', Icon: Info },
  success: { box: 'bg-success-soft border-success-line text-success', Icon: CircleCheck },
  warning: { box: 'bg-warning-soft border-warning-line text-warning', Icon: TriangleAlert },
  error: { box: 'bg-error-soft border-error-line text-error', Icon: CircleAlert },
};

export interface AlertProps {
  tone?: AlertTone;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function Alert({ tone = 'info', title, children, className }: AlertProps) {
  const { box, Icon } = styles[tone];
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('flex gap-3 rounded-md border px-3 py-2.5 type-body-md', box, className)}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={cn(title && 'mt-0.5')}>{children}</div> : null}
      </div>
    </div>
  );
}
