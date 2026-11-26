import { useState } from 'react';
import {
  BUCKET_FIELDS,
  BUCKET_LABELS,
  BUCKET_SUMMARY_FIELDS,
  FIELD_LABELS,
  IDENTITY_FIELDS,
  type Bucket,
  type RecordDto,
} from '@tce/shared';
import { useCreateRecord } from '../../api/records.ts';
import { ApiError, errorMessage } from '../../api/client.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { Alert } from '../ui/Alert.tsx';
import { ValueInput } from './FieldEditor.tsx';
import { kindOf, parseDraft } from './fieldKinds.ts';

/** "Add record": the bucket's identity and table fields; everything else is edited after. */
export function AddRecordDialog({
  institutionId,
  bucket,
  open,
  onClose,
  onCreated,
}: {
  institutionId: string;
  bucket: Bucket;
  open: boolean;
  onClose: () => void;
  onCreated: (record: RecordDto) => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Add a ${BUCKET_LABELS[bucket].toLowerCase().replace(/s$/, '')} record`}
      description="For an item the extraction missed. It is marked as added by hand, with no AI value."
    >
      {open ? (
        <AddRecordForm
          institutionId={institutionId}
          bucket={bucket}
          onClose={onClose}
          onCreated={onCreated}
        />
      ) : null}
    </Dialog>
  );
}

function AddRecordForm({
  institutionId,
  bucket,
  onClose,
  onCreated,
}: {
  institutionId: string;
  bucket: Bucket;
  onClose: () => void;
  onCreated: (record: RecordDto) => void;
}) {
  const fields = BUCKET_FIELDS[bucket].filter(
    (f) =>
      (IDENTITY_FIELDS[bucket].includes(f) || BUCKET_SUMMARY_FIELDS[bucket].includes(f)) &&
      kindOf(f, null) !== 'groups',
  );
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const create = useCreateRecord(institutionId);

  const submit = async () => {
    const values: Record<string, unknown> = {};
    for (const f of fields) {
      const v = parseDraft(kindOf(f, null), drafts[f] ?? '');
      if (v !== null) values[f] = v;
    }
    setError(null);
    setIssues({});
    try {
      const record = await create.mutateAsync({ bucket, values });
      onCreated(record);
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) {
        setIssues(Object.fromEntries(err.issues.map((i) => [i.path, i.message])));
      }
      setError(errorMessage(err));
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="flex flex-col gap-4"
    >
      {error ? <Alert tone="error">{error}</Alert> : null}
      {fields.map((f) => (
        <Field
          key={f}
          label={FIELD_LABELS[f] ?? f}
          htmlFor={`add-${f}`}
          required={IDENTITY_FIELDS[bucket][0] === f}
          error={issues[f]}
        >
          <ValueInput
            id={`add-${f}`}
            name={f}
            kind={kindOf(f, null)}
            draft={drafts[f] ?? ''}
            onChange={(d) => setDrafts((prev) => ({ ...prev, [f]: d }))}
            invalid={Boolean(issues[f])}
          />
        </Field>
      ))}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={create.isPending}>
          Add record
        </Button>
      </div>
    </form>
  );
}
