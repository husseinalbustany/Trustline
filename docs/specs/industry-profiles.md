# Industry profiles: healthcare and information security (PCI DSS)

Status: decided 3 December 2026 for the owner's own company (a fintech under
PCI DSS). Built in stages; see "Order of work".

## Why

Trustline was built for hospitals. Most of it is already sector-neutral
(documents, approvals, acknowledgement, actions, risk engine, training,
committees, audit trail, external reviewer). The hospital model sits in five
places: the harm scale, sentinel events, the medical-decision AI option, the
accreditation standard and the default content. A per-client **industry
profile** chooses those, so one codebase serves both.

## Decisions

1. **The profile is per client:** `tenants.industry_profile`, values
   `healthcare` (today's behaviour, the default for existing clients) and
   `infosec` ("Information security (PCI DSS)"). Set by the platform admin when
   creating the client; changing it later is allowed only before the client
   has incidents (it changes the meaning of figures).
2. **Severity stays one internal scale** (the five existing values), with
   profile labels and help texts:

   | Internal | Healthcare | Information security |
   |---|---|---|
   | none | No harm | No impact |
   | mild | Mild | Low |
   | moderate | Moderate | Medium |
   | severe | Severe | High |
   | death | Death | Critical |

   Infosec help texts describe impact on confidentiality, integrity and
   availability, customers and cardholder data. The public form's three
   answers become "No impact / Some impact / Serious impact or data exposed".
3. **Sentinel events** are called **Major incidents** in the infosec profile
   (for example a suspected cardholder-data compromise). The mechanism is
   unchanged: flag, root-cause investigation required before closure, second
   signature, alerts to leadership. Investigation deadline: healthcare 45 days
   (cap 45, Joint Commission); infosec default 30 days, cap 90.
4. **Second-signature levels** are profile values: healthcare = death or
   sentinel (today); infosec = critical or major incident.
5. **Standards:** the accreditation field becomes optional and gains
   `PCI_DSS_4` and `ISO_27001` beside `JCI` and `CBAHI`; still informational.
6. **Role names:** in the infosec profile "Quality officer" is created as
   "Information security officer" (same code and permissions); "Approving
   authority" stays.
7. **The medical-decision AI option** is hidden and off for infosec clients.
8. **Default content per profile** at client creation: incident categories,
   risk impact domains and categories, fishbone starting categories,
   investigation limits, measures' help texts. Infosec content comes from
   `docs/specs/pci-dss-profile-research.md`.
9. **Wording overrides:** the base dictionaries stay as they are; a profile
   adds an override file per language
   (`apps/web/src/i18n/dictionaries/profiles/infosec/{en,ar,fr}.json`) holding
   only the keys that change, merged over the base. The three override files
   have identical keys. API wording (emails, audit, PDFs, packs) follows the
   same pattern.
10. **No cardholder data in Trustline:** in the infosec profile, report and
    comment forms warn "Never enter card numbers or other cardholder data",
    and a server check refuses text that looks like a full card number
    (Luhn-valid 13–19 digits), saying so.

## Order of work

1. Profile field, platform form, provisioning by profile, labels and
   overrides (this stage).
2. Infosec default content from the PCI research.
3. Gaps PCI needs that Trustline lacks (third-party service provider
   register, incident-response plan test record, evidence attachments) —
   planned separately once the research lists them.
