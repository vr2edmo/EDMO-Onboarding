import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { createInstitutionSchema, TERM_SYSTEMS, TERM_SYSTEM_LABELS, US_STATES } from '@tce/shared';
import { useCreateInstitution } from '../../api/institutions.ts';
import { ApiError, errorMessage } from '../../api/client.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { Input, Select } from '../ui/Input.tsx';
import { Button } from '../ui/Button.tsx';
import { Alert } from '../ui/Alert.tsx';
import { zodFieldErrors } from '../../lib/forms.ts';

const nextYear = new Date().getFullYear();
const defaultCatalogYear = `${nextYear}-${nextYear + 1}`;

export function CreateInstitutionDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useCreateInstitution();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [catalogYear, setCatalogYear] = useState(defaultCatalogYear);
  const [termSystem, setTermSystem] = useState<string>('semester');
  const [state, setState] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  function reset() {
    setName('');
    setCatalogYear(defaultCatalogYear);
    setTermSystem('semester');
    setState('');
    setErrors({});
    setFormError(null);
    create.reset();
  }

  function close() {
    reset();
    onClose();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = createInstitutionSchema.safeParse({
      name,
      catalogYear,
      termSystem,
      state: state || null,
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    try {
      const institution = await create.mutateAsync(parsed.data);
      close();
      navigate(`/w/${institution.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title="New institution"
      description="The institution that is onboarding to EDMO."
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="create-institution" loading={create.isPending}>
            Create institution
          </Button>
        </>
      }
    >
      <form id="create-institution" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {formError ? <Alert tone="error">{formError}</Alert> : null}
        <Field label="Institution name" htmlFor="inst-name" error={errors.name} required>
          <Input
            id="inst-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            invalid={Boolean(errors.name)}
            placeholder="e.g. Lone Star State University"
          />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field
            label="Catalog year"
            htmlFor="inst-year"
            error={errors.catalogYear}
            hint="e.g. 2026-2027"
            required
          >
            <Input
              id="inst-year"
              value={catalogYear}
              onChange={(e) => setCatalogYear(e.target.value)}
              invalid={Boolean(errors.catalogYear)}
            />
          </Field>
          <Field label="Term system" htmlFor="inst-term" error={errors.termSystem} required>
            <Select
              id="inst-term"
              value={termSystem}
              onChange={(e) => setTermSystem(e.target.value)}
              invalid={Boolean(errors.termSystem)}
            >
              {TERM_SYSTEMS.map((t) => (
                <option key={t} value={t}>
                  {TERM_SYSTEM_LABELS[t]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="State" htmlFor="inst-state" error={errors.state}>
          <Select id="inst-state" value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">Not set</option>
            {US_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </Field>
      </form>
    </Dialog>
  );
}
