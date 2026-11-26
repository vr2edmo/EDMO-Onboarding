import { REVIEW_SHORTCUTS } from '@tce/shared';
import { Dialog } from '../ui/Dialog.tsx';
import { NAV_TOGGLE_KEY } from '../layout/layoutState.ts';

/** The shared Review shortcuts plus the shell's own: the navigation rail toggle. */
const SHORTCUTS = [
  ...REVIEW_SHORTCUTS,
  { keys: NAV_TOGGLE_KEY, action: 'Collapse or expand the navigation' },
];

/** The keyboard shortcuts of the Review screen. Opened with "?" or the keyboard button. */
export function ShortcutsHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Keyboard shortcuts"
      description="Review a bucket without touching the mouse: walk the rows, edit, verify, close."
      width={420}
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        {SHORTCUTS.map((s) => (
          <div key={s.keys} className="contents">
            <dt>
              <kbd className="inline-block rounded-xs border border-line bg-subtle px-1.5 py-0.5 font-mono type-mono text-ink">
                {s.keys}
              </kbd>
            </dt>
            <dd className="type-body-sm text-ink-secondary">{s.action}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
