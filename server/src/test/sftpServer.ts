import { generateKeyPairSync } from 'node:crypto';
import ssh2, { type ServerChannel } from 'ssh2';

// ssh2 is CommonJS: named imports work under vitest but not under Node's ESM loader.
const { Server, utils } = ssh2;

/**
 * A tiny in-memory SFTP server for tests, standing in for the docker-compose `sftp` service.
 * Supports what the SFTP connector uses: list a folder, read a file, write a file, exists.
 */
export interface MemoryFs {
  files: Map<string, Buffer>;
  dirs: Set<string>;
}

export async function startSftpServer(options: {
  username: string;
  password: string;
  fs: MemoryFs;
  port?: number;
}) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const hostKey = privateKey.export({ type: 'pkcs1', format: 'pem' }) as string;
  const { OPEN_MODE, STATUS_CODE } = utils.sftp;
  const log: string[] = [];

  const server = new Server({ hostKeys: [hostKey] }, (client) => {
    client.on('authentication', (ctx) => {
      if (
        ctx.method === 'password' &&
        ctx.username === options.username &&
        ctx.password === options.password
      )
        ctx.accept();
      else if (ctx.method === 'none') ctx.reject(['password']);
      else ctx.reject(['password']);
    });
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept();
        session.on('sftp', (acceptSftp) => {
          const sftp = acceptSftp() as unknown as ServerChannel & {
            on: (event: string, cb: (...args: never[]) => void) => void;
            handle: (reqid: number, handle: Buffer) => void;
            name: (
              reqid: number,
              names: { filename: string; longname: string; attrs: Record<string, number> }[],
            ) => void;
            data: (reqid: number, data: Buffer) => void;
            status: (reqid: number, code: number) => void;
            attrs: (reqid: number, attrs: Record<string, number>) => void;
          };
          let nextHandle = 1;
          const handles = new Map<
            number,
            | { kind: 'dir'; path: string; done: boolean }
            | { kind: 'file'; path: string; write: boolean; chunks: Buffer[] }
          >();
          const norm = (p: string) => (p.length > 1 ? p.replace(/\/$/, '') : p);
          const mkHandle = (h: ReturnType<typeof handles.get>) => {
            const id = nextHandle++;
            handles.set(id, h!);
            const buf = Buffer.alloc(4);
            buf.writeUInt32BE(id);
            return buf;
          };
          const attrsFor = (p: string) => {
            const file = options.fs.files.get(p);
            const mtime = 1_700_000_000;
            if (file) return { mode: 0o100644, size: file.length, atime: mtime, mtime };
            if (options.fs.dirs.has(p)) return { mode: 0o040755, size: 0, atime: mtime, mtime };
            return null;
          };

          sftp.on('OPENDIR', ((reqid: number, path: string) => {
            const p = norm(path);
            if (!options.fs.dirs.has(p)) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE);
            log.push(`OPENDIR ${p}`);
            sftp.handle(reqid, mkHandle({ kind: 'dir', path: p, done: false }));
          }) as never);
          sftp.on('READDIR', ((reqid: number, handle: Buffer) => {
            const h = handles.get(handle.readUInt32BE(0));
            if (!h || h.kind !== 'dir') return sftp.status(reqid, STATUS_CODE.FAILURE);
            if (h.done) return sftp.status(reqid, STATUS_CODE.EOF);
            h.done = true;
            const prefix = h.path === '/' ? '/' : `${h.path}/`;
            const names = [...options.fs.files.keys(), ...options.fs.dirs]
              .filter(
                (p) =>
                  p.startsWith(prefix) && p !== h.path && !p.slice(prefix.length).includes('/'),
              )
              .map((p) => {
                const a = attrsFor(p)!;
                const filename = p.slice(prefix.length);
                const type = options.fs.files.has(p) ? '-' : 'd';
                return {
                  filename,
                  longname: `${type}rw-r--r-- 1 u g ${a.size} Jan 1 00:00 ${filename}`,
                  attrs: a,
                };
              });
            sftp.name(reqid, names);
          }) as never);
          sftp.on('OPEN', ((reqid: number, path: string, flags: number) => {
            const p = norm(path);
            const write = Boolean(flags & OPEN_MODE.WRITE);
            if (!write && !options.fs.files.has(p))
              return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE);
            log.push(`${write ? 'WRITE' : 'READ'} ${p}`);
            sftp.handle(reqid, mkHandle({ kind: 'file', path: p, write, chunks: [] }));
          }) as never);
          sftp.on('READ', ((reqid: number, handle: Buffer, offset: number, length: number) => {
            const h = handles.get(handle.readUInt32BE(0));
            if (!h || h.kind !== 'file') return sftp.status(reqid, STATUS_CODE.FAILURE);
            const file = options.fs.files.get(h.path)!;
            if (offset >= file.length) return sftp.status(reqid, STATUS_CODE.EOF);
            sftp.data(reqid, file.subarray(offset, offset + length));
          }) as never);
          sftp.on('WRITE', ((reqid: number, handle: Buffer, offset: number, data: Buffer) => {
            const h = handles.get(handle.readUInt32BE(0));
            if (!h || h.kind !== 'file') return sftp.status(reqid, STATUS_CODE.FAILURE);
            h.chunks[offset] = Buffer.from(data);
            sftp.status(reqid, STATUS_CODE.OK);
          }) as never);
          sftp.on('CLOSE', ((reqid: number, handle: Buffer) => {
            const id = handle.readUInt32BE(0);
            const h = handles.get(id);
            if (h?.kind === 'file' && h.write) {
              const parts = Object.keys(h.chunks)
                .map(Number)
                .sort((a, b) => a - b)
                .map((k) => h.chunks[k]!);
              options.fs.files.set(h.path, Buffer.concat(parts));
            }
            handles.delete(id);
            sftp.status(reqid, STATUS_CODE.OK);
          }) as never);
          const stat = ((reqid: number, path: string) => {
            const a = attrsFor(norm(path));
            if (!a) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE);
            sftp.attrs(reqid, a);
          }) as never;
          sftp.on('STAT', stat);
          sftp.on('LSTAT', stat);
          sftp.on('FSTAT', ((reqid: number, handle: Buffer) => {
            const h = handles.get(handle.readUInt32BE(0));
            const a = h ? attrsFor(h.path) : null;
            if (!a) return sftp.status(reqid, STATUS_CODE.FAILURE);
            sftp.attrs(reqid, a);
          }) as never);
          sftp.on('REALPATH', ((reqid: number, path: string) => {
            const p = norm(path === '.' ? '/' : path);
            sftp.name(reqid, [
              {
                filename: p,
                longname: p,
                attrs: attrsFor(p) ?? { mode: 0o040755, size: 0, atime: 0, mtime: 0 },
              },
            ]);
          }) as never);
        });
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  return {
    port,
    log,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
