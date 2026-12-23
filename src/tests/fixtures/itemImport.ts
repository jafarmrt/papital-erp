import type request from 'supertest';

type Post = (url: string, body: unknown) => PromiseLike<request.Response>;

export interface ItemImportFile {
  rows: Array<Record<string, unknown>>;
  typeFilter?: string;
  /** the tick «موجودی کالاهای موجود هم با فایل عوض شود»; on in the tests, off in the window */
  applyStock?: boolean;
}

/** An item Excel file as the window sends it: the preview first, then the import with the fingerprints it gave */
export async function importItemFile(post: Post, file: ItemImportFile): Promise<request.Response> {
  const body = { applyStock: true, ...file };
  const preview = await post('/api/items/unified-import/preview', body);
  if (preview.status !== 200) return preview;
  const previewed = (preview.body.rows as Array<{ fingerprint: string }>).map(r => r.fingerprint);
  return post('/api/items/unified-import', { ...body, previewed });
}
