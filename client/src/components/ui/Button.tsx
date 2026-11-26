import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { cn } from '../../lib/cn.ts';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-primary-fg hover:bg-primary-hover active:bg-primary-active disabled:bg-disabled disabled:text-disabled-fg',
  secondary:
    'bg-secondary text-secondary-fg border border-secondary-line hover:bg-secondary-hover active:bg-secondary-active disabled:bg-disabled disabled:text-disabled-fg disabled:border-disabled-line',
  ghost:
    'bg-transparent text-ghost-fg hover:bg-ghost-hover active:bg-ghost-active disabled:text-disabled-fg disabled:hover:bg-transparent',
  destructive:
    'bg-destructive text-destructive-fg hover:bg-destructive-hover active:bg-destructive-active disabled:bg-disabled disabled:text-disabled-fg',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 gap-1.5 type-body-sm',
  md: 'h-9 px-3.5 gap-2 type-body-md',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    icon,
    className,
    children,
    disabled,
    type,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-md font-medium transition-colors disabled:cursor-not-allowed',
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...rest}
    >
      {loading ? (
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
      ) : icon ? (
        <span className="inline-flex [&>svg]:size-4" aria-hidden>
          {icon}
        </span>
      ) : null}
      {children}
    </button>
  );
});
