import { useState, type KeyboardEvent } from 'react';
import { Plus, X } from 'lucide-react';
import {
  ENUM_LABELS,
  REQUIREMENT_GROUP_TYPES,
  REQUIREMENT_GROUP_TYPE_LABELS,
  type FieldKind,
} from '@tce/shared';
import { draftFor, kindOf, parseDraft } from './fieldKinds.ts';
import { Button } from '../ui/Button.tsx';
import { Input, Select, Textarea } from '../ui/Input.tsx';
import { cn } from '../../lib/cn.ts';

const MULTILINE: ReadonlySet<FieldKind> = new Set(['longtext', 'list', 'codes']);

export interface ValueInputProps {
  id: string;
  name: string;
  kind: FieldKind;
  draft: string;
  onChange: (draft: string) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
  autoFocus?: boolean;
  invalid?: boolean;
  compact?: boolean;
}

/** One control for a simple field kind; shared by the detail editor and the add dialog. */
export function ValueInput({
  id,
  name,
  kind,
  draft,
  onChange,
  onKeyDown,
  autoFocus,
  invalid,
  compact,
}: ValueInputProps) {
  const cls = compact ? 'h-8' : undefined;
  if (kind === 'boolean' || kind === 'enum') {
    const options: [string, string][] =
      kind === 'boolean'
        ? [
            ['true', 'Yes'],
            ['false', 'No'],
          ]
        : Object.entries(ENUM_LABELS[name] ?? {});
    return (
      <Select
        id={id}
        value={draft}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        autoFocus={autoFocus}
        invalid={invalid}
        className={cls}
      >
        <option value="">Not stated</option>
        {options.map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </Select>
    );
  }
  if (MULTILINE.has(kind)) {
    return (
      <Textarea
        id={id}
        value={draft}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        autoFocus={autoFocus}
        invalid={invalid}
        rows={kind === 'longtext' ? 4 : 3}
        placeholder={
          kind === 'codes'
            ? 'Course codes, separated by commas'
            : kind === 'list'
              ? 'One per line'
              : ''
        }
      />
    );
  }
  return (
    <Input
      id={id}
      type={kind === 'number' ? 'number' : kind === 'url' ? 'url' : 'text'}
      step={kind === 'number' ? 'any' : undefined}
      inputMode={kind === 'number' ? 'decimal' : undefined}
      value={draft}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      autoFocus={autoFocus}
      invalid={invalid}
      className={cls}
    />
  );
}

export interface FieldEditorProps {
  name: string;
  value: unknown;
  saving: boolean;
  error: string | null;
  onSave: (value: unknown) => void;
  onCancel: () => void;
}

/** Inline editor for one field. Enter saves (Cmd/Ctrl+Enter in multi-line fields), Esc cancels. */
export function FieldEditor({ name, value, saving, error, onSave, onCancel }: FieldEditorProps) {
  const kind = kindOf(name, value);
  if (kind === 'groups') {
    return (
      <RequirementGroupsEditor
        groups={Array.isArray(value) ? (value as RequirementGroupValue[]) : []}
        saving={saving}
        error={error}
        onSave={onSave}
        onCancel={onCancel}
      />
    );
  }
  return (
    <SimpleEditor
      key={name}
      name={name}
      kind={kind}
      value={value}
      saving={saving}
      error={error}
      onSave={onSave}
      onCancel={onCancel}
    />
  );
}

function SimpleEditor({
  name,
  kind,
  value,
  saving,
  error,
  onSave,
  onCancel,
}: FieldEditorProps & { kind: FieldKind }) {
  const [draft, setDraft] = useState(() => draftFor(kind, value));
  const submit = () => onSave(parseDraft(kind, draft));
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    } else if (e.key === 'Enter' && (!MULTILINE.has(kind) || e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      submit();
    }
  };
  return (
    <div className="flex flex-col gap-2" data-editor>
      <ValueInput
        id={`edit-${name}`}
        name={name}
        kind={kind}
        draft={draft}
        onChange={setDraft}
        onKeyDown={onKeyDown}
        autoFocus
        invalid={Boolean(error)}
      />
      <EditorFooter
        error={error}
        saving={saving}
        multiline={MULTILINE.has(kind)}
        onSave={submit}
        onCancel={onCancel}
      />
    </div>
  );
}

function EditorFooter({
  error,
  saving,
  multiline,
  onSave,
  onCancel,
}: {
  error: string | null;
  saving: boolean;
  multiline: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" onClick={onSave} loading={saving}>
        Save
      </Button>
      <Button size="sm" variant="ghost" onClick={onCancel} disabled={saving}>
        Cancel
      </Button>
      <span className="type-caption text-ink-tertiary">
        {multiline ? '⌘↵ to save' : 'Enter to save'} · Esc to cancel
      </span>
      {error ? <span className="basis-full type-body-sm text-error">{error}</span> : null}
    </div>
  );
}

