import fs from 'node:fs/promises';
import path from 'node:path';
import type { Plugin } from 'vite';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateKey(dateKey: string): boolean {
  return DATE_RE.test(dateKey);
}

async function readBody(req: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf-8');
}

export function journalStoragePlugin(journalsDir: string): Plugin {
  return {
    name: 'daily-outline-journal-storage',
    configureServer(server) {
      server.middlewares.use('/api/journals', async (req, res, next) => {
        try {
          await fs.mkdir(journalsDir, { recursive: true });
          const reqUrl = new URL(req.url || '/', 'http://localhost');
          const pathname = reqUrl.pathname.replace(/^\/+|\/+$/g, '');

          // GET /api/journals -> list all { date, markdown }
          if (req.method === 'GET' && pathname === '') {
            const entries = await fs.readdir(journalsDir, { withFileTypes: true });
            const files: Record<string, string> = {};
            for (const entry of entries) {
              if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
              const dateKey = entry.name.slice(0, -3);
              if (!isValidDateKey(dateKey)) continue;
              const content = await fs.readFile(path.join(journalsDir, entry.name), 'utf-8');
              files[dateKey] = content;
            }
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: true, dir: journalsDir, files }));
            return;
          }

          // PUT /api/journals/:date -> write YYYY-MM-DD.md atomically
          if (req.method === 'PUT' && isValidDateKey(pathname)) {
            const raw = await readBody(req);
            const payload = JSON.parse(raw) as { markdown?: string };
            if (typeof payload.markdown !== 'string') {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: 'Missing markdown string' }));
              return;
            }
            const target = path.join(journalsDir, `${pathname}.md`);
            const tmp = `${target}.tmp.${process.pid}.${Date.now()}`;
            await fs.writeFile(tmp, payload.markdown, 'utf-8');
            await fs.rename(tmp, target);
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: true, date: pathname }));
            return;
          }

          // DELETE /api/journals/:date -> remove empty journal file
          if (req.method === 'DELETE' && isValidDateKey(pathname)) {
            const target = path.join(journalsDir, `${pathname}.md`);
            await fs.rm(target, { force: true });
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: true, date: pathname }));
            return;
          }

          next();
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            })
          );
        }
      });
    },
  };
}
