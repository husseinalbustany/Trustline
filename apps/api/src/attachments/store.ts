import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

/**
 * Where attachment bytes are kept (docs/specs/attachments.md, "Storage"):
 * by an opaque key, `<tenantId>/<attachmentId>`, never derived from a file
 * name. One implementation per deployment, chosen by ATTACHMENT_STORE.
 */
export interface AttachmentStore {
  readonly kind: 'local' | 'azure-blob';
  put(key: string, bytes: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  /** Removes the bytes; done when they are already gone. */
  delete(key: string): Promise<void>;
  /** The malware scanner's verdict on the stored bytes, if the store has one (Azure Defender's blob index tag). */
  scanVerdict?(key: string): Promise<'clean' | 'infected' | null>;
}

export const STORE_VARIABLE = 'ATTACHMENT_STORE';
export const DIR_VARIABLE = 'ATTACHMENT_STORAGE_DIR';
export const KEY_VARIABLE = 'ATTACHMENT_STORAGE_KEY';
export const BLOB_URL_VARIABLE = 'ATTACHMENT_BLOB_ACCOUNT_URL';
export const BLOB_CONTAINER_VARIABLE = 'ATTACHMENT_BLOB_CONTAINER';
export const BLOB_CLIENT_ID_VARIABLE = 'ATTACHMENT_BLOB_CLIENT_ID';

/** A key as the store takes it: two uuids. Anything else is refused before it can name a path. */
const KEY_SHAPE = /^[0-9a-f-]{36}\/[0-9a-f-]{36}$/;
const checked = (key: string) => {
  if (!KEY_SHAPE.test(key)) throw new Error('Invalid attachment storage key');
  return key;
};

/**
 * Local disk, for the compose deployment: each file encrypted with
 * AES-256-GCM under ATTACHMENT_STORAGE_KEY (IV, ciphertext, tag), in a
 * directory private to the API's user, written to a temporary name first.
 */
export class LocalAttachmentStore implements AttachmentStore {
  readonly kind = 'local' as const;
  constructor(
    readonly root: string,
    private readonly key: Buffer,
  ) {}

  private pathOf(key: string) {
    const [tenant, id] = checked(key).split('/');
    return { dir: join(this.root, tenant), file: join(this.root, tenant, id) };
  }

  async put(key: string, bytes: Buffer) {
    const { dir, file } = this.pathOf(key);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await chmod(this.root, 0o700).catch(() => undefined);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    // The key is bound to the bytes: a file moved to another key fails to open.
    cipher.setAAD(Buffer.from(key));
    const body = Buffer.concat([iv, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
    const temporary = `${file}.${randomBytes(6).toString('hex')}.partial`;
    await writeFile(temporary, body, { mode: 0o600 });
    await rename(temporary, file);
  }

  async get(key: string) {
    const body = await readFile(this.pathOf(key).file);
    const iv = body.subarray(0, 12);
    const tag = body.subarray(body.length - 16);
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAAD(Buffer.from(key));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body.subarray(12, body.length - 16)), decipher.final()]);
  }

  async delete(key: string) {
    await rm(this.pathOf(key).file, { force: true });
  }
}

type TokenSource = () => Promise<string>;

/**
 * A token for Azure Storage from the managed identity: App Service's
 * identity endpoint (IDENTITY_ENDPOINT, IDENTITY_HEADER), else the instance
 * metadata service (VM, container instance). Cached until five minutes
 * before it expires. No key or connection string anywhere.
 */
export function managedIdentityToken(clientId: string | undefined, fetchImpl: typeof fetch = fetch): TokenSource {
  let cached: { token: string; until: number } | null = null;
  return async () => {
    if (cached && cached.until > Date.now()) return cached.token;
    const resource = 'https://storage.azure.com/';
    const endpoint = process.env.IDENTITY_ENDPOINT;
    const header = process.env.IDENTITY_HEADER;
    const client = clientId ? `&client_id=${encodeURIComponent(clientId)}` : '';
    const response = endpoint && header
      ? await fetchImpl(`${endpoint}?api-version=2019-08-01&resource=${encodeURIComponent(resource)}${client}`, { headers: { 'X-IDENTITY-HEADER': header } })
      : await fetchImpl(`http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=${encodeURIComponent(resource)}${client}`, { headers: { Metadata: 'true' } });
    if (!response.ok) throw new Error(`Managed identity token: HTTP ${response.status}`);
    const body = (await response.json()) as { access_token: string; expires_on?: string | number; expires_in?: string | number };
    const expiresOn = body.expires_on ? Number(body.expires_on) * 1000 : Date.now() + Number(body.expires_in ?? 3600) * 1000;
    cached = { token: body.access_token, until: expiresOn - 5 * 60_000 };
    return cached.token;
  };
}