export interface RequirementGroupValue {
  name: string | null;
  type: string;
  n: number | null;
  courses: string[];
  minGrade: string | null;
  notes: string | null;
}

const blankGroup = (): RequirementGroupValue => ({
  name: null,
  type: 'all_of',
  n: null,
  courses: [],
  minGrade: null,
  notes: null,
});

/** Cards for a program's requirement groups: rule, courses as removable chips, grade, notes. */
function RequirementGroupsEditor({
  groups,
  saving,
  error,
  onSave,
  onCancel,
}: {
  groups: RequirementGroupValue[];
  saving: boolean;
  error: string | null;
  onSave: (value: unknown) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<RequirementGroupValue[]>(() =>
    groups.map((g) => ({ ...g, courses: [...g.courses] })),
  );
  const update = (i: number, patch: Partial<RequirementGroupValue>) =>
    setDraft((d) => d.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  };
  return (
    <div className="flex flex-col gap-3" data-editor onKeyDown={onKeyDown}>
      {draft.map((g, i) => (
        <fieldset key={i} className="rounded-md border border-line bg-page p-3">
          <div className="flex items-start gap-2">
            <Input
              aria-label={`Group ${i + 1} name`}
              placeholder="Group name"
              value={g.name ?? ''}
              onChange={(e) => update(i, { name: e.target.value || null })}
              className="h-8 flex-1"
              autoFocus={i === 0}
            />
            <Button
              variant="ghost"
              size="sm"
              icon={<X />}
              aria-label={`Remove group ${i + 1}`}
              onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}
              className="px-2"
            />
          </div>
          <div className="mt-2 grid grid-cols-[1fr_88px_88px] gap-2">
            <Select
              aria-label="Rule"
              value={g.type}
              onChange={(e) => update(i, { type: e.target.value })}
              className="h-8"
            >
              {REQUIREMENT_GROUP_TYPES.map((t) => (
                <option key={t} value={t}>
                  {REQUIREMENT_GROUP_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
            <Input
              aria-label="N"
              type="number"
              step="any"
              placeholder="N"
              value={g.n ?? ''}
              onChange={(e) =>
                update(i, { n: e.target.value === '' ? null : Number(e.target.value) })
              }
              className="h-8"
            />
            <Input
              aria-label="Minimum grade"
              placeholder="Min grade"
              value={g.minGrade ?? ''}
              onChange={(e) => update(i, { minGrade: e.target.value || null })}
              className="h-8"
            />
          </div>
          <CourseChipsInput
            codes={g.courses}
            onChange={(courses) => update(i, { courses })}
            label={`Courses in group ${i + 1}`}
          />
          <Textarea
            aria-label="Notes"
            placeholder="Notes"
            value={g.notes ?? ''}
            onChange={(e) => update(i, { notes: e.target.value || null })}
            rows={2}
            className="mt-2 min-h-0"
          />
        </fieldset>
      ))}
      <Button
        variant="secondary"
        size="sm"
        icon={<Plus />}
        onClick={() => setDraft((d) => [...d, blankGroup()])}
        className="self-start"
      >
        Add group
      </Button>
      <EditorFooter
        error={error}
        saving={saving}
        multiline
        onSave={() => onSave(draft)}
        onCancel={onCancel}
      />
    </div>
  );
}

/** Course codes as chips with a remove button, plus an input that adds on Enter or comma. */
function CourseChipsInput({
  codes,
  onChange,
  label,
}: {
  codes: string[];
  onChange: (codes: string[]) => void;
  label: string;
}) {
  const [text, setText] = useState('');
  const add = () => {
    const next = text
      .split(/[,;\n]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (next.length) onChange([...codes, ...next.filter((c) => !codes.includes(c))]);
    setText('');
  };
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1">
      {codes.map((code, i) => (
        <span
          key={`${code}-${i}`}
          className="inline-flex h-6 items-center gap-1 rounded-xs border border-line bg-subtle px-1.5 font-mono type-mono text-ink"
        >
          {code}
          <button
            type="button"
            aria-label={`Remove ${code}`}
            onClick={() => onChange(codes.filter((_, j) => j !== i))}
            className="text-ink-tertiary hover:text-ink"
          >
            <X className="size-3" aria-hidden />
          </button>
        </span>
      ))}
      <Input
        aria-label={label}
        placeholder="Add course code"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            add();
          }
        }}
        className={cn('h-7 w-40 font-mono type-mono')}
      />
    </div>
  );
}
