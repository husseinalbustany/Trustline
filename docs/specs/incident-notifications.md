# External notifications of an incident (PCI DSS 12.10.1)

Status: decided 4 December 2026 (docs/deployments/pci-company.md, item 2). Built
on `karim/incident-notifications`.

## Why

A suspected compromise of card data starts clocks outside the organization.
The research file (`docs/specs/pci-dss-profile-research.md`, "Notification
duties") lists them:

- Visa: 3 calendar days from suspicion;
- Mastercard: 24 hours, usually through the acquirer;
- American Express: 72 hours;
- the acquirer: immediately;
- bank customers: as each contract says;
- a data protection authority: 72 hours (GDPR, Article 33).

An assessor asks for evidence that the incident-response plan was followed
(12.10.1.b): who was told, when, how, and with which reference. Today this is
kept in email.

## Decisions

1. **A log per incident** of the external notifications it requires. Each
   entry has:
   - a recipient type: `card_brand`, `acquirer`, `customer_bank`,
     `regulator`, `data_protection_authority` or `other`;
   - a name (for example "Visa", or a bank's name);
   - when it is due;
   - its status: `pending`, `sent` or `not_required` (with a reason);
   - once sent: when, by whom, how (`email`, `portal`, `phone`, `letter`,
     `other`), and the recipient's reference;
   - a note.
2. **The clock.** Each incident has one "suspected at" moment: when evidence
   was enough to raise a reasonable suspicion. It defaults to when the
   incident was reported, and can be changed. An entry is due at "suspected
   at" plus its hours. Changing the clock moves the due time of every entry
   not yet sent.
3. **Suggested entries.** When an infosec client's incident first becomes
   Critical (severity `death`) or a Major incident (sentinel), the log is
   started with the client's default entries. They are suggestions: each can
   be marked not required, with a reason. A healthcare client's log starts
   empty, but it can still be used.
4. **Per-client defaults** (Settings; `settings.manage` or `incidents.triage`, for the whole organization: the administrator or the security officer): up to 20 entries,
   each with a recipient type, a name and a number of hours. Until a client
   sets its own, these apply:

   | Name | Type | Hours |
   |---|---|---|
   | Acquirer | `acquirer` | 4 |
   | Visa | `card_brand` | 72 |
   | Mastercard | `card_brand` | 24 |
   | American Express | `card_brand` | 72 |
   | Data protection authority | `data_protection_authority` | 72 |

   The acquirer is to be told immediately: 4 hours is an outer limit, not a
   target (quality review 10, gap 4). Set each deadline from the acquirer
   agreement and the brands' current rules.

   Bank customers are added per incident, each with its contract's deadline.
5. **Who:**
   - **Read:** those who see the incident in full (not its reporter).
   - **Write:** those who may triage it (`incidents.triage` over its unit).
   - Another client's incident is 404.
6. **Reminders:** an entry still pending once its due time has passed gives
   `incident_notification_overdue`, once per entry and due time. It goes to
   the incident's assignee and to those who triage for the whole
   organization (the security officer). It is emailed at once.
7. **Card numbers:** names, notes, references and reasons go through the
   card-number guard like all free text (decision 10 of industry profiles).
8. **Audit:** every change is audited in the same transaction, without the
   note's text. The log is in the incident PDF (references and dates only)
   and in the full data export.

## API outline

| Route | Who |
|---|---|
| `GET /incidents/:id/notices` | sees it in full |
| `PUT /incidents/:id/notices/clock` `{ suspectedAt }` | triage |
| `POST /incidents/:id/notices` `{ recipientType, name, dueHours \| dueAt, note? }` | triage |
| `PATCH /incidents/:id/notices/:noticeId` `{ revision, name?, dueAt?, note?, sent?: { at, method, theirReference? }, notRequired?: { reason } }` | triage |
| `GET /settings/incident-notices`, `PUT` `{ defaults: [...] }` | settings.manage or incidents.triage, whole organization |
