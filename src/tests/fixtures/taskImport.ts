import type request from 'supertest';
import type { TaskImportMode } from '../../lib/piecework/taskImport.js';

interface Client {
  post(url: string, body: object): PromiseLike<request.Response>;
}

export const TASK_IMPORT_URL = '/api/piecework/tasks/import-excel';

/** A piecework task Excel file as the window sends it: the preview first, then the import with its fingerprint */
export async function importTaskFile(client: Client, file: { rows: Array<Record<string, unknown>>; mode?: TaskImportMode }): Promise<request.Response> {
  const preview = await client.post(`${TASK_IMPORT_URL}/preview`, file);
  if (preview.status !== 200) return preview;
  return client.post(TASK_IMPORT_URL, { ...file, previewed: preview.body.fingerprint });
}
