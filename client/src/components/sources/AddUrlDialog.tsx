import { useState, type FormEvent } from 'react';
import { Link2 } from 'lucide-react';
import { CRAWL_DEFAULTS, CRAWL_LIMITS, createUrlSourceSchema } from '@tce/shared';
import { useCreateUrlSource } from '../../api/sources.ts';
import { ApiError, errorMessage } from '../../api/client.ts';
import { Alert } from '../ui/Alert.tsx';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { Input } from '../ui/Input.tsx';
import { zodFieldErrors } from '../../lib/forms.ts';

/** Seed URLs plus crawl limits. The crawl runs in the background like a PDF ingest. */
export function AddUrlDialog({
  institutionId,
  open,
  onClose,
}: {
  institutionId: string;
  open: boolean;
  onClose: () => void;
}) {
  const create = useCreateUrlSource(institutionId);
  const [seeds, setSeeds] = useState('');
  const [maxDepth, setMaxDepth] = useState(String(CRAWL_DEFAULTS.maxDepth));
  const [maxPages, setMaxPages] = useState(String(CRAWL_DEFAULTS.maxPages));
  const [include, setInclude] = useState('');
  const [exclude, setExclude] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const reset = () => {
    setSeeds('');
    setMaxDepth(String(CRAWL_DEFAULTS.maxDepth));
    setMaxPages(String(CRAWL_DEFAULTS.maxPages));
    setInclude('');
    setExclude('');
    setErrors({});
    setFormError(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const parsed = createUrlSourceSchema.safeParse({
      seedUrls: seeds
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean),
      settings: {
        sameDomain: true,
        maxDepth: Number(maxDepth),
        maxPages: Number(maxPages),
        includePattern: include.trim() || null,
        excludePattern: exclude.trim() || null,
      },
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    try {
      await create.mutateAsync(parsed.data);
      reset();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add catalog URLs"
      description="The crawler stays on the site's domain, follows catalog-looking links first, respects robots.txt, and saves each page's text and an HTML snapshot."
      width={560}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button icon={<Link2 />} loading={create.isPending} onClick={(e) => void submit(e)}>
            Start crawl
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        {formError ? <Alert tone="error">{formError}</Alert> : null}
        <Field
          label="Seed URLs"
          htmlFor="url-seeds"
          hint={`One per line, up to ${CRAWL_LIMITS.maxSeeds}. A URL that serves a PDF is added as a PDF source.`}
          error={
            errors.seedUrls ?? Object.entries(errors).find(([k]) => k.startsWith('seedUrls'))?.[1]
          }
          required
        >
          <textarea
            id="url-seeds"
            value={seeds}
            onChange={(e) => setSeeds(e.target.value)}
            rows={3}
            placeholder={'https://catalog.example.edu/\nhttps://www.example.edu/transfer'}
            className="w-full rounded-md border border-line bg-surface px-3 py-2 font-mono type-mono text-ink placeholder:text-ink-placeholder focus:border-line-focus focus:outline-none focus:shadow-focus-ring"
          />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field
            label="Max link depth"
            htmlFor="url-depth"
            error={errors['settings.maxDepth']}
            hint={`0 to ${CRAWL_LIMITS.maxDepth}; seeds are depth 0`}
          >
            <Input
              id="url-depth"
              type="number"
              min={0}
              max={CRAWL_LIMITS.maxDepth}
              value={maxDepth}
              onChange={(e) => setMaxDepth(e.target.value)}
            />
          </Field>
          <Field
            label="Max pages"
            htmlFor="url-pages"
            error={errors['settings.maxPages']}
            hint={`Up to ${CRAWL_LIMITS.maxPages.toLocaleString()}`}
          >
            <Input
              id="url-pages"
              type="number"
              min={1}
              max={CRAWL_LIMITS.maxPages}
              value={maxPages}
              onChange={(e) => setMaxPages(e.target.value)}
            />
          </Field>
          <Field
            label="Include paths matching"
            htmlFor="url-include"
            error={errors['settings.includePattern']}
            hint="Regular expression on the path, optional"
          >
            <Input
              id="url-include"
              value={include}
              onChange={(e) => setInclude(e.target.value)}
              placeholder="^/catalog"
              className="font-mono"
            />
          </Field>
          <Field
            label="Exclude paths matching"
            htmlFor="url-exclude"
            error={errors['settings.excludePattern']}
            hint="Regular expression on the path, optional"
          >
            <Input
              id="url-exclude"
              value={exclude}
              onChange={(e) => setExclude(e.target.value)}
              placeholder="/print/|\\.(jpg|png)$"
              className="font-mono"
            />
          </Field>
        </div>
      </form>
    </Dialog>
  );
}
