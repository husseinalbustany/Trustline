import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanName, detect } from './file-type.js';
import { AzureBlobAttachmentStore, LocalAttachmentStore, storeFromEnvironment } from './store.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const KEY = '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222';

/** What a file is, decided from its bytes (docs/specs/attachments.md, "Limits"). */
describe('attachment file types and names', () => {
  it('takes the kinds it knows only when bytes and extension agree', () => {
    expect(detect(PNG, 'a.png')).toEqual({ contentType: 'image/png', text: false });
    expect(detect(PNG, 'a.jpg')).toBeNull();
    expect(detect(Buffer.from('%PDF-1.7'), 'a.pdf')?.contentType).toBe('application/pdf');
    expect(detect(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'photo.JPEG')?.contentType).toBe('image/jpeg');
    expect(detect(Buffer.from('a,b\n1,2\n'), 'x.csv')).toEqual({ contentType: 'text/csv', text: true });
    expect(detect(Buffer.from('plain'), 'x.log')?.contentType).toBe('text/plain');
    // Not text: invalid UTF-8, or a NUL byte.
    expect(detect(Buffer.from([0xc3, 0x28]), 'x.txt')).toBeNull();
    expect(detect(Buffer.from('a\u0000b'), 'x.txt')).toBeNull();
    // Never these, whatever they are named.
    for (const name of ['x.html', 'x.svg', 'x.exe', 'x.zip', 'x.docm', 'x.js']) expect(detect(Buffer.from('text'), name)).toBeNull();
    // A ZIP is Office only with its content types entry and an Office extension.
    const entry = Buffer.from('[Content_Types].xml');
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(entry.length, 26);
    const office = Buffer.concat([header, entry]);
    expect(detect(office, 'report.docx')?.contentType).toContain('wordprocessingml');
    expect(detect(office, 'report.docm')).toBeNull();
    expect(detect(Buffer.concat([header.subarray(0, 26), Buffer.from([4, 0, 0, 0]), Buffer.from('evil')]), 'report.xlsx')).toBeNull();
  });

  it('keeps a usable name: the last part, no control or direction characters, at most 200', () => {
    expect(cleanName('../../etc/passwd')).toBe('passwd');
    expect(cleanName('C:\\evidence\\alert.png')).toBe('alert.png');
    expect(cleanName('a\u202eexe.png')).toBe('aexe.png');
    expect(cleanName('  ..  ')).toBeNull();
    const long = cleanName(`${'x'.repeat(300)}.pdf`)!;
    expect(long).toHaveLength(200);
    expect(long.endsWith('.pdf')).toBe(true);
  });
});

/** Where the bytes are kept (spec, "Storage"). */
describe('attachment stores', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'attach-store-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('local: encrypted at rest, bound to its key, gone when deleted', async () => {
    const store = new LocalAttachmentStore(dir, Buffer.alloc(32, 7));
    await store.put(KEY, Buffer.from('evidence bytes'));
    const [tenant, id] = KEY.split('/');
    const onDisk = await readFile(join(dir, tenant, id));
    expect(onDisk.includes(Buffer.from('evidence'))).toBe(false);
    expect((await store.get(KEY)).toString()).toBe('evidence bytes');
    await expect(new LocalAttachmentStore(dir, Buffer.alloc(32, 8)).get(KEY)).rejects.toThrow();
    await expect(store.get('../../etc/passwd')).rejects.toThrow('Invalid attachment storage key');
    await store.delete(KEY);
    expect(await readdir(join(dir, tenant))).toEqual([]);
  });

  it('Azure Blob: the managed identity\'s token, the REST calls, and Defender\'s verdict', async () => {
    const calls: { method: string; url: string; headers: Record<string, string> }[] = [];
    const fake = (async (url: string, init: { method: string; headers: Record<string, string> }) => {
      calls.push({ method: init.method, url, headers: init.headers });
      if (url.endsWith('?comp=tags')) return new Response('<Tags><TagSet><Tag><Key>Malware Scanning scan result</Key><Value>Malicious</Value></Tag></TagSet></Tags>', { status: 200 });
      if (init.method === 'PUT') return new Response(null, { status: 201 });
      if (init.method === 'DELETE') return new Response(null, { status: 202 });
      return new Response('bytes', { status: 200 });
    }) as unknown as typeof fetch;
    const store = new AzureBlobAttachmentStore('https://acct.blob.core.windows.net', 'evidence', async () => 'token-1', fake);
    await store.put(KEY, Buffer.from('x'));
    expect(calls[0]).toMatchObject({ method: 'PUT', url: `https://acct.blob.core.windows.net/evidence/${KEY}` });
    expect(calls[0].headers).toMatchObject({ Authorization: 'Bearer token-1', 'x-ms-blob-type': 'BlockBlob' });
    expect((await store.get(KEY)).toString()).toBe('bytes');
    expect(await store.scanVerdict(KEY)).toBe('infected');
    await store.delete(KEY);
  });

  it('says what is wrong with its settings', () => {
    expect(storeFromEnvironment({ ATTACHMENT_STORE: 'azure-blob' }).problem).toContain('ATTACHMENT_BLOB_ACCOUNT_URL');
    expect(storeFromEnvironment({ ATTACHMENT_STORE: 'ftp' }).problem).toContain('local or azure-blob');
    expect(storeFromEnvironment({ ATTACHMENT_STORE: 'local', ATTACHMENT_STORAGE_DIR: dir, ATTACHMENT_STORAGE_KEY: Buffer.alloc(32).toString('base64') }).problem).toBeNull();
    expect(storeFromEnvironment({ ATTACHMENT_STORAGE_DIR: dir, ATTACHMENT_STORAGE_KEY: 'short' }).problem).toContain('32 bytes');
  });
});
