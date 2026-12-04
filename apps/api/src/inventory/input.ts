import { z } from 'zod';
import { localizedText, optionalLocalizedText } from '../i18n/locales.js';
import { line } from '../i18n/text.js';
import { noSecretMaterial } from '../security/secret-material.js';

/**
 * What the PCI inventory's routes take (docs/specs/pci-inventory.md).
 * Strict objects: an unknown field is 400. Every text goes through the
 * shared schemas, so the card-number guard applies (industry profiles,
 * decision 10). Whether text fits the client's languages is the service's
 * to check. Nothing here takes key material: only what identifies a key or
 * certificate (decision 5). Every text is also refused, 400
 * `secret_detected`, when it looks like key material (security review 36,
 * M2): `safe()` below, on each one.
 */
const revision = z.number().int().min(1);
const day = z.iso.date();
const safe = <T extends z.ZodType>(schema: T) => schema.refine(noSecretMaterial);
const reason = safe(localizedText(1000));

export const COMPONENT_KINDS = ['server', 'database', 'network_device', 'application', 'cloud_service', 'workstation', 'payment_terminal', 'other'] as const;
export const SCOPES = ['cde', 'connected', 'security_impacting', 'out_of_scope'] as const;
export const CRYPTO_KINDS = ['certificate', 'key'] as const;

const componentFields = {
  name: safe(localizedText(200)),
  purpose: safe(optionalLocalizedText(2000)),
  kind: z.enum(COMPONENT_KINDS),
  scope: z.enum(SCOPES),
  location: safe(line(1, 300)).nullable(),
  ownerId: z.uuid(),
};

export const componentCreateSchema = z.strictObject({
  ...componentFields,
  location: componentFields.location.default(null),
});
export type ComponentCreateInput = z.infer<typeof componentCreateSchema>;

export const componentUpdateSchema = z
  .strictObject({
    revision,
    name: componentFields.name.optional(),
    purpose: componentFields.purpose.optional(),
    kind: componentFields.kind.optional(),
    scope: componentFields.scope.optional(),
    location: componentFields.location.optional(),
    ownerId: componentFields.ownerId.optional(),
  })
  .refine((v) => Object.keys(v).length > 1);
export type ComponentUpdateInput = z.infer<typeof componentUpdateSchema>;

const cryptoFields = {
  name: safe(localizedText(200)),
  purpose: safe(optionalLocalizedText(2000)),
  kind: z.enum(CRYPTO_KINDS),
  // `RSA-2048`, `AES-256`, a TLS cipher suite: what it is, never the key.
  algorithm: safe(line(1, 200)),
  issuer: safe(line(1, 300)).nullable(),
  componentId: z.uuid().nullable(),
  ownerId: z.uuid(),
  // A certificate's expiry, or the end of a key's crypto-period.
  endsOn: day.nullable(),
};

export const cryptoCreateSchema = z.strictObject({
  ...cryptoFields,
  issuer: cryptoFields.issuer.default(null),
  componentId: cryptoFields.componentId.default(null),
  endsOn: cryptoFields.endsOn.default(null),
});
export type CryptoCreateInput = z.infer<typeof cryptoCreateSchema>;

export const cryptoUpdateSchema = z
  .strictObject({
    revision,
    name: cryptoFields.name.optional(),
    purpose: cryptoFields.purpose.optional(),
    algorithm: cryptoFields.algorithm.optional(),
    issuer: cryptoFields.issuer.optional(),
    componentId: cryptoFields.componentId.optional(),
    ownerId: cryptoFields.ownerId.optional(),
    endsOn: cryptoFields.endsOn.optional(),
  })
  .refine((v) => Object.keys(v).length > 1);
export type CryptoUpdateInput = z.infer<typeof cryptoUpdateSchema>;

export const retireSchema = z.strictObject({ reason, revision });

const listBase = {
  status: z.enum(['active', 'retired']).optional(),
  q: line(1, 100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
};
const blanksDropped = (q: unknown) => (q && typeof q === 'object' ? Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')) : q);

export const componentListQuery = z.preprocess(
  blanksDropped,
  z.strictObject({ ...listBase, kind: z.enum(COMPONENT_KINDS).optional(), scope: z.enum(SCOPES).optional() }),
);

export const cryptoListQuery = z.preprocess(
  blanksDropped,
  z.strictObject({
    ...listBase,
    kind: z.enum(CRYPTO_KINDS).optional(),
    // Ending within 30 days, or ended (in use only).
    state: z.enum(['expiring', 'expired']).optional(),
    componentId: z.uuid().optional(),
  }),
);
