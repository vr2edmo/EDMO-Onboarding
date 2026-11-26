import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { sourceKeys, startUpload } from '../../api/sources.ts';
import { errorMessage } from '../../api/client.ts';
import { isPdf } from '../../lib/upload.ts';

export type UploadState = 'uploading' | 'processing' | 'done' | 'reused' | 'error';

export interface UploadItem {
  id: string;
  name: string;
  size: number;
  progress: number;
  state: UploadState;
  message: string | null;
}

/** Tracks in-flight uploads for the Sources page. Finished rows clear themselves. */
export function useUploads(institutionId: string) {
  const qc = useQueryClient();
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((t) => window.clearTimeout(t));
  }, []);

  const update = useCallback((id: string, patch: Partial<UploadItem>) => {
    setUploads((list) => list.map((u) => (u.id === id ? { ...u, ...patch } : u)));
  }, []);

  const dismiss = useCallback((id: string) => {
    setUploads((list) => list.filter((u) => u.id !== id));
  }, []);

  const addFiles = useCallback(
    (files: File[]) => {
      for (const file of files) {
        const id = crypto.randomUUID();
        const item: UploadItem = {
          id,
          name: file.name,
          size: file.size,
          progress: 0,
          state: 'uploading',
          message: null,
        };
        setUploads((list) => [...list, item]);
        if (!isPdf(file)) {
          update(id, { state: 'error', message: 'Only PDF files can be uploaded' });
          continue;
        }
        const handle = startUpload(institutionId, file, (fraction) => {
          update(id, { progress: fraction, state: fraction >= 1 ? 'processing' : 'uploading' });
        });
        handle.promise
          .then((result) => {
            if (result.error) {
              update(id, { state: 'error', message: result.error });
              return;
            }
            void qc.invalidateQueries({ queryKey: sourceKeys.list(institutionId) });
            if (result.reused) {
              update(id, {
                state: 'reused',
                message: `Already in this workspace as "${result.source?.filename ?? file.name}"`,
              });
              return;
            }
            update(id, { state: 'done', progress: 1 });
            timers.current.push(window.setTimeout(() => dismiss(id), 1500));
          })
          .catch((err: unknown) => update(id, { state: 'error', message: errorMessage(err) }));
      }
    },
    [institutionId, qc, update, dismiss],
  );

  return { uploads, addFiles, dismiss };
}