/**
 * Azure Blob Storage through its REST API, authenticated by the managed
 * identity (Storage Blob Data Contributor on the container). Azure encrypts
 * at rest; Defender for Storage, where on, scans each new blob and writes
 * its verdict to the index tag read by `scanVerdict`.
 */
export class AzureBlobAttachmentStore implements AttachmentStore {
  readonly kind = 'azure-blob' as const;
  constructor(
    private readonly accountUrl: string,
    private readonly container: string,
    private readonly token: TokenSource,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private url(key: string, query = '') {
    const [tenant, id] = checked(key).split('/');
    return `${this.accountUrl.replace(/\/$/, '')}/${encodeURIComponent(this.container)}/${tenant}/${id}${query}`;
  }

  private async call(method: string, url: string, init: { body?: Buffer; headers?: Record<string, string> } = {}) {
    return this.fetchImpl(url, {
      method,
      headers: { Authorization: `Bearer ${await this.token()}`, 'x-ms-version': '2021-08-06', ...init.headers },
      ...(init.body && { body: new Uint8Array(init.body) }),
    });
  }

  async put(key: string, bytes: Buffer) {
    const response = await this.call('PUT', this.url(key), {
      body: bytes,
      headers: { 'x-ms-blob-type': 'BlockBlob', 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length) },
    });
    if (response.status !== 201) throw new Error(`Blob put: HTTP ${response.status}`);
  }

  async get(key: string) {
    const response = await this.call('GET', this.url(key));
    if (response.status !== 200) throw new Error(`Blob get: HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }

  async delete(key: string) {
    const response = await this.call('DELETE', this.url(key));
    if (response.status !== 202 && response.status !== 404) throw new Error(`Blob delete: HTTP ${response.status}`);
  }

  async scanVerdict(key: string) {
    const response = await this.call('GET', this.url(key, '?comp=tags'));
    if (response.status === 404) return null;
    if (response.status !== 200) throw new Error(`Blob tags: HTTP ${response.status}`);
    const xml = await response.text();
    const match = /<Tag>\s*<Key>Malware Scanning scan result<\/Key>\s*<Value>([^<]*)<\/Value>\s*<\/Tag>/.exec(xml);
    if (!match) return null;
    return match[1].trim() === 'No threats found' ? 'clean' : 'infected';
  }
}

/** The store this deployment names, and what is wrong with its settings, if anything. */
export function storeFromEnvironment(env: NodeJS.ProcessEnv = process.env): { store: AttachmentStore; problem: string | null } {
  const kind = env[STORE_VARIABLE]?.trim() || 'local';
  if (kind === 'azure-blob') {
    const url = env[BLOB_URL_VARIABLE]?.trim();
    const container = env[BLOB_CONTAINER_VARIABLE]?.trim();
    const problem = !url || !/^https:\/\/[a-z0-9-.]+(:\d+)?\/?$/.test(url) ? `${BLOB_URL_VARIABLE} must be the account's https URL` : !container ? `${BLOB_CONTAINER_VARIABLE} must be set` : null;
    return {
      store: new AzureBlobAttachmentStore(url ?? 'https://invalid.example', container ?? 'invalid', managedIdentityToken(env[BLOB_CLIENT_ID_VARIABLE]?.trim() || undefined)),
      problem,
    };
  }
  if (kind !== 'local') {
    return { store: new LocalAttachmentStore(join(tmpdir(), 'trustline-attachments'), randomBytes(32)), problem: `${STORE_VARIABLE} must be local or azure-blob` };
  }
  const named = env[DIR_VARIABLE]?.trim();
  const value = env[KEY_VARIABLE]?.trim();
  const key = value ? Buffer.from(value, 'base64') : null;
  const problem = !named || !existsSync(named)
    ? `${DIR_VARIABLE} must name an existing directory`
    : !key || key.length !== 32
      ? `${KEY_VARIABLE} must hold 32 bytes in base64`
      : null;
  // Outside production only (main.ts refuses to start otherwise): a
  // directory and a key of this process.
  return {
    store: new LocalAttachmentStore(resolve(named || join(tmpdir(), 'trustline-attachments')), key && key.length === 32 ? key : randomBytes(32)),
    problem,
  };
}
