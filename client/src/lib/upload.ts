import type { UploadResult } from '@tce/shared';
import { ApiError } from '../api/client.ts';

interface Body {
  items?: UploadResult[];
  error?: { code?: string; message?: string; issues?: { path: string; message: string }[] };
}

function parseBody(text: string): Body | null {
  try {
    return JSON.parse(text) as Body;
  } catch {
    return null;
  }
}

export function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

export interface UploadHandle {
  promise: Promise<UploadResult>;
  abort: () => void;
}

/**
 * Uploads one file as multipart field "files" with progress events. fetch() cannot report
 * upload progress, so this is the one place the client uses XMLHttpRequest.
 */
export function uploadFile(
  url: string,
  file: File,
  onProgress: (fraction: number) => void,
): UploadHandle {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<UploadResult>((resolve, reject) => {
    xhr.open('POST', url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      const data = parseBody(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300) {
        const item = data?.items?.[0];
        if (item) resolve(item);
        else reject(new ApiError(xhr.status, 'bad_response', 'Unexpected server response'));
        return;
      }
      const err = data?.error;
      reject(
        new ApiError(
          xhr.status,
          err?.code ?? 'error',
          err?.message ?? `Upload failed (${xhr.status})`,
          err?.issues ?? [],
        ),
      );
    };
    xhr.onerror = () =>
      reject(new ApiError(0, 'network_error', 'Could not reach the server. Is the API running?'));
    xhr.onabort = () => reject(new ApiError(0, 'aborted', 'Upload cancelled'));
    const form = new FormData();
    form.append('files', file, file.name);
    xhr.send(form);
  });
  return { promise, abort: () => xhr.abort() };
}
