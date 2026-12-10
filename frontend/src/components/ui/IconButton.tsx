import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../../utils/cn';

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  /** Accessible name — required because the button only shows an icon. */
  label: string;
  icon: ReactNode;
  size?: 'sm' | 'md';
  tone?: 'default' | 'accent';
};

/** Round icon-only button (the ↗ buttons in the inspo card corners). */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, size = 'md', tone = 'default', className, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        'grid shrink-0 place-items-center rounded-full border transition-colors disabled:opacity-50',
        size === 'sm' ? 'h-8 w-8 [&_svg]:h-3.5 [&_svg]:w-3.5' : 'h-10 w-10 [&_svg]:h-4 [&_svg]:w-4',
        tone === 'accent'
          ? 'border-transparent bg-accent text-accent-ink hover:bg-accent-hover'
          : 'border-line bg-surface-2 text-ink hover:bg-surface-3',
        className,
      )}
      {...rest}
    >
      {icon}
    </button>
  );
});
