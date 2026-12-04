# PCI inventory: API contract, for the screens

Spec: `docs/specs/pci-inventory.md`. Branch `pci-inventory` (Hadi, 4 Dec).
Module `inventory`: every route answers 404, as if it did not exist,
without it. All routes are under `/api/v1`.

## Who

| Who | What they can do |
|---|---|
| `inventory.view`, for the whole organization | Read both registers. The Administrator and Quality officer (Information security officer) have it. The External reviewer has it **for an information-security client only**. |
| `inventory.manage`, for the whole organization | Add, change and retire components, keys and certificates; it also reads. The Administrator and Quality officer have it. |
| Anyone else, or a permission over one unit only | 403 `{ code: 'missing_permission', permission: 'inventory.view' }` (or `'inventory.manage'` on a write). |

An external reviewer's write is 403 `read_only_access`. Another client's
item is 404 everywhere. A non-id in the path is 404.

## Shapes

```ts
type Person = { id: string; name: Localized | null };

type ComponentKind = 'server' | 'database' | 'network_device' | 'application' | 'cloud_service' | 'workstation' | 'payment_terminal' | 'other';
type Scope = 'cde' | 'connected' | 'security_impacting' | 'out_of_scope';

type ComponentItem = {
  id: string; reference: string;            // SYS-2026-00001
  name: Localized; kind: ComponentKind; scope: Scope;
  location: string | null; owner: Person;
  active: boolean; revision: number;
};
type Component = ComponentItem & {
  purpose: Localized | null;                // its function or use (12.5.1)
  createdAt: string; updatedAt: string;
  retiredAt: string | null; retiredReason: Localized | null;
  keys: CryptoItem[];                       // the keys and certificates serving it, retired ones included (no `component` field here)
};

type CryptoItem = {
  id: string; reference: string;            // KEY-2026-00001
  name: Localized; kind: 'certificate' | 'key';
  algorithm: string;                        // e.g. "RSA-2048", "AES-256", a TLS cipher suite
  issuer: string | null;                    // certificates
  componentId: string | null;
  component?: { id: string; reference: string; name: Localized };  // on lists and the item, when it serves one
  owner: Person;
  endsOn: string | null;                    // expiry, or end of crypto-period (YYYY-MM-DD)
  state: 'expiring' | 'expired' | null;     // in use only: ended, or ending within 30 days
  active: boolean; revision: number;
};
type Crypto = CryptoItem & {
  purpose: Localized | null;
  createdAt: string; updatedAt: string;
  retiredAt: string | null; retiredReason: Localized | null;
};
```

No key material, private key or certificate file is ever taken or
returned. Don't offer a field for one: an unknown field is 400.

## Routes

### Components

- `GET /inventory/components?status=&kind=&scope=&q=&page=`: reading. It
  returns `{ items: ComponentItem[]; total; page; pageSize: 20 }`.
  - `status`: `active` | `retired`.
  - `q`: searches the reference, location and name.
  - The list is ordered by reference.
- `GET /inventory/components/:id` returns `Component`.
- `POST /inventory/components` returns 201 `Component`. It needs `inventory.manage`.
  - Body: `{ name, purpose?, kind, scope, location?, ownerId }`.
- `PATCH /inventory/components/:id` returns `Component`.
  - Body: `{ revision, ...any of the create fields }`.
- `POST /inventory/components/:id/retire` returns 200 `Component`.
  - Body: `{ revision, reason: Localized }`.
  - The keys serving the component keep their link.

### Keys and certificates

- `GET /inventory/crypto?status=&kind=&state=&componentId=&q=&page=`
  returns `{ items: CryptoItem[]; total; page; pageSize: 20 }`.
  - `state=expiring|expired` covers items in use only.
  - `q`: searches the reference, algorithm, issuer and name.
  - The list is ordered by end date (nulls last), then by reference.
- `GET /inventory/crypto/:id` returns `Crypto`.
- `POST /inventory/crypto` returns 201 `Crypto`.
  - Body: `{ name, purpose?, kind, algorithm, issuer?, componentId?, ownerId, endsOn? }`.
- `PATCH /inventory/crypto/:id` returns `Crypto`.
  - Body: `{ revision, ...any of name, purpose, algorithm, issuer, componentId, ownerId, endsOn }`.
  - `kind` is fixed once created.
- `POST /inventory/crypto/:id/retire` returns 200 `Crypto`.
  - Body: `{ revision, reason }`. Use it when the item is replaced, revoked or destroyed.

## Errors with a code (show a message for each)

| Code | Status | When |
|---|---|---|
| `language_mismatch` | 400 | Text not in the client's languages |
| `card_number_detected` | 400 | A card number in any text (information-security client) |
| `secret_detected` | 400 | Any text looks like key material, for every client (security review 36, M2). That means PEM armour, a base64 run of 40 or more characters mixing capitals, small letters and digits, 32 or more hex digits in a row, or an `ssh-rsa`, `ssh-ed25519` or `ecdsa-sha2-…` key. A fingerprint written in groups (`3A:7F:…`) passes. Wording: `inventory.errors.secret_detected`. |
| `unknown_person` | 400 | The owner is not this client's active staff (never an external reviewer) |
| `unknown_component` | 400 | `componentId` is not a component of this client |
| `component_retired` | 400 | `componentId` is a retired component |
| `stale_item` | 409 | `revision` is out of date: reload |
| `item_retired` | 409 | The item was already retired |

## Notifications (in Trustline only)

- `inventory_crypto_expiring`: sent 30 days before the end date.
- `inventory_crypto_expired`: sent from the end date.

Both go to the owner and to everyone with `inventory.manage`. Each is sent
once per item and end date, so a new end date gives new reminders.

The data is `{ cryptoId, reference, cryptoKind, endsOn, serious: false }`.
Link it to `/inventory/crypto/{cryptoId}`. The message text is in
`notifications.kinds.*`, in the three dictionaries, and uses
`{reference}` only.

## Dictionary keys already added (en, ar, fr)

- `moduleNames.inventory`;
- `admin.permissions["inventory.view"]`, `admin.permissions["inventory.manage"]`;
- `audit.areas.inventory`;
- `audit.actions.inventory_*` (six of them);
- `notifications.kinds.inventory_crypto_*`.

The screens' own wording is yours to add.
