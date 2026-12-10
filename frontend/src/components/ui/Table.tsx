import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export type Column<T> = {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  align?: 'left' | 'right';
  /** Hide this column below the sm breakpoint. */
  hideOnMobile?: boolean;
  className?: string;
};

type TableProps<T> = {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  empty?: ReactNode;
  caption?: string;
  className?: string;
};

/** Minimal data table; scrolls horizontally on small screens instead of overflowing the page. */
export function Table<T>({ columns, rows, rowKey, onRowClick, empty = 'Nothing here yet.', caption, className }: TableProps<T>) {
  return (
    <div className={cn('-mx-1 overflow-x-auto px-1', className)}>
      <table className="w-full border-separate border-spacing-0 text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cn(
                  'border-b border-line px-3 pb-3 text-xs font-medium text-ink-muted',
                  c.align === 'right' ? 'text-right' : 'text-left',
                  c.hideOnMobile && 'hidden sm:table-cell',
                  c.className,
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-3 py-10 text-center text-ink-muted">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={rowKey(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={cn('group', onRowClick && 'cursor-pointer')}
              >
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={cn(
                      'border-b border-line/60 px-3 py-3.5 transition-colors group-last:border-b-0',
                      onRowClick && 'group-hover:bg-surface-2',
                      c.align === 'right' ? 'text-right tabular' : 'text-left',
                      c.hideOnMobile && 'hidden sm:table-cell',
                      c.className,
                    )}
                  >
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
