/**
 * The text of the fintech demonstration client's PCI-critical documents
 * (seed-fintech-documents.ts): what a service provider's quality or
 * compliance manager would expect to read, concise. Invented throughout,
 * English only, no real company, bank, provider or person, and no card
 * number. Written as they stood when approved, before Trustline: nothing
 * here speaks of the incidents of the story.
 */

/** Each document's sections, by section key, for the company's name. */
export type Texts = (company: string) => Record<string, string>;

/** What the company is under PCI DSS, said once and used where a document needs it. */
const ROLE = (c: string) => `## Our PCI DSS role
${c} is a **service provider**. It runs card-linked loyalty programmes for its partner banks: each partner bank sends a daily file of its cardholders' card transactions, which we use to credit points. We receive, process and store primary account numbers (PANs) on the banks' behalf, and are assessed every year by a Qualified Security Assessor (QSA), who issues our report on compliance (ROC) and attestation of compliance (AOC) for service providers. We give the AOC to our acquirer and to each partner bank.

${c} is also a **merchant** for member top-ups on the redemption site. Card details for a top-up are typed into the payment processor's hosted payment fields: our systems receive only the processor's token and the result of the authorisation, never the card number. The payment page that loads those fields is in scope for requirements 6.4.3 and 11.6.1.`;

