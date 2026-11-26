import { FIELD_KINDS, type FieldKind } from '@tce/shared';

/** The editor a field gets: from the shared map, else guessed from the value. */
export function kindOf(name: string, value: unknown): FieldKind {
  const known = FIELD_KINDS[name];
  if (known) return known;
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (Array.isArray(value)) return 'list';
  return 'text';
}

/** The text a value shows as in its editor. Lists are one entry per line. */
export function draftFor(kind: FieldKind, value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(String).join(kind === 'codes' ? ', ' : '\n');
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

/** The value a draft stands for. Empty means null; the server validates the rest. */
export function parseDraft(kind: FieldKind, draft: string): unknown {
  const t = draft.trim();
  if (t === '') return null;
  switch (kind) {
    case 'number': {
      const n = Number(t);
      return Number.isFinite(n) ? n : t; // a non-number is sent as is so the server can refuse it
    }
    case 'boolean':
      return t === 'true';
    case 'codes':
      return t
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    case 'list':
      return t
        .split(/\n+/)
        .map((s) => s.trim())
        .filter(Boolean);
    default:
      return t;
  }
}

/**
 * Text fields that hold a code, a term or a word. Two of them fit side by side in the record
 * panel; every other text field (titles, names, free text) takes the full width.
 */
const SHORT_TEXT_FIELDS: ReadonlySet<string> = new Set([
  'courseCode',
  'subjectCode',
  'courseNumber',
  'gradingBasis',
  'stateCommonNumber',
  'degreeType',
  'college',
  'department',
  'unit',
  'gradeValue',
  'genEdSatisfied',
  'expiration',
  'sendingCourseCode',
  'minGrade',
  'effectiveTerm',
  'endTerm',
]);
/** A short text field with a value longer than this still gets the full width. */
const SHORT_VALUE_MAX = 40;

/**
 * True for a field that reads as one figure or word (credits, a level, a grade, a unit), so
 * the panel can lay it beside another; false for anything that needs the whole line.
 */
export function isCompactField(name: string, value: unknown): boolean {
  const kind = kindOf(name, value);
  if (kind === 'number' || kind === 'boolean' || kind === 'enum') return true;
  if (kind !== 'text' || !SHORT_TEXT_FIELDS.has(name)) return false;
  return typeof value !== 'string' || value.length <= SHORT_VALUE_MAX;
}
