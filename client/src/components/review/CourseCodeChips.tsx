import { Link } from 'react-router';
import { cn } from '../../lib/cn.ts';

/**
 * Course codes as chips. A code that exists in the course inventory links to its record; one
 * that does not is flagged in red, which is how a program's unknown requirement shows up.
 */
export function CourseCodeChips({
  codes,
  courseKeys,
  institutionId,
}: {
  codes: string[];
  courseKeys: Record<string, string> | undefined;
  institutionId: string;
}) {
  if (codes.length === 0) return <span className="text-ink-tertiary">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {codes.map((code, i) => {
        const id = courseKeys?.[code];
        const known = Boolean(id);
        const cls = cn(
          'inline-flex h-6 items-center rounded-xs border px-1.5 font-mono type-mono',
          known
            ? 'border-line bg-subtle text-ink hover:border-line-strong hover:bg-page'
            : 'border-error-line bg-error-soft text-error',
        );
        return known ? (
          <Link
            key={`${code}-${i}`}
            to={`/w/${institutionId}/review?bucket=course&record=${id}`}
            className={cls}
            title="Open the course record"
          >
            {code}
          </Link>
        ) : (
          <span
            key={`${code}-${i}`}
            className={cls}
            title={courseKeys ? 'Not in the course inventory' : 'Checking the course inventory'}
          >
            {code}
          </span>
        );
      })}
    </span>
  );
}
