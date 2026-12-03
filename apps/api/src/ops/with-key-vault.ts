import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

/**
 * Runs a one-off task with secrets read from Azure Key Vault by the
 * container's own managed identity (security review 34, H1 and L6): the
 * secrets never pass through the operator's machine or a command line.
 *
 *   KEY_VAULT_SECRETS="DATABASE_URL=https://<vault>.vault.azure.net/secrets/database-url-owner;APP_DATABASE_URL=…"
 *   node dist/ops/with-key-vault.js dist/database/migrate.js
 *
 * Only variables that are not already set are filled. The identity is the
 * one given to the container (AZURE_CLIENT_ID picks a user-assigned one).
 */
async function token(): Promise<string> {
  const resource = 'https://vault.azure.net';
  const client = process.env.AZURE_CLIENT_ID ? `&client_id=${encodeURIComponent(process.env.AZURE_CLIENT_ID)}` : '';
  const endpoint = process.env.IDENTITY_ENDPOINT;
  const header = process.env.IDENTITY_HEADER;
  const response = endpoint && header
    ? await fetch(`${endpoint}?api-version=2019-08-01&resource=${encodeURIComponent(resource)}${client}`, { headers: { 'X-IDENTITY-HEADER': header } })
    : await fetch(`http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=${encodeURIComponent(resource)}${client}`, { headers: { Metadata: 'true' } });
  if (!response.ok) throw new Error(`Managed identity token: HTTP ${response.status}`);
  return ((await response.json()) as { access_token: string }).access_token;
}

/** The pairs NAME=secret-URL, each URL a Key Vault secret's. */
export function parseSecretList(list: string) {
  return list
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const at = part.indexOf('=');
      const name = part.slice(0, at);
      const url = part.slice(at + 1);
      if (at < 1 || !/^[A-Z][A-Z0-9_]*$/.test(name) || !/^https:\/\/[a-z0-9-]+\.vault\.azure\.net\/secrets\/[A-Za-z0-9-]+$/.test(url)) {
        throw new Error('KEY_VAULT_SECRETS must be NAME=https://<vault>.vault.azure.net/secrets/<name>; …');
      }
      return { name, url };
    });
}

if (import.meta.main) {
  const target = process.argv[2];
  if (!target || !/^dist\/[a-z0-9/-]+\.js$/.test(target)) throw new Error('usage: node dist/ops/with-key-vault.js dist/<task>.js');
  const pairs = parseSecretList(process.env.KEY_VAULT_SECRETS ?? '');
  const bearer = pairs.length > 0 ? await token() : '';
  for (const { name, url } of pairs) {
    if (process.env[name]) continue;
    const response = await fetch(`${url}?api-version=7.4`, { headers: { Authorization: `Bearer ${bearer}` } });
    if (!response.ok) throw new Error(`${name}: Key Vault answered HTTP ${response.status}`);
    process.env[name] = ((await response.json()) as { value: string }).value;
  }
  await import(pathToFileURL(resolve(process.cwd(), target)).href);
}