export const TEXTS: Record<string, Texts> = {
  // Information Security Policy
  '1': (c) => ({
    purpose: `This policy sets out how ${c} protects the account data entrusted to it by its partner banks and by the members of the loyalty programmes it runs, and how it meets PCI DSS v4.0.1. It heads the information security policy set: every other security policy, standard and procedure follows from it.`,
    scope: `## Who and what it covers
Everyone who works for ${c}, employees, contractors and temporary staff, and every system component in or connected to the cardholder data environment (CDE), as listed in the PCI inventory.

${ROLE(c)}`,
    definitions: `- **Account data**: cardholder data (PAN, cardholder name, expiry date, service code) and sensitive authentication data.
- **CDE**: the people, processes and technology that store, process or transmit account data, and anything with unrestricted connectivity to them.
- **Partner bank**: a bank whose loyalty programme we run under contract; our customer as a service provider.`,
    policy_statements: `## Principles
1. Account data is received, stored and kept only where the business needs it, in the CDE, and nowhere else.
2. Stored PANs are always unreadable (3.5.1). Sensitive authentication data is never stored after authorisation.
3. Access to account data and to CDE systems is given on need to know, to named individuals, with multi-factor authentication.
4. Every change to a CDE system goes through change management. Every script on a payment page is authorised and inventoried.
5. Security events are logged, reviewed and acted on. Suspected incidents are reported at once through Trustline.
6. Third-party service providers that can affect account data are assessed before they are engaged, and every year.

## The programme
The information security programme is run by the Information Security Officer under the PCI DSS Compliance Program Charter, approved by the executive team. Its controls are scheduled in the compliance calendar, its risks kept in the risk register, and its policies in the document library.

## Review and acknowledgement
This policy is reviewed at least once every 12 months and whenever the business, the threats or the CDE change (12.1.2). Every member of staff acknowledges it when they join and every 12 months (12.6.3).

## Exceptions
An exception is asked of the Information Security Officer in writing, with its risk, a compensating measure and an end date, and is approved by the executive sponsor. Exceptions are reviewed every quarter.`,
    responsibilities: `## Roles for each PCI DSS requirement
Roles for the activities of each of requirements 1 to 11 (x.1.2) and for information security as a whole (12.1.3) are:
- **Executive sponsor**: accountable for the programme and for protecting account data (12.4.1). Approves this policy.
- **Information Security Officer**: owns this policy and the programme (12.1.4). Requirements 3, 4 and 12.
- **PCI compliance manager**: scope, the annual assessment, the quarterly operational review (12.4.2), providers (12.8) and partner bank responsibilities (12.9).
- **Head of Engineering**: secure development and payment page scripts (requirement 6).
- **Head of Operations and IT**: network, configuration, malware protection, access and physical security (requirements 1, 2, 5, 7, 8 and 9).
- **Security operations lead**: logging, monitoring, vulnerability scanning and testing (requirements 10 and 11).
- **Managers**: see that their teams know and follow this policy.
- **Everyone**: protects account data, reports suspected incidents at once, and never sends or keeps card numbers outside the CDE.

Each role is written into the job description of the person who holds it and given in Trustline's roles; the holder accepts it in writing.`,
    references: `- PCI DSS v4.0.1, requirements 12.1, 12.4.1 and 12.6.3
- PCI DSS Compliance Program Charter
- Information Security Roles and Responsibilities
- Security Incident Response Plan`,
  }),

  // Account Data Protection, Retention and Disposal Policy
  '9': (c) => ({
    purpose: `How ${c} keeps account data to the minimum it needs, protects what it must keep, and disposes of it when it is no longer needed.`,
    scope: `All account data that partner banks send us in card transaction files, everywhere it is received, processed or stored; and any account data found outside the CDE, in support tickets or email for example.`,
    definitions: `- **PAN**: primary account number.
- **Keyed hash**: a hash of the PAN made with a secret key held in the key service, used to match transactions to members without reading the PAN (3.5.1.1).
- **Truncation**: showing at most the first six and last four digits.
- **Dispute window**: the 90 days in which a partner bank may ask us about a transaction.`,
    policy_statements: `## What we keep, and for how long (3.2.1)
- **Card transaction files from partner banks**: the file itself is deleted within 24 hours of a successful load.
- **The PAN, encrypted**: kept for the 90-day dispute window, then deleted by the nightly purge job.
- **The keyed hash of the PAN and its last four digits**: kept for the life of the member's account, to match transactions and to show members which card earned points.
- **Sensitive authentication data**: never received in the files and never stored. A file holding any is refused at intake and treated as an incident (3.3.1).

## Rendering the PAN unreadable (3.5.1)
- On arrival the intake service makes the keyed hash (HMAC-SHA-256, 3.5.1.1) and encrypts the PAN with AES-256-GCM, under a data-encryption key wrapped by a key-encrypting key held in the cloud key service's hardware security modules.
- Disk or volume encryption is never relied on alone to make the PAN unreadable (3.5.1.2).
- Truncated and hashed forms of the same PAN are never kept where they could be put together to rebuild it.

## Display (3.4.1)
Screens show at most the last four digits. Only the dispute team's role can see a full PAN, one transaction at a time, and every view is logged.

## Card numbers outside the CDE (12.10.7)
Card numbers are never sent or kept in email, chat, tickets, logs or documents. Whoever finds one reports it as an incident at once, and it is handled with the playbook for card numbers found outside the CDE. The support mailboxes, the ticket system, the log store and shared drives are scanned for card numbers every quarter.

## Disposal (3.2.1, 9.4.6, 9.4.7)
Account data is deleted by the purge job, or made unrecoverable by destroying its key. Electronic media leaving use are wiped or destroyed, and the certificate of destruction is kept by Operations.`,
    responsibilities: `- **Information Security Officer**: owns this policy and the retention schedule; confirms every quarter that the purge job ran (3.2.1).
- **Head of Engineering**: the intake service, the keyed hash and the encryption in code.
- **Head of Operations and IT**: storage, backups and the disposal of media.
- **Support managers**: see that support staff never copy card numbers into tickets, and remove any they find.`,
    references: `- PCI DSS v4.0.1, requirements 3.1 to 3.5, 9.4.6, 9.4.7 and 12.10.7
- Cryptography and Key Management Standard
- Playbook: card numbers found outside the cardholder data environment`,
  }),

  // Cryptography and Key Management Standard
  '10': (c) => ({
    purpose: `The cryptography ${c} uses to protect account data in storage and in transit, and how its keys are generated, distributed, stored, changed and retired.`,
    scope: `Every key and certificate that protects account data or authenticates a system in or connected to the CDE, as listed in the keys and certificates of the PCI inventory.`,
    definitions: `- **DEK**: data-encryption key, which encrypts PANs.
- **KEK**: key-encrypting key, which wraps DEKs and never leaves the key service's hardware security modules (HSMs).
- **Cryptoperiod**: how long a key may be used before it is replaced.
- **Key custodian**: a person given a key duty who has acknowledged it in writing (3.6.1.2, 3.7.9).`,
    responsibilities: `- **Information Security Officer**: owns this standard and approves every new algorithm or key type. Keeps the description of the cryptographic architecture (3.6.1.1).
- **Key custodians**: named in the PCI inventory, each for their keys; acknowledge their duties every year.
- **Head of Operations and IT**: the certificates of public endpoints and their renewal.`,
    equipment_and_forms: `- The cloud key service, with FIPS 140-validated HSMs, for KEKs.
- The PCI inventory in Trustline, which lists every key and certificate with its owner and end date (4.2.1.1, 12.3.3).
- The key custodian acknowledgement form.`,
    steps: `## Approved cryptography
- Stored PAN: AES-256-GCM. Matching: HMAC-SHA-256 with a key of its own (3.5.1.1).
- In transit over open, public networks: TLS 1.2 or 1.3 only, with forward secrecy; no CBC suites, no SSL, no early TLS (4.2.1). Partner banks' files arrive over mutually authenticated TLS.
- Certificates come from a trusted public CA for public endpoints and from the internal CA otherwise, and are checked for validity and revocation (4.2.1).

## Key lifecycle (3.6 and 3.7)
1. **Generate** keys in the key service only, never on a workstation (3.7.1).
2. **Distribute** keys only wrapped: nobody ever sees a KEK in clear (3.7.2).
3. **Store** DEKs only wrapped by the KEK, in the fewest places needed (3.6.1.2, 3.7.3).
4. **Change** DEKs every 12 months and KEKs every 24 months, or at once if compromise is suspected (3.7.4, 3.7.5).
5. **Split knowledge and dual control** for any manual key operation: two custodians, neither holding the whole key (3.7.6).
6. **Prevent substitution**: keys change only through the key service's audited interface, under the custodians' roles (3.7.7).
7. **Retire** keys at the end of their cryptoperiod; data under a retired key is encrypted again or destroyed.

## Certificates
Owners renew a certificate at least 30 days before it ends. The PCI inventory shows every certificate ending within 60 days, and its owner is reminded.

## Yearly review (12.3.3)
Every 12 months the Information Security Officer reviews the cipher suites and protocols in use against this standard and the inventory, and plans for any that are weakening.`,
    records: `- Keys and certificates in the PCI inventory, with their custodians and end dates.
- Key custodian acknowledgements.
- The yearly cryptography review in the compliance calendar.`,
    references: `- PCI DSS v4.0.1, requirements 3.6, 3.7, 4.2.1 and 12.3.3
- Account Data Protection, Retention and Disposal Policy`,
  }),

  // Security Incident Response Plan
  '18': (c) => ({
    purpose: `How ${c} responds to a suspected or confirmed security incident, above all one that may affect account data: contained quickly, evidence kept, and everyone who must be told told on time (12.10.1).`,
    scope: `Every suspected security incident at ${c}, in any system, and any incident at a service provider that may affect our account data. As a service provider, we also notify our partner banks of any incident that may affect their cardholders' data.`,
    definitions: `- **Security incident**: an event that threatens the confidentiality, integrity or availability of account data or of systems in scope.
- **Major incident**: a suspected account data compromise, or any incident the Information Security Officer declares one.
- **Incident response team**: the people named under Responsibilities, with an on-call responder around the clock (12.10.3).`,
    responsibilities: `- **Incident lead**: the Information Security Officer, or the security operations lead in their absence. Declares a major incident and leads the response.
- **Security operations**: triage, containment and evidence.
- **PCI compliance manager**: notices to the acquirer, the card brands and the partner banks, and the notice log in Trustline.
- **Legal**: notices to authorities and members, and the forensic investigator's engagement.
- **Head of Engineering, Head of Operations and IT**: technical containment and recovery.
- **Communications**: anything said outside the company, agreed by the incident lead.`,
    steps: `## 1. Report
Anyone who suspects an incident reports it in Trustline at once, or by phone to the on-call responder out of hours. Alerts from the payment page tamper detection, the log monitoring service and file integrity monitoring are responded to under this plan (12.10.5).

## 2. Triage and declare
The incident lead triages within one hour: severity, whether account data may be affected, and whether it is a major incident. A suspected account data compromise starts its playbook.

## 3. Contain, and keep evidence
Contain without destroying evidence: isolate, do not power off; take images and logs; record every action, with its time, in the incident.

## 4. Notify
For a suspected account data compromise, from the time of suspicion:
- **Acquirer**: within 4 hours, by phone, confirmed in writing.
- **Card brands**: through the acquirer, within each brand's deadline.
- **Partner banks**: within the deadline of each one's contract.
- **Forensic investigator**: engaged through the acquirer when the brands ask.
- **Authorities and members**: as Legal advises, under the law that applies.
Every notice is recorded in the incident's notice log with its time, method and reference.

## 5. Recover
Restore from known-good sources, with the fix in place, once the incident lead agrees.

## 6. Learn
Every major incident is investigated for its root causes, with actions, and this plan is reviewed after it (12.10.6).`,
    records: `- The incident in Trustline, its notice log and its investigation.
- The yearly test of this plan (12.10.2): last a tabletop exercise on a changed payment page script.
- The yearly training of the incident response team (12.10.4).`,
    exceptions_and_escalation: `If the incident lead cannot be reached within 30 minutes, the security operations lead acts as lead and tells the executive sponsor.`,
    references: `- PCI DSS v4.0.1, requirement 12.10
- Playbooks 18a to 18h
- Partner bank contracts, schedule of notification deadlines`,
  }),

  // Playbook: suspected account data compromise
  '18a': () => ({
    purpose: `The first hours of a suspected account data compromise: what to do, in order, so that nothing is missed.`,
    scope: `Any sign that account data may have been read, changed or taken: an alert on a payment page script, card data found where it should not be, a provider's breach, or a report from a bank or a card brand.`,
    responsibilities: `The incident lead runs the playbook. The PCI compliance manager keeps the notice log.`,
    steps: `1. Open a major incident in Trustline and record the time of suspicion: every notice deadline counts from it.
2. Call the on-call responder and the incident lead; meet within one hour.
3. Contain: take the affected script, page or service out of use (switch off top-ups if the payment page is affected). Do not power off or rebuild servers: isolate them.
4. Keep evidence: snapshot the affected systems, export the logs of the last 30 days, and record who holds each copy.
5. Call the acquirer within 4 hours of suspicion, and confirm in writing.
6. Report to the card brands through the acquirer's portal the same day.
7. Notify each affected partner bank within its contract's deadline.
8. Engage the forensic investigator the acquirer names, if asked; give them the evidence, not production access.
9. Tell no member and no journalist until Legal and the incident lead agree.
10. Open the investigation, and keep the incident's timeline in it.`,
    records: `The incident, its notice log, the evidence register and the investigation, in Trustline.`,
    references: `Security Incident Response Plan, section 4`,
  }),

  // Playbook: card numbers found outside the cardholder data environment
  '18b': () => ({
    purpose: `What to do when a card number is found outside the cardholder data environment (12.10.7).`,
    scope: `Any full or partial PAN found in email, chat, support tickets, logs, documents, shared drives, or any system outside the CDE.`,
    responsibilities: `Whoever finds it reports it. The Information Security Officer leads. The owner of the system where it was found removes it.`,
    steps: `1. Do not copy, forward or capture it. Report it in Trustline as an incident, in the category for card data outside the CDE.
2. The system owner removes it, from the trash, editable backups and copies in other tickets too, and records how.
3. Find how it got there and whether it is elsewhere: run a data discovery scan of the system and of anything it feeds.
4. If a member sent it, tell them not to send card details, without repeating the number.
5. If one of our systems or a provider put it there, treat it as a possible account data compromise and follow playbook 18a.
6. Fix the cause (masking at intake, a log filter, a form change) and record it as an action.`,
    records: `The incident and its actions in Trustline; the discovery scan's result.`,
    references: `PCI DSS v4.0.1, requirements 3.2.1 and 12.10.7; Account Data Protection, Retention and Disposal Policy`,
  }),

  // Access Control and Identity Management Policy
  '14': (c) => ({
    purpose: `How access to ${c}'s systems in scope is granted, authenticated, reviewed and removed, so that only the right people reach account data.`,
    scope: `Every user, administrator, application and system account on system components in or connected to the CDE, providers' accounts included.`,
    definitions: `- **Privileged account**: an account that can change a system's configuration or security, or read account data in bulk.
- **Application or system account**: an account used by software, not by a person.`,
    policy_statements: `## Need to know (7.2)
- Access is given by role, at the least privilege the job needs (7.2.1, 7.2.2), approved by the system owner and the person's manager (7.2.3).
- User access to the CDE is reviewed every six months (7.2.4). Application and system accounts are reviewed at the frequency of their targeted risk analysis, TRA-02 (7.2.5, 7.2.5.1).
- Account data in databases is reached through applications only, except by named database administrators (7.2.6).

## Identities (8.2)
- Every person has an account of their own (8.2.1). Shared or group accounts are not used, except where a system allows no other way, under a documented exception with a named owner and an individual sign-in before each use (8.2.2).
- Accounts of people who leave are disabled the same day (8.2.5); accounts unused for 90 days are disabled (8.2.6); providers' remote access accounts are enabled only when needed, and watched while in use (8.2.7).

## Authentication (8.3 to 8.6)
- Passwords have at least 12 characters and are changed when compromise is suspected (8.3.6, 8.3.9).
- Multi-factor authentication for all access into the CDE and all remote network access (8.4.1, 8.4.2, 8.4.3), not open to replay and not bypassable (8.5.1).
- Application and system accounts cannot sign in interactively except by exception; their passwords are never written in code, and are changed as TRA-04 sets (8.6.1, 8.6.2, 8.6.3).`,
    responsibilities: `- **Head of Operations and IT**: owns this policy; the identity provider and the bastion hosts.
- **System owners**: approve access to their systems and take part in each review.
- **Managers**: ask for a leaver's access to end on their last day.
- **Information Security Officer**: runs the six-monthly access review.`,
    references: `- PCI DSS v4.0.1, requirements 7 and 8
- Risk Management and Targeted Risk Analysis Procedure (TRA-02, TRA-04)`,
  }),

  // Vulnerability and Patch Management Procedure
  '13': (c) => ({
    purpose: `How ${c} finds, ranks and fixes vulnerabilities in its systems and software.`,
    scope: `Every system component in or connected to the CDE, the redemption site's payment page, and the software we write or use.`,
    definitions: `- **Critical, high**: as ranked in step 2.
- **ASV**: Approved Scanning Vendor.`,
    responsibilities: `- **Security operations lead**: owns this procedure, runs the scans and signs off each quarter's.
- **System owners**: fix findings on their systems within the deadlines.
- **Head of Engineering**: the inventory of bespoke and third-party software components (6.3.2).`,
    equipment_and_forms: `The authenticated internal scanner; the ASV's portal; the software component inventory made with each application's build.`,
    steps: `## 1. Learn of new vulnerabilities (6.3.1)
Security operations read vendor advisories, the national vulnerability database and industry sources every working day, and rank each new vulnerability.

## 2. Rank
Critical: exploitable remotely in a system in scope, or scored 9.0 or more. High: scored 7.0 to 8.9, or critical on a system connected to the CDE. Others: medium and low.

## 3. Fix
- Critical security patches within one month of release (6.3.3). High ones within the same month: our own rule.
- Others within the time set by targeted risk analysis TRA-05 (11.3.1.1).
- Bespoke and third-party software components are inventoried with every build (6.3.2) and checked against the same sources.

## 4. Scan (11.3)
- Internal authenticated scans every quarter and after significant changes; high and critical findings rescanned until resolved (11.3.1, 11.3.1.1, 11.3.1.2, 11.3.1.3).
- External scans by the ASV every quarter and after significant changes, until a passing scan (11.3.2, 11.3.2.1).
- The quarterly sign-off in the compliance calendar records both, with the reports as evidence.

## 5. Report
Open critical and high findings are reported to the Information Security Officer every week.`,
    records: `Scan reports, the quarterly sign-off in the compliance calendar, and the remediation tickets.`,
    exceptions_and_escalation: `A finding that cannot be fixed on time needs a documented exception with a compensating measure, approved by the Information Security Officer.`,
    references: `PCI DSS v4.0.1, requirements 6.3.1 to 6.3.3 and 11.3`,
  }),

  // Third-Party Service Provider Management Procedure
  '20': (c) => ({
    purpose: `How ${c} chooses, contracts, monitors and ends third-party service providers (TPSPs) with which account data is shared, or that could affect its security (12.8).`,
    scope: `Every provider that stores, processes or transmits account data for us, or could affect its security: hosting, payments, security services, software, scripts and content delivered to our payment pages, and support tools.`,
    responsibilities: `- **PCI compliance manager**: owns this procedure and the provider register.
- **Provider owner**: the manager who uses the provider; keeps its entry current.
- **Procurement and Legal**: the contract and its written acknowledgement.`,
    steps: `1. **Register** every provider in Trustline's provider register before it is used, with its services and whether it handles or could affect account data (12.8.1).
2. **Due diligence** before engagement: a security questionnaire, its PCI DSS attestation of compliance (AOC) or its inclusion in our own assessment, and references (12.8.3).
3. **Written acknowledgement** in the contract that the provider is responsible for the security of the account data it handles or could affect (12.8.2).
4. **Responsibility matrix**: for each PCI DSS requirement, whether the provider, we, or both are responsible (12.8.5).
5. **Yearly review** of each provider's compliance: a current AOC, or its controls tested in our own assessment (12.8.4). An AOC that has run out is chased every month, and escalated to the Information Security Officer after 60 days.
6. **Scripts and content on payment pages** from any third party make it a provider under this procedure; the scripts are also authorised and inventoried in the payment page script review (6.4.3).
7. **End**: access removed, data returned or destroyed, and the end recorded.`,
    records: `The provider register in Trustline, with its due diligence, agreements, matrices and reviews.`,
    references: `PCI DSS v4.0.1, requirements 12.8.1 to 12.8.5 and 6.4.3`,
  }),

  // Secure Software Development Lifecycle and Change Management Policy
  '12': (c) => ({
    purpose: `How ${c} builds and changes software and systems securely, so that changes to the CDE and to payment pages are authorised, tested and traceable.`,
    scope: `All software we write, all third-party software and scripts used in systems in scope, and every change to a system component in or connected to the CDE, the redemption site's payment page included.`,
    definitions: `- **Bespoke software**: software we write.
- **Significant change**: a new system, a network change, or a change to authentication or to how account data is handled.`,
    policy_statements: `## Secure development (6.2)
- Software is written to secure coding standards, against the common attack types (6.2.1, 6.2.4); developers are trained every year (6.2.2).
- Every change to bespoke code is reviewed before release by someone other than its author, approved by management, with security checks in the pipeline (6.2.3, 6.2.3.1).
- Bespoke and third-party software components are inventoried with every build (6.3.2).

## Public-facing web applications (6.4)
- The redemption site is protected by a web application firewall that detects and blocks attacks (6.4.1, 6.4.2).
- Every script on a payment page is authorised, its integrity is checked, and it is listed with its business reason (6.4.3). A third party's script is not loaded from its servers unless its integrity can be confirmed.

## Change management (6.5)
- Every change to a system in scope has a change record with its reason, its security impact, its approval, its tests and its way back (6.5.1).
- After a significant change, the PCI DSS requirements it touches are confirmed in place (6.5.2).
- Production and test are separated; test data never holds live PANs; test accounts and data are removed before release (6.5.3 to 6.5.6).`,
    responsibilities: `- **Head of Engineering**: owns this policy; the pipeline, code review and the script inventory.
- **Head of Operations and IT**: infrastructure changes.
- **Change approvers**: named in the change procedure.`,
    references: `PCI DSS v4.0.1, requirements 6.1 to 6.5`,
  }),

  // Customer PCI Responsibilities and Information Requests Procedure
  '21': (c) => ({
    purpose: `How ${c}, as a PCI DSS service provider, tells its partner banks what it is responsible for, and supports their own compliance (12.9.1, 12.9.2).`,
    scope: `Every partner bank whose cardholders' data we receive, process or store, and every request from one about our PCI DSS compliance.

${ROLE(c)}`,
    definitions: `- **AOC**: our attestation of compliance for service providers, signed with our QSA after each annual assessment.
- **Responsibility matrix**: the table, by PCI DSS requirement, of what we are responsible for, what the bank is, and what is shared.`,
    responsibilities: `- **PCI compliance manager**: owns this procedure; sends the AOC and the matrix, and answers requests.
- **Account managers**: pass every compliance request from a bank to the PCI compliance manager.
- **Legal**: the written acknowledgement in each contract.`,
    steps: `## Written acknowledgement (12.9.1)
Every partner bank contract holds our acknowledgement that we are responsible for the security of the account data we receive, process or store on the bank's behalf, with the responsibility matrix as a schedule. No contract is signed without them.

## Our responsibility matrix, in short
- **Ours**: requirements 1 to 12 for the card transaction intake service, the card-linked data store and everything connected to them; telling the bank of any incident that may affect its cardholders' data.
- **The bank's**: the security of its files until they reach our file transfer gateway.
- **Shared**: the mutually authenticated TLS link (4.2.1): we keep our side, the bank keeps its own.

## After each annual assessment (12.9.2)
1. Within 10 working days of the AOC being signed, send it with the current matrix to the acquirer and to each partner bank, and record each sending.
2. Say which requirements, if any, are not in place, and when they will be.

## Requests
Answer a partner bank's request about our compliance or the matrix within 10 working days.`,
    records: `Each sending of the AOC and the matrix, and each request and answer, recorded in the yearly check of partner bank responsibilities in the compliance calendar.`,
    references: `PCI DSS v4.0.1, requirements 12.9.1 and 12.9.2; partner bank contracts, PCI DSS schedule`,
  }),

  // Risk Management and Targeted Risk Analysis Procedure, with the targeted risk analyses in force
  '5': (c) => ({
    purpose: `How ${c} assesses risk across the business, and writes a targeted risk analysis (TRA) for each PCI DSS requirement whose frequency it sets itself (12.3.1).`,
    scope: `The risk register in Trustline, and every PCI DSS requirement that leaves the frequency of an activity to the entity.`,
    responsibilities: `- **PCI compliance manager**: owns this procedure and the TRAs.
- **Requirement owners**: propose each frequency, with their reasons.
- **Information Security Officer**: approves each TRA.`,
    steps: `## Writing a TRA (12.3.1)
Each TRA records the assets protected, the threats, what makes each threat more or less likely, the frequency chosen and why it is enough, and who approved it and when. Each is reviewed at least every 12 months, and when the threats or the systems change.

## TRAs in force
- **TRA-01, 5.3.2.1**, periodic malware scans of servers: a full scan weekly, with real-time scanning; servers in the CDE are containers rebuilt at each release.
- **TRA-02, 7.2.5.1**, review of application and system accounts: every six months, and at each change to a service's permissions.
- **TRA-03, 11.6.1**, change and tamper detection on the payment page: weekly.
- **TRA-04, 8.6.3**, passwords of application and system accounts: every 12 months, and at once if compromise is suspected; held in the secrets manager, never in code.
- **TRA-05, 11.3.1.1**, vulnerabilities other than high and critical: fixed within 90 days.
- **TRA-06, 10.4.2.1**, review of the logs of other system components: weekly, by the managed security service.
- **TRA-07, 12.10.4.1**, training of the incident response team: every 12 months, and after each major incident.

## The risk register
The register is reviewed every quarter; risks above the appetite are treated with actions in Trustline.`,
    records: `The TRAs above with their approvals, and the yearly TRA review in the compliance calendar.`,
    references: `PCI DSS v4.0.1, requirements 12.3.1 and 12.3.2`,
  }),

  // Acceptable Use of End-User Technologies
  '4': (c) => ({
    purpose: `What everyone at ${c} may and may not do with the company's devices, accounts and services, so that account data and the systems that hold it stay safe (12.2.1).`,
    scope: `Everyone who works for ${c}, employees, contractors and temporary staff, and every end-user technology they use for work: laptops, phones, tablets, removable media, email, chat, internet access, remote access and online tools.`,
    policy_statements: `## Approval (12.2.1)
- Devices and services are used for company work only once they are on the approved list, kept by Operations and IT. Each use not on the list is approved in writing by the Head of Operations and IT.
- Only software on the approved list is installed.

## Everyday use
- Each person uses their own account and never shares a password or a one-time code.
- Screens are locked when left. Devices are encrypted, kept up to date and never left unattended in public.
- Company data is not moved to personal accounts, personal storage devices or online tools that are not approved, public AI assistants among them.
- Remote work goes through the company VPN with multi-factor authentication.

## Account data
- Card numbers are never typed, sent, pasted, photographed or kept in email, chat, tickets, documents or notes.
- Account data is not copied to a local disk or removable media when it is reached remotely (3.4.2).

## Reporting
Lost devices, suspicious messages and mistakes are reported in Trustline at once. Nobody is penalised for reporting an honest mistake.

## Use is monitored
Company systems are logged and watched for security, within the law. A breach of this policy may lead to disciplinary action.

## Signing
Everyone signs this policy when they join and every 12 months, with the awareness training (12.6.3, 12.6.3.2).`,
    responsibilities: `- **Information Security Officer**: owns this policy.
- **Head of Operations and IT**: the approved list of devices, services and software.
- **HR**: the signature of everyone who joins, and the yearly round.
- **Everyone**: follows it.`,
    references: `PCI DSS v4.0.1, requirements 12.2.1, 12.6.3.2 and 3.4.2; Information Security Policy`,
  }),

  // Security Awareness and Training Program
  '22': (c) => ({
    purpose: `How ${c} makes sure that everyone knows the security policy and their part in protecting account data (12.6.1).`,
    scope: `Everyone who works for ${c}, contractors and temporary staff included.`,
    policy_statements: `## Who takes what, and when
- **Everyone, at hire and every 12 months**: Security awareness, and Phishing and social engineering (12.6.3, 12.6.3.1). The awareness course covers acceptable use (12.6.3.2).
- **Developers, every 12 months**: Secure coding and software security (6.2.2).
- **People managers, every 12 months**: Manager responsibilities.
- **The incident response team, at the frequency of TRA-07**: roles and tabletop exercise (12.10.4).

New staff take the courses for everyone before they work with account data.

## How awareness is kept up
Training is not the only message: practice phishing emails every quarter, posters, and a note after each incident worth learning from. Whoever is caught by a phishing message takes that course again.

## Signing
Everyone signs that they have taken and understood each course, and once a year that they have read the Information Security Policy and the Acceptable Use policy.

## Yearly review (12.6.2)
The programme is reviewed every 12 months, and updated for new threats.`,
    responsibilities: `- **Information Security Officer**: the content of the courses and the yearly review.
- **HR**: the yearly round, the staff list and the signed records.
- **Managers**: give their teams the time, and follow up what is overdue.`,
    references: `PCI DSS v4.0.1, requirements 12.6.1 to 12.6.3.2, 6.2.2 and 12.10.4`,
  }),

  // Personnel Screening Procedure
  '23': (c) => ({
    purpose: `How ${c} screens people before they are given access to the cardholder data environment, to lower the risk from inside (12.7.1).`,
    scope: `Everyone who will have access to the CDE, before they are hired or moved to such a role: employees, contractors and temporary staff.`,
    responsibilities: `- **HR**: owns this procedure, orders the screening and keeps its results.
- **Hiring manager**: asks for no access before HR has recorded the result.
- **Information Security Officer**: decides with HR when a result needs a decision.`,
    steps: `1. Tell the candidate what is checked and why, and obtain their consent where the law asks for it.
2. Check, within the limits of local law: identity, work history, two references, and criminal record.
3. Record the result and its date in the screening register: cleared, or to be decided. The reports stay with HR and are not attached elsewhere.
4. For a result to be decided, HR and the Information Security Officer decide together, and record the reason.
5. Give access to the CDE only once the result is recorded as cleared.
6. Every six months, compare a sample of staff with the register, every recent hire among them.`,
    records: `The screening register, and the six-monthly check in the compliance calendar.`,
    references: `PCI DSS v4.0.1, requirement 12.7.1; Access Control and Identity Management Policy`,
  }),

  // Logging, Monitoring and Log Review Procedure
  '16': (c) => ({
    purpose: `How ${c} records what happens in its systems in scope, reviews it, and responds when a security control stops working.`,
    scope: `Every system component in or connected to the CDE, and the critical security controls: network security controls, intrusion detection, file integrity monitoring, anti-malware, access controls, logging, segmentation, and the tools that review logs and code.`,
    responsibilities: `- **Security operations lead**: owns this procedure.
- **Managed security service**: watches alerts around the clock and does the daily review.
- **Head of Operations and IT**: log forwarding, time synchronisation and retention.`,
    steps: `## 1. Record (10.2)
Every system in scope logs access to account data, administrator actions, failed sign-ins, changes to accounts, and the start and stop of logging. Logs are sent at once to the central log store, where they cannot be changed (10.3).

## 2. Review (10.4)
- Every day, with automated tools: security events, systems that hold account data, critical systems and security servers (10.4.1, 10.4.1.1).
- Every week: all other systems, as TRA-06 sets (10.4.2, 10.4.2.1).
- Exceptions are followed up and recorded (10.4.3).

## 3. Keep (10.5)
Logs are kept for 12 months, the last three months ready to search (10.5.1).

## 4. When a critical control fails (10.7)
1. Detect and alert at once (10.7.2).
2. Restore the control, and record how long it was down and why.
3. Check whether anything happened while it was down.
4. Fix the cause, so that it does not happen again (10.7.3).`,
    records: `The daily review record, the exceptions and their follow-up, and the monthly check in the compliance calendar.`,
    references: `PCI DSS v4.0.1, requirement 10; TRA-06`,
  }),
};
