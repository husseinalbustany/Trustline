# PCI DSS profile: research for a payment-card service provider

Status: research only, no decisions taken. Written 3 December 2026 for a
prospective client type: a technology company of about 50 to 300 staff that
runs loyalty programmes for large companies and banks, handles or can affect
payment-card data on their behalf, and is therefore most likely assessed as a
**service provider** under PCI DSS. The question is whether Trustline's
existing modules (Policies & procedures, Incidents with investigations and
corrective actions, Risk management, Training, Committees, Reports/measures,
the tamper-evident audit trail and external-reviewer access) can hold the
governance evidence such a company needs, and what is missing.

This is not legal advice and not a substitute for the client's Qualified
Security Assessor (QSA). Requirement wording below is paraphrased or quoted
from PCI DSS v4.0.1 (June 2024) [S1]; where a card brand's own rule is
quoted, the brand's current document is named. Card-brand rules change more
often than the standard and are binding through the client's contracts with
its acquirers and bank customers, so they must be re-checked with the client.

Sources are numbered [S1] to [S16] and listed at the end.

## 0. Facts that shape everything below

- **PCI DSS v4.0.1 is the only active version.** It was published in June
  2024 as a limited revision of v4.0 with no new or deleted requirements
  [S2]; v4.0 was retired on 31 December 2024 [S2]. The requirements that
  were "best practice until 31 March 2025" (for example 12.3.1, 12.5.2.1,
  12.6.3.1, 12.10.7) are now mandatory in every assessment [S1]. The PCI
  Security Standards Council ran a request for comments on v4.0.1 from June
  to July 2026 as the first step towards a next version; no successor or
  date has been announced [S3]. Recheck before configuring.
- **"Additional requirement for service providers only"** applies to this
  client: 12.4.1, 12.4.2, 12.4.2.1, 12.5.2.1, 12.5.3, 12.9.1, 12.9.2 and
  11.4.6 (segmentation testing every six months) [S1].
- **Service provider level.** Both Visa and Mastercard place a service
  provider at Level 1 above roughly 300,000 transactions or accounts a year,
  which means an annual Report on Compliance by a QSA rather than a
  self-assessment [S4][S5]. A loyalty provider serving large banks should
  expect Level 1 treatment, or to be asked by its bank customers for a QSA
  report and Attestation of Compliance (AOC) whatever its level.
- **PCI DSS asks for evidence, not a tool.** The assessor's testing
  procedures are "examine documentation", "examine records", "interview
  personnel" and "observe" [S1]. Trustline's value is that the documents,
  acknowledgements, training records, risk analyses, incident records and
  sign-offs are in one place, signed, dated and audit-trailed, and an
  assessor can read them through a time-boxed external-reviewer account.

## 1. Requirement-to-module mapping

Legend for the **Trustline module** column: **POL** Policies & procedures
(versioned documents, approval routes with e-signature, audience
acknowledgement, periodic review); **INC** Incidents (reporting, triage
deadlines, severity, closure sign-off); **INV** Investigations (5 Whys,
fishbone) and **ACT** corrective actions with effectiveness checks; **RSK**
Risk management (register, 5x5 matrix, controls, reviews, signed risk
acceptance, escalation); **TRN** Training (catalogue, assignment by job role,
sessions with signed attendance, quizzes, certificates, expiry and renewal);
**COM** Committees (meetings, signed minutes, actions); **REP**
Reports/measures; **AUD** audit trail; **EXT** external reviewer.

"Gap" means Trustline cannot hold the evidence today, or can only hold it as
free text or a reference (Trustline stores evidence **by reference, not as
files**: actions and investigation notes have an `evidenceReference` text
field, `apps/api/src/database/schema.ts`).

### 1.1 Policies and roles in Requirements 1 to 11 (x.1.1 and x.1.2)

Every one of Requirements 1 to 11 opens with the same two items [S1]:

| Req | What it requires | Trustline module | What a QSA asks to see | Frequency | Gap |
|---|---|---|---|---|---|
| 1.1.1, 2.1.1, 3.1.1 … 11.1.1 | "All security policies and operational procedures that are identified in Requirement *n* are: Documented. Kept up to date. In use. Known to all affected parties." | **POL**: one procedure document per requirement area (list in section 2.1), audience = the job roles that perform it, acknowledgement required. | Testing procedure: "Examine documentation and interview personnel" to verify the four elements [S1]. In practice: current approved version, version history showing it is maintained, acknowledgement list for the affected roles, and staff who can describe it. | The standard sets no fixed cycle here; annual review aligned with 12.1.2, plus on significant change, is the norm. | No field to tag a document with the PCI requirement(s) it satisfies, so no "coverage" report (which of 1–12 have an approved procedure). |
| 1.1.2, 2.1.2 … 11.1.2 | "Roles and responsibilities for performing activities in Requirement *n* are documented, assigned, and understood." | **POL** (a roles section, or a single RACI document, see 2.1) + Trustline **job roles** for the people who hold them. | "Examine documentation to verify that descriptions of roles and responsibilities … are documented and assigned"; "interview personnel with responsibility … to verify that roles and responsibilities are assigned as documented and are understood" [S1]. | Annual and on organisational change (12.5.3 for service providers). | A RACI is only text in a document; no structured matrix linking a requirement to a named role and person. |

### 1.2 Specific technical requirements that produce governance evidence

| Req | What it requires | Trustline module | What a QSA asks to see | Frequency | Gap |
|---|---|---|---|---|---|
| 5.4.1 / 12.6.3.1 | Technical anti-phishing controls (5.4.1) and phishing training (12.6.3.1) are "two separate and distinct requirements, and one is not met by implementing controls required by the other" [S1]. | **TRN** for the training; 5.4.1 is evidenced in the email-security tooling. | Training content and records (see 12.6.3.1). | — | — |
| 6.2.2 | Software development personnel working on bespoke and custom software are trained at least once every 12 months on software security relevant to their job and languages, secure design and secure coding, and how to use any security testing tools [S1]. | **TRN**: course assigned to the developer job role, 12-month expiry, quiz. | Training records for every developer; course content matching the languages used. | At least every 12 months (and at hire is good practice). | None; course content itself comes from outside. |
| 7.2.4 | All user accounts and access privileges, including third-party/vendor accounts, reviewed at least once every six months, with management acknowledging access remains appropriate [S1]. | Evidence lives in the identity system. Trustline can hold the **signed acknowledgement** as a COM agenda item or ACT. | Review records and management sign-off. | Every 6 months. | No recurring "attestation" object; no file attachment for the review export. |
| 8.6.3, 5.2.3.1, 5.3.2.1, 7.2.5.1, 9.5.1.2.1, 10.4.2.1, 11.3.1.1, 11.6.1, 12.10.4.1 | Each sets a frequency "defined in the entity's targeted risk analysis, which is performed according to all elements specified in Requirement 12.3.1" [S1]. | **RSK** (one targeted-risk-analysis record per requirement, see 12.3.1). | The documented analysis per requirement and evidence the activity runs at that frequency. | Each analysis reviewed every 12 months (12.3.1). | See 12.3.1. |
| 10.4.1 | Daily review of security-event logs and of logs of systems that handle account data, critical systems and security systems [S1]. | Done in the SIEM / log tooling. Trustline holds the procedure (**POL**) and the quarterly check that it happened (12.4.2). | Log-review records from the tool; interviews. | Daily. | Not a Trustline function; Trustline should not try to hold logs. |
| 10.4.3 | Exceptions and anomalies found in log review are addressed [S1]. | **INC** (category "Security alert / anomaly"), **INV**, **ACT**. | Records showing exceptions were investigated and closed. | As they occur. | No integration from SIEM into INC; entry is manual. |
| 10.7.2, 10.7.3 | Failures of critical security control systems (network security controls, IDS/IPS, change detection, anti-malware, physical and logical access controls, audit logging, segmentation, log review mechanisms, automated security testing tools) are detected and responded to promptly, including documenting the **duration (date and time from start to end)**, the cause, remediation, any security issues during the failure, and controls to prevent recurrence [S1]. | **INC** (category "Critical security control failure"), **INV** for the cause, **ACT** for the preventive control with an effectiveness check. | Incident records showing each element, in particular start and end time of the failure. | As they occur. | Incidents have an "occurred at" time but no structured **failure start / failure end / duration** fields. |
| 11.3.1, 11.3.2 | Internal and external vulnerability scans at least every three months, external scans by an Approved Scanning Vendor; high-risk and critical findings resolved and rescanned [S1]. | Scan reports live in the scanner/ASV portal. Trustline: **ACT** per finding that misses its deadline, **RSK** for accepted exceptions, **COM** quarterly review. | Four quarterly passing ASV scans; internal scan reports and rescans. | Quarterly and after significant change (11.3.1.3, 11.3.2.1). | No file attachments: the ASV reports cannot be stored, only referenced. |
| 11.4.1 – 11.4.6 | Penetration-testing methodology; internal and external tests at least every 12 months and after significant change; exploitable findings corrected and retested; **service providers** test segmentation controls at least every six months [S1]. | Methodology in **POL**; findings to **ACT** (linked to **RSK**); reports referenced. | Methodology, reports, retest evidence. | 12 months; 6 months for segmentation (service providers). | Same: no attachments; no "finding" object with retest status other than ACT. |

### 1.3 Requirement 12: support information security with organisational policies and programmes

| Req | What it requires [S1] | Trustline module | What a QSA asks to see [S1] | Frequency | Gap |
|---|---|---|---|---|---|
| 12.1.1 | An overall information security policy is established, published, maintained, and disseminated to all relevant personnel and to relevant vendors and business partners. | **POL**: "Information Security Policy", audience all staff. | The policy; interviews to confirm it is managed as required. | Continuous. | Dissemination to **vendors and business partners**: Trustline audiences are internal staff; external parties cannot acknowledge. |
| 12.1.2 | The policy is reviewed at least once every 12 months and updated as needed. | **POL** periodic review (12-month cycle). | Review records. | 12 months. | — |
| 12.1.3 | The policy clearly defines security roles and responsibilities for all personnel, and **all personnel are aware of and acknowledge** their responsibilities. | **POL** acknowledgement by all staff. | "Examine documented evidence to verify personnel acknowledge their information security responsibilities." | At hire and annually (with 12.6.3). | — |
| 12.1.4 | Responsibility for information security formally assigned to a CISO or other security-knowledgeable member of executive management. | **POL** (named in the policy, approval route signed by that executive). | The policy naming the role. | On change. | — |
| 12.2.1 | Acceptable use policies for end-user technologies: explicit approval by authorised parties, acceptable uses, list of approved hardware and software. | **POL**. | The policy and the approved-products list. | Annual. | The approved-products list is better held as an inventory than prose (see 12.5.1). |
| **12.3.1** | For each requirement that calls for a **targeted risk analysis**, the analysis is documented and includes: the assets protected; the threats; factors affecting likelihood and impact; the resulting analysis with justification for the chosen frequency or process; review at least every 12 months; updated analyses when needed. | **RSK**: a risk-assessment form for "Targeted risk analysis" with those headings, one record per requirement (list in 1.2), signed by the owner, 12-month review. | The documented process for doing TRAs, and each TRA. The PCI SSC publishes a TRA guidance document and template in its library [S6]. | Each TRA reviewed every 12 months. | Trustline's risk assessment forms are configurable, but there is no TRA template and no link from a TRA to the PCI requirement and the resulting frequency (which should then drive, for example, the incident-response training interval in TRN). |
| 12.3.2 | A TRA for each requirement met with the **customized approach**, including a controls matrix, senior-management approval, every 12 months. | **RSK** + signed acceptance. | Controls matrix and approval. | 12 months. | Only relevant if the client uses the customized approach; controls matrix would be an external file. |
| 12.3.3 | Cryptographic cipher suites and protocols documented and reviewed every 12 months: inventory, monitoring of industry trends, a plan for anticipated changes. | **POL** (crypto standard) + **RSK** review. | Inventory and review. | 12 months. | **No asset/crypto inventory.** |
| 12.3.4 | Hardware and software in use reviewed every 12 months: still receiving security fixes, still supporting compliance, end-of-life announcements, a senior-management-approved remediation plan. | **RSK** (risk per end-of-life technology, signed acceptance for the plan), **COM** for management approval. | Review documentation and interviews. | 12 months. | **No technology/asset inventory** to review against. |
| **12.4.1** (SP only) | **Executive management** establishes responsibility for protecting cardholder data and a PCI DSS compliance programme, including overall accountability and a charter communicated to executive management. "Executive management may include C-level positions, board of directors, or equivalent." | **POL** ("PCI DSS Compliance Programme Charter", approval route ending with the executive sponsor's e-signature) + **COM** (an executive security/compliance committee receiving reports). | Documentation that executive management has established the responsibility and charter. | Annual review of the charter; committee at least quarterly is good practice. | — |
| **12.4.2** (SP only) | At least **every three months**, reviews confirm personnel perform tasks per all security policies and procedures, performed **by personnel other than those responsible for the task**, covering at least daily log reviews, network-security-control configuration reviews, applying configuration standards to new systems, responding to security alerts, change management. | **COM** (quarterly "PCI operational review" meeting, one agenda item per task, signed minutes) + **ACT** for non-performance. | Policies defining the reviews; records showing every three months and reviewer independence. | Every 3 months. | No recurring **control check** object with a schedule and a rule that the reviewer is not the performer; independence must be shown by hand. |
| **12.4.2.1** (SP only) | Those reviews are documented with results, remediation actions for tasks not performed, and **review and sign-off by personnel responsible for the PCI DSS compliance programme**. | **COM** signed minutes + **ACT** with effectiveness check. | The review documentation. | Every 3 months. | As above. |
| 12.5.1 | An inventory of in-scope system components with a description of function/use, kept current. | — | The inventory; interviews that it is current. | Continuous. | **No asset inventory.** Normally held in a CMDB or cloud inventory; Trustline could at most reference it. |
| 12.5.2 | Scope documented and confirmed at least every 12 months and on significant change: data flows for all payment stages and channels, data-flow diagrams, all locations of account data, all CDE and connected components, segmentation, third-party connections. | **POL** (scope document, versioned, signed) + **COM** (scope confirmation as a minuted, signed item). | Documented results of scope reviews. | 12 months (merchants). | Diagrams and data flows are files; no attachments. |
| **12.5.2.1** (SP only) | Scope confirmed at least **every six months** and on significant change. | As 12.5.2, on a 6-month review cycle. | Results of six-monthly reviews. | 6 months. | Policy review cycles must allow 6 months (check that Trustline's review cycle is configurable below 12 months). |
| **12.5.3** (SP only) | Significant changes to **organisational structure** result in a documented internal review of the impact on scope and controls, communicated to executive management. | **COM** (minutes are the evidence the standard itself suggests: "for example, meeting minutes"). | Documentation and interviews. | On each significant organisational change. | No trigger: Trustline does not know when the organisation changes. |
| 12.6.1 | A formal security awareness programme makes all personnel aware of the policy, procedures and their role in protecting cardholder data. | **TRN** (programme) + **POL** (programme document). | The programme. | Continuous. | — |
| 12.6.2 | The awareness programme is reviewed at least every 12 months and updated for new threats. | **POL** periodic review of the programme document; **TRN** course versions. | Content, evidence of reviews, interviews. | 12 months. | — |
| **12.6.3** | Personnel receive awareness training **upon hire and at least once every 12 months**; multiple methods of communication; personnel **acknowledge at least once every 12 months** that they have read and understood the security policy and procedures. | **TRN** (course assigned to all job roles, 12-month expiry, assigned at account creation) + **POL** acknowledgement of the ISP with annual re-acknowledgement. | Records of attendance at hire and annually; materials showing multiple methods; interviews; annual acknowledgements. | At hire and 12 months. | Annual **re-acknowledgement** of an unchanged policy: confirm Trustline asks for acknowledgement again on a schedule, not only when a new version is published. "Multiple methods" (posters, emails, briefings) are outside Trustline. |
| **12.6.3.1** | Awareness training includes threats to cardholder data, **including phishing and related attacks, and social engineering**. | **TRN** (content + quiz questions on phishing and social engineering). | Training content. | With 12.6.3. | Phishing **simulation** results are not required by the text but often shown; they live in the simulation tool. |
| 12.6.3.2 | Awareness training covers acceptable use of end-user technologies (12.2.1). | **TRN**, linked to the AUP document. | Training content. | With 12.6.3. | — |
| 12.7.1 | Personnel who will have access to the CDE are screened, within local law, before hire. | HR system. Trustline holds the procedure (**POL**). | Interview HR. | At hire. | Not a Trustline function; screening results are personal data and must stay in HR. |
| **12.8.1** | A **list of all third-party service providers** (TPSPs) with which account data is shared or that could affect its security, with a description of each service. | — | The list. | Continuous. | **No vendor/third-party register.** |
| 12.8.2 | Written agreements with those TPSPs, including their acknowledgement of responsibility for account data security. "A PCI DSS Attestation of Compliance (AOC) … a responsibility matrix … is not a written acknowledgment." | — | Policies and the agreements. | On contract and renewal. | No register; no contract attachment. |
| 12.8.3 | An established process for engaging TPSPs, including due diligence before engagement. | **POL** (procedure); due diligence could be a **RSK** assessment per vendor. | Policies, evidence, interviews. | Before each engagement. | No vendor object to hang the due diligence on. |
| 12.8.4 | A programme to monitor each TPSP's PCI DSS compliance status at least every 12 months. | — (could be faked with a RSK review per vendor) | Documentation per TPSP. | 12 months. | No vendor register with "AOC expiry date" and reminders: this is the most common reminder-driven task in PCI and Trustline has the reminder engine but not the object. |
| 12.8.5 | Information on which requirements each TPSP manages, which the entity manages, and which are shared. | — | Responsibility matrices. | Reviewed periodically. | No register; matrices are files. |
| **12.9.1** (SP only) | The client, as a TPSP, gives its own customers written agreements acknowledging responsibility for the account data it handles for them. | **POL** (template wording, owned by Legal). | Policies, procedures and templates for written agreements. | Per contract. | Customer contracts are outside Trustline. |
| **12.9.2** (SP only) | The client supports its customers' requests for its PCI DSS compliance status and for which requirements are the client's, the customer's or shared. | **POL** (procedure and the published responsibility matrix); requests could be logged as **ACT**. | Policies and procedures for supporting customer requests. | On request; realistically after each annual AOC. | No customer register; no way to log and evidence answers to bank due-diligence requests. |
| **12.10.1** | An incident response plan ready to activate for suspected or confirmed incidents, including: roles, responsibilities, communication and contact strategies **including notification of payment brands and acquirers**; containment and mitigation per incident type; business recovery and continuity; data backup; **analysis of legal requirements for reporting compromises**; coverage of all critical system components; reference to or inclusion of **the payment brands' incident response procedures**. | **POL** ("Security Incident Response Plan" plus playbooks, see 2.1); **INC** categories mirror the playbooks. | The plan; and "documentation from previously reported incidents or alerts to verify that the documented incident response plan and procedures were followed" (12.10.1.b). | Continuous. | INC records show triage and closure but not **which plan steps were followed** (no playbook checklist on an incident) and no record of **external notifications made** (who, when, reference number). |
| **12.10.2** | At least every 12 months the plan is reviewed and updated, and **tested, including all elements listed in 12.10.1**. | **POL** review; the test could be a **COM** meeting ("tabletop exercise") with signed minutes and ACT for lessons. | Interviews and documentation of the review and the test. | 12 months. | **No exercise/test record type.** A tabletop recorded as a committee meeting works but does not show coverage of each 12.10.1 element. |
| **12.10.3** | Specific personnel designated to be available **24/7** to respond to suspected or confirmed incidents. | **POL** (named roles in the plan) + **TRN** (they are trained). | Documentation and interviews with the designated people. | Continuous. | **No on-call rota or paging.** Trustline notifies by email and in-app; it is not an alerting tool and should not be presented as one. |
| 12.10.4 | Incident-response personnel are appropriately and periodically trained on their responsibilities. | **TRN** (course for the IR team job role; tabletop attendance as a session with signed attendance). | Training documentation and interviews. | Per 12.10.4.1. | — |
| **12.10.4.1** | The frequency of that training is defined by a **targeted risk analysis** per 12.3.1. | **RSK** (TRA) + **TRN** (renewal period equal to the TRA result). | The TRA and records showing training at that frequency. | Per TRA; TRA reviewed every 12 months. | Nothing ties the TRN renewal period to the TRA; a change in one does not prompt the other. |
| 12.10.5 | The plan includes monitoring and responding to alerts from IDS/IPS, network security controls, change detection for critical files, **change- and tamper-detection for payment pages**, and rogue wireless detection. | **POL** (plan section) + **INC** categories for each alert source. | Documentation and observation of the process. | Continuous. | No ingestion from monitoring tools. |
| 12.10.6 | The plan is modified according to **lessons learned** and industry developments. | **INV** recommendations and **ACT** that point to a new **POL** version. | Policies and the plan; interviews. | After each invocation. | The link "this incident led to plan version N" exists only if the action references the document; worth making explicit. |
| **12.10.7** | Procedures, ready to start, when **stored PAN is found anywhere it is not expected**: what to do (retrieve, securely delete, or migrate into the CDE), whether sensitive authentication data is stored with it, where it came from and how, and remediate the leak or process gap. | **POL** (playbook) + **INC** category "PAN found outside the CDE" + **INV** (where it came from) + **ACT** (remediation). | The procedure and "records of response actions" showing it was followed. | As they occur. | Trustline itself must not become such a location (see section 3); no PAN detector in Trustline text fields today. |

### 1.4 Cross-cutting gaps (ranked by how often a QSA will hit them)

1. **No file attachments / evidence locker.** ASV scan reports, penetration
   test reports, AOCs from vendors, data-flow diagrams, tabletop
   presentations, signed contracts: today only a text reference can be
   kept. This is the single largest gap for an evidence-driven audit.
2. **No third-party (TPSP) register** (12.8.1–12.8.5) with service
   description, account-data access yes/no, written-acknowledgement status,
   AOC expiry date and reminders, responsibility matrix, due-diligence
   record.
3. **No asset / technology inventory** (12.5.1, 12.3.3, 12.3.4, 2.2,
   6.3.2). Normally lives in a CMDB; Trustline should reference it, not
   replace it, but needs at least the "end-of-life review" and "crypto
   inventory review" as recorded, signed reviews.
4. **No recurring control check / attestation object** with reviewer ≠
   performer (12.4.2, 12.4.2.1, 7.2.4, 12.5.2.1).
5. **No incident-response exercise record** (12.10.2) showing coverage of
   each 12.10.1 element and the actions that came from it.
6. **Incident severity is clinical.** Harm levels are fixed to `none | mild
   | moderate | severe | death` (`docs/specs/incident-reporting.md`), and
   deadlines are keyed to them (`incident_response_rules`). A security
   client needs Low / Medium / High / Critical labels and a "suspected
   account data compromise" flag with its own notification clocks.
7. **No external-notification log** on an incident (payment brand,
   acquirer, bank customer, regulator, law enforcement, with time and
   reference), which is what 12.10.1 and the brand rules are checked
   against.
8. **No 24/7 on-call or paging** (12.10.3). Out of scope for Trustline;
   say so, and record the rota as a document.
9. **No PCI requirement tagging** on documents, risks, courses and
   actions, so no coverage view "requirement → evidence".
10. **No PAN detection** in free-text fields (section 3).
11. **Dissemination to vendors and business partners** (12.1.1): external
    parties cannot acknowledge a policy.

## 2. Recommended starting configuration for a PCI service provider

Everything here is a recommendation for the client's security and
compliance leads to adapt; frequencies marked "PCI" are minimums from the
standard [S1], others are common practice.

### 2.1 Policies and procedures (POL)

All documents: approval route author → owner → CISO → (executive sponsor
for the first three), e-signed; audience as stated with acknowledgement.

| # | Title | Owner role | Audience to acknowledge | Review cycle | Main requirements |
|---|---|---|---|---|---|
| 1 | Information Security Policy | CISO | All staff | 12 months (PCI) | 12.1.1–12.1.4, 12.6.3 |
| 2 | PCI DSS Compliance Programme Charter | Executive sponsor (CEO/COO); maintained by PCI Compliance Manager | Executive team, CISO, compliance | 12 months | 12.4.1 |
| 3 | Information Security Roles and Responsibilities (RACI for Requirements 1–12) | CISO | All managers, IT ops, developers, security | 12 months and on org change | x.1.2, 12.1.3, 12.5.3 |
| 4 | Acceptable Use of End-User Technologies (with approved hardware and software list) | CISO with IT Operations | All staff | 12 months | 12.2.1, 12.6.3.2 |
| 5 | Risk Management and Targeted Risk Analysis Procedure | Risk & Compliance Manager | Risk owners, CISO | 12 months | 12.3.1, 12.3.2 |
| 6 | PCI DSS Scope Management Procedure (data flows, scope confirmation, organisational change review) | PCI Compliance Manager | CISO, IT ops, engineering leads | **6 months** (PCI, service providers) | 12.5.1, 12.5.2, 12.5.2.1, 12.5.3 |
| 7 | Network Security Controls Standard | IT/Cloud Operations Lead | IT ops, SecOps | 12 months | 1.1.1, 1.1.2, 1.2–1.5 |
| 8 | Secure Configuration Standard | IT/Cloud Operations Lead | IT ops, developers | 12 months | 2.1.1, 2.2 |
| 9 | Account Data Protection, Retention and Disposal Policy (masking, no SAD after authorisation, PAN discovery) | CISO (data owner) | All staff handling account data, developers, support | 12 months | 3.1.1, 3.2–3.4, 12.10.7 |
| 10 | Cryptography and Key Management Standard (with cipher-suite inventory review) | Security Architect | IT ops, developers | 12 months (PCI for 12.3.3) | 3.6–3.7, 4.1.1, 4.2, 12.3.3 |
| 11 | Malware and Phishing Protection Procedure | SecOps Lead | IT ops | 12 months | 5.1.1, 5.2–5.4 |
| 12 | Secure Software Development Lifecycle and Change Management Policy | Head of Engineering | Developers, QA, DevOps | 12 months | 6.1.1, 6.2–6.5 |
| 13 | Vulnerability and Patch Management Procedure | SecOps Lead | IT ops, developers | 12 months | 6.3, 11.3 |
| 14 | Access Control and Identity Management Policy (incl. six-monthly access reviews, MFA, service accounts) | CISO with IT Operations | IT ops, managers, developers | 12 months | 7.1.1, 7.2, 8.1.1, 8.2–8.6 |
| 15 | Physical Security Procedure (often largely inherited from the cloud/data-centre provider) | Facilities / IT Ops | Office staff, IT ops | 12 months | 9.1.1, 9.2–9.5 |
| 16 | Logging, Monitoring and Log Review Procedure (incl. response to critical security control failures) | SecOps Lead | SecOps, IT ops | 12 months | 10.1.1, 10.2–10.7 |
| 17 | Security Testing Procedure and Penetration Testing Methodology | SecOps Lead | SecOps, engineering leads | 12 months | 11.1.1, 11.3, 11.4.1–11.4.6, 11.5, 11.6 |
| 18 | Security Incident Response Plan | CISO | IR team, managers, on-call engineers, legal, communications | 12 months (PCI) **and after each invocation** (PCI) | 12.10.1–12.10.6 |
| 18a–18h | IR playbooks: (a) suspected account data compromise; (b) PAN or SAD found outside the CDE; (c) phishing / social engineering; (d) ransomware and malware; (e) compromised account or credentials; (f) critical security control failure; (g) third-party / TPSP security incident; (h) payment-page or e-commerce tampering | CISO (each may have a different technical owner) | IR team | With the plan | 12.10.1, 12.10.5, 12.10.7, 10.7.3 |
| 19 | Business Continuity, Backup and Recovery Procedure | IT/Cloud Operations Lead | IT ops, IR team | 12 months, tested annually | 12.10.1 (recovery, backup bullets) |
| 20 | Third-Party Service Provider Management Procedure | Procurement / Vendor Manager with Compliance | Procurement, managers who engage vendors | 12 months | 12.8.1–12.8.5 |
| 21 | Customer PCI Responsibilities and Information Requests Procedure (with the published responsibility matrix and written-acknowledgement template) | PCI Compliance Manager with Legal | Account managers, legal, compliance | 12 months and after each AOC | 12.9.1, 12.9.2 |
| 22 | Security Awareness and Training Programme | CISO with HR | HR, managers | 12 months (PCI) | 12.6.1–12.6.3.2, 6.2.2, 12.10.4 |
| 23 | Personnel Screening Procedure | HR Manager | HR, hiring managers | 12 months | 12.7.1 |
| 24 | Technology Lifecycle (End-of-Life) Review Procedure | IT/Cloud Operations Lead | IT ops, engineering leads | 12 months (PCI) | 12.3.4 |
| 25 | Quarterly PCI Operational Effectiveness Review Procedure | PCI Compliance Manager | Reviewers and task owners | 12 months; reviews every 3 months (PCI) | 12.4.2, 12.4.2.1 |

### 2.2 Incident categories and severity

**Categories** (each maps to a playbook and to the requirement it evidences):

| Category | Typical examples | Playbook / requirement |
|---|---|---|
| Suspected or confirmed account data compromise | Unauthorised access to CDE, card data exfiltration, skimming script on a payment page | 18a; 12.10.1 |
| PAN or sensitive authentication data found outside the CDE | Card numbers in a support ticket, log file, spreadsheet, email, chat | 18b; 12.10.7 |
| Phishing or social engineering | Reported phishing email, vishing call, pretexting of support staff, credential entered on a fake page | 18c; 12.6.3.1 |
| Malware or ransomware | Endpoint detection alert, encryption of files | 18d; 5.x |
| Compromised account or credentials | Leaked API key, unusual login, MFA fatigue attack | 18e; 8.x |
| Critical security control failure | Logging stopped, anti-malware disabled, IDS down, file-integrity monitoring off | 18f; 10.7.2, 10.7.3 |
| Security monitoring alert | IDS/IPS, firewall, file-integrity change, payment-page tamper alert, rogue wireless | 12.10.5 |
| Third-party / TPSP security incident | A processor, cloud or loyalty-platform vendor reports a breach | 18g; 12.8 |
| Personal data breach (non-card) | Loyalty members' names, emails, points balances exposed | Legal analysis; privacy law |
| Loyalty fraud / account takeover | Points theft, fraudulent redemption | Business risk; may overlap with 18e |
| Lost or stolen device | Laptop, phone, removable media | 12.2.1 |
| Policy violation / insider misuse | Unauthorised data export, sharing of credentials | 12.1.3, 12.7 |
| Vulnerability report | Responsible disclosure, critical vulnerability in a used component | 6.3 |
| Availability / denial of service | Outage of the loyalty platform or payment interface | 12.10.1 (continuity) |
| Physical security | Unauthorised entry to office or equipment room | 9.x |

**Severity** (recommended; Trustline today maps these onto its five fixed
harm levels, gap 6):

| Level | Definition | Example | Triage within | Recommended close within | Maps to current harm level |
|---|---|---|---|---|---|
| **Critical (S1)** | Suspected or confirmed compromise of account data (cardholder data or sensitive authentication data), or of a system in or connected to the CDE; or any event that starts a card-brand or customer notification clock | Malware on a CDE server; unexplained access to card data; payment-page script tampering; ransomware in production | **1 hour, 24/7** (12.10.3) | Containment same day; record closed after forensic report | `death` + sentinel flag |
| **High (S2)** | Confirmed intrusion or account compromise outside the CDE; PAN found outside the CDE in a location others could access; failure of a critical security control for more than a few hours; personal data breach likely to be notifiable | Admin credential leaked; card numbers found in a shared support mailbox | 4 hours | 30 days | `severe` |
| **Medium (S3)** | Contained security event with limited impact; policy violation without data exposure | Malware blocked on a laptop after execution; user entered password on a phishing page, reset within minutes | 1 business day (24 h in Trustline calendar time) | 30 days | `moderate` |
| **Low (S4)** | Minor event, no data exposure | Lost encrypted laptop; misconfiguration found and fixed | 72 hours | 60 days | `mild` |
| **Informational / near miss** | Attempt that failed, or a report that turned out benign | Phishing email reported and not clicked | 72 hours | 30 days | `none` (near miss) |

The anonymous reporting channel is worth keeping: it suits insider and
policy-violation reports. Anonymous reporters cannot be asked for card data
and should be warned not to include it (section 3).

**Notification duties for a Critical incident** (to be written into
playbook 18a and its contact list; re-check against the client's acquirer
and bank contracts, which usually set the binding deadline):

| Who | Duty and typical timeline | Source |
|---|---|---|
| Visa | An entity that suspects or confirms unauthorised access to Visa account data must ensure it is reported to Visa Global Risk Investigations **within three (3) calendar days** of discovering evidence sufficient to raise a reasonable suspicion, or to confirm; an Incident Report to Visa and the acquirer **within three calendar days of notifying**; at-risk account numbers **within three calendar days**; if Visa requires a PCI Forensic Investigator (PFI), contract one **within five business days**; final forensic report **within ten business days** of the investigation's end. Notify the issuing/acquiring bank **immediately**. Preserve evidence: do not log in to, alter, power off or reboot compromised systems; isolate them. Applies to service providers, agents and fintechs explicitly. PFIs are listed by the PCI SSC [S15]. | Visa, *What To Do If Compromised*, v10.0, effective 25 June 2026 [S7] |
| Mastercard | Report an account data compromise event or potential event **immediately and no later than 24 hours** after becoming aware of it, through Mastercard's ADC reporting channel; where a PFI is required, it must be engaged within 72 hours (secondary source). Governing text: *Security Rules and Procedures*, chapter 10. | Mastercard ADC User Guide [S8]; Security Rules and Procedures [S9]; secondary summary [S10] |
| American Express | Notify American Express **immediately and in no case later than 72 hours** after discovery of a data incident; PFI required for larger incidents per the Data Security Operating Policy. | American Express, *Data Incident: what do I do?* [S11]; DSOP [S12] |
| Acquirer(s) | Immediately; the acquirer is usually the brands' first contact and passes on the brand duties by contract. | [S7] section 3 |
| Bank and corporate customers (the client is their TPSP) | As set in each contract and service-level agreement (often 24 to 72 hours, sometimes shorter for banks under their own regulators' incident-reporting rules, for example the EU Digital Operational Resilience Act for financial entities [S13]). Track every customer's deadline in the plan's contact list. | Contracts; 12.9.1 [S1] |
| Data protection authority and individuals | If personal data of loyalty members is affected: under the GDPR, notify the supervisory authority without undue delay and where feasible within **72 hours** of becoming aware, unless unlikely to result in a risk; local law elsewhere differs. This is the "analysis of legal requirements for reporting compromises" 12.10.1 asks for. | GDPR Article 33 [S14]; 12.10.1 [S1] |
| Law enforcement | Recommended by Visa for confirmed compromises. | [S7] 3.3.4 |

Practical consequence for Trustline: a Critical incident needs its clock to
start at the time of **suspicion**, not at triage, and the shortest
deadline (24 hours to Mastercard) must be visible on the record.

### 2.3 Risk register starter (RSK)

**Matrix:** keep Trustline's 5x5 default, with these scales.

| Score | Likelihood (in the next 12 months) | Impact |
|---|---|---|
| 1 | Rare: not expected, under 5% | Negligible: no data exposure, no customer impact, fixed in routine work |
| 2 | Unlikely: 5–20% | Minor: internal data exposure, brief service degradation, no notification duty |
| 3 | Possible: 20–50% | Moderate: limited personal data exposure, a customer SLA missed, a PCI requirement found "not in place" and fixable before the report |
| 4 | Likely: 50–80% | Major: notifiable personal data breach, PAN exposed outside the CDE, a bank customer escalates, qualified compliance status |
| 5 | Almost certain: over 80% | Severe: confirmed account data compromise, PFI investigation, card-brand assessments, loss of PCI compliance or termination of a bank contract |

**Categories** (configure as Trustline risk categories): Account data
protection; Identity and access; Application and software security;
Infrastructure and cloud; Third parties and supply chain; People and
insider; Operational resilience; Compliance and contractual; Fraud
(loyalty programme); Physical.

**Example risks to seed:**

| Category | Risk | Typical controls (PCI ref) |
|---|---|---|
| Account data protection | Card numbers stored outside the defined CDE (logs, tickets, exports) | Data discovery scans, masking, 12.10.7 procedure (3.2, 3.4, 12.10.7) |
| Account data protection | Scope drift: new data flow or system added without scope review | Six-monthly scope confirmation, change management (12.5.2.1, 6.5) |
| Identity and access | Privileged credential compromise | MFA, six-monthly access review, PAM (7.2.4, 8.4, 8.6) |
| Identity and access | Leaked API keys or secrets in code repositories | Secret scanning, key rotation (6.2, 8.6.3) |
| Application security | Exploitable vulnerability in the loyalty platform or payment interface | Secure SDLC, developer training, pen tests (6.2.2, 6.3, 11.4) |
| Application security | Malicious script injected in a payment or enrolment page | Payment-page script inventory and tamper detection (6.4.3, 11.6.1) |
| Infrastructure and cloud | Misconfigured cloud storage exposing data | Configuration standards, reviews (1.2, 2.2, 12.4.2) |
| Infrastructure and cloud | Unsupported (end-of-life) components | Annual technology review (12.3.4, 6.3.3) |
| Infrastructure and cloud | Weak or deprecated cryptography | Annual crypto review (12.3.3, 4.2.1) |
| Third parties | A TPSP is breached or loses PCI compliance | Due diligence, annual AOC monitoring, contract clauses (12.8.3, 12.8.4) |
| People and insider | Successful phishing of staff with CDE access | Awareness training, phishing simulation, email controls (12.6.3.1, 5.4.1) |
| People and insider | Insider exfiltrates data | Screening, least privilege, logging (12.7.1, 7.2, 10.2) |
| Operational resilience | Security logging or monitoring silently fails | Critical-control failure alerting (10.7.2) |
| Operational resilience | Incident not detected or escalated out of hours | 24/7 designated responders (12.10.3) |
| Compliance and contractual | Missed card-brand or customer notification deadline | IR plan with contact list, annual test (12.10.1, 12.10.2) |
| Compliance and contractual | Annual assessment fails because evidence is missing | Quarterly operational reviews, evidence calendar (12.4.2) |
| Fraud | Loyalty account takeover and points theft | MFA for members, fraud monitoring (business risk, not PCI) |

**Targeted risk analyses** (a separate RSK assessment form, one record per
requirement, 12-month review): 5.2.3.1, 5.3.2.1, 7.2.5.1, 8.6.3, 9.5.1.2.1
(if point-of-interaction devices are used), 10.4.2.1, 11.3.1.1, 11.6.1,
12.10.4.1 — the requirements that say their frequency is "defined in the
entity's targeted risk analysis" [S1] — plus 12.3.2 for any requirement met
with the customized approach.

### 2.4 Training courses (TRN)

| Course | Audience (job roles) | When | Renewal | Evidence | Requirement |
|---|---|---|---|---|---|
| Security awareness (policy, role in protecting card data, acceptable use, how to report) | All staff, contractors | **At hire** (assigned on account creation) | **12 months** | Completion + quiz + annual ISP acknowledgement | 12.6.1, 12.6.3, 12.6.3.2, 12.1.3 |
| Phishing and social engineering | All staff | At hire | 12 months (with awareness), plus simulation follow-up for those who fail | Completion, quiz; simulation results held in the simulation tool | 12.6.3.1 |
| PCI DSS for in-scope staff (scope, data handling, masking, what to do if PAN is found outside the CDE) | IT ops, developers, support, anyone with CDE access | Before CDE access | 12 months | Completion + quiz | 12.6.1, 3.x, 12.10.7 |
| Secure coding and software security | Developers, QA, DevOps working on bespoke/custom software | At hire into the role | **12 months** (PCI) | Completion per developer; content covering the languages used and the security testing tools | 6.2.2 |
| Incident response roles and tabletop exercise | IR team, on-call engineers, CISO, legal, communications, executive sponsor | On appointment | **As set by the 12.10.4.1 TRA** (12 months is the common outcome) | Session with signed attendance; exercise minutes | 12.10.4, 12.10.4.1, 12.10.2 |
| Account data handling for customer support | Support and account managers | At hire | 12 months | Completion | 3.x, 12.10.7 |
| Manager responsibilities (access reviews, approvals, onboarding and offboarding) | People managers | On appointment | 12 months | Completion | 7.2.4, 8.2.5, 12.1.3 |
| Vendor due diligence | Procurement and anyone engaging vendors | On appointment | 24 months | Completion | 12.8.3 |
| Privacy and personal data breach | All staff (short), DPO/legal (full) | At hire | 12 months | Completion | Legal analysis in 12.10.1 |

### 2.5 Roles for a 50–300 person fintech

| Role | Responsibilities in this profile | Trustline permissions (indicative) |
|---|---|---|
| Executive sponsor (CEO/COO or board member) | Owns the PCI compliance programme charter; receives quarterly reports; signs risk acceptances above appetite | Committee chair; approver at the end of the charter route; risk acceptance signer |
| CISO or Information Security Officer | Formally assigned responsibility for information security (12.1.4); owns the ISP and IR plan; leads incident response | Policies manage; incidents triage and close; risk manage; training manage |
| PCI Compliance Manager (may be combined with risk/compliance in smaller firms) | Runs the programme: scope confirmations, quarterly operational reviews and sign-off (12.4.2.1), TPSP monitoring, customer requests (12.9.2), QSA liaison | Policies manage; committees secretary; actions manage; reports |
| Risk & Compliance Manager | Risk register, targeted risk analyses, legal and regulatory analysis | Risk manage |
| Data Protection Officer / Legal counsel | Notification analysis, customer contract wording (12.9.1), regulator notifications | Incidents read (Critical); policies approve |
| IT / Cloud Operations Lead and engineers | Network, configuration, access, logging, backups; tasks reviewed quarterly | Policy owners; actions; incident reporters and assignees |
| Security Operations / on-call responders | 24/7 designated responders (12.10.3), alert triage, log review | Incidents triage; investigations |
| Head of Engineering and developers | Secure SDLC, change management, secure coding training (6.2.2) | Policy owner (SDLC); training learners |
| HR | Screening (12.7.1), onboarding into training at hire, leavers | Training admin (assignment by job role) |
| Procurement / Vendor Manager | TPSP list, due diligence, contracts (12.8) | Policy owner (TPSP procedure); actions |
| Account managers | Receive and answer bank customers' PCI requests; notify customers in an incident per contract | Policies read; actions |
| People managers | Access reviews, ensuring their staff complete training and acknowledgements | Team compliance reports |
| Independent reviewer (internal audit, or a peer not performing the task) | Performs the 12.4.2 quarterly reviews | Committee member; read access |
| All staff | Acknowledge the ISP and AUP annually, complete training, report incidents (including anonymously) | Reporter; learner |
| QSA (external) | Annual assessment | Trustline external reviewer, time-boxed, read-only |

## 3. Is Trustline itself in PCI DSS scope?

**Short answer: it should be kept out of scope, and it stays out only if no
account data ever enters it.**

- PCI DSS applies to system components that store, process or transmit
  account data, and to those that are connected to or "could impact the
  security of" the CDE [S1, "Scope of PCI DSS Requirements"]. A governance
  tool that holds policies, training records, risk analyses and incident
  narratives, has no network connection into the CDE, and provides no
  security function to it (it is not an authentication server, log
  collector or deployment tool for CDE systems) is ordinarily outside that
  definition. A system is out of scope only if it "could not impact the
  security of cardholder data and/or sensitive authentication data, even if
  that component was compromised" [S1, "Segmentation"]. Confirm this view
  with the client's QSA and record it in the scope document (policy 6).
- **The moment someone pastes a card number into an incident, investigation
  note, comment or action, Trustline becomes a location that stores
  cardholder data**: it is then in scope (12.5.2 requires "all locations
  where account data is stored" to be identified) and the event is itself a
  12.10.7 incident ("stored PAN … anywhere it is not expected") [S1].
- Trustline makes that worse than usual: incident and action texts are
  versioned, investigation notes keep versions, and the audit trail is
  tamper-evident and sealed. That is good evidence practice, but it means
  pasted PAN would be hard or impossible to **securely delete** as 12.10.7
  requires. Prevention before saving is therefore essential.
- Sensitive authentication data (full track data, card verification code,
  PINs/PIN blocks) must never be stored after authorisation, even encrypted
  [S1, Requirement 3.3]. There is no legitimate reason for it to appear in
  Trustline.
- The QSA will still **read** Trustline as an evidence source, and its
  records describe the CDE (vulnerabilities, incident details, network
  descriptions). Treat it as confidential, keep the external-reviewer
  account time-boxed, and decide with the QSA whether the Trustline vendor
  belongs on the 12.8.1 TPSP list as a provider that "could affect the
  security of account data". A conservative client will list it.

**Masking guidance to put in policy 9, playbook 18b, the incident form's
help text and awareness training:**

1. Never enter a full card number, card verification code, PIN, track data
   or a screenshot or log excerpt that contains them in any Trustline field.
2. Refer to a card by **last four digits only**, or by the transaction or
   token reference from the payment system. PCI DSS allows display of at
   most the BIN and last four digits, and only to those with a business
   need [S1, 3.4.1]; last four alone is the safer rule for a governance
   record.
3. Describe **where** card data was found (system, path, ticket number) and
   **how much** (count of PANs), not the data itself.
4. If card data is pasted into Trustline by mistake, raise a Critical/High
   "PAN found outside the CDE" incident and follow 12.10.7: the Trustline
   operator needs a defined way to purge it from current text, versions and
   any exports.

**Product implications for Trustline (not decided):**

- A **PAN detector** (digit runs of 13–19, with spaces or dashes, passing the
  Luhn check) on every free-text field and import, that blocks the save with
  a clear message, in every language. The existing AI redaction
  (`apps/api/src/ai/redaction.ts`) removes names, emails, phones, national
  IDs and medical record numbers before AI calls, but not card numbers.
- A documented **purge procedure** for content that must be removed despite
  versioning and the sealed audit trail.
- Exclude card data explicitly in Trustline's own terms and data-processing
  agreement.

## 4. Summary of what to build if this profile is pursued

In order of value for a PCI client: (1) evidence attachments; (2) third-party
register with AOC expiry reminders; (3) configurable incident severity
labels and a "suspected account data compromise" flag with notification
clocks starting at suspicion, plus an external-notification log; (4)
recurring control checks with independent reviewer and sign-off; (5) IR
exercise record; (6) PCI requirement tags and a coverage report; (7) PAN
detection; (8) six-monthly review cycles and scheduled re-acknowledgement of
unchanged policies, if not already supported. Asset inventory and 24/7
paging are better integrated (CMDB, on-call tool) than built.

## Sources

- [S1] PCI Security Standards Council, *Payment Card Industry Data Security
  Standard: Requirements and Testing Procedures, v4.0.1*, June 2024.
  Official library: https://www.pcisecuritystandards.org/document_library/
  (the text above was checked against a copy of the official PDF:
  https://www.middlebury.edu/sites/default/files/2025-01/PCI-DSS-v4_0_1.pdf).
- [S2] PCI SSC blog, "Just Published: PCI DSS v4.0.1":
  https://blog.pcisecuritystandards.org/just-published-pci-dss-v4-0-1
- [S3] PCI SSC blog, "Request for Comments: PCI DSS v4.0.1" (2026):
  https://blog.pcisecuritystandards.org/request-for-comments-pci-data-security-standard-pci-dss-v4.0.1
- [S4] Visa, *Data Security Compliance Requirements for Service Providers*:
  https://review.visa.com.br/content/dam/VCOM/download/business/resources-and-tools/DataSecurityComplianceServiceProviders.pdf
- [S5] Mastercard, "How to determine service provider level and validation
  requirements":
  https://mastercard.com/global/en/business/overview/safety-and-security/security-recommendations/site-data-protection-PCI/service-providers-need-to-know.html
- [S6] PCI SSC, *PCI DSS v4.x Targeted Risk Analysis Guidance* (document
  library, "Guidance Documents"):
  https://www.pcisecuritystandards.org/document_library/ ; list of
  requirements needing a TRA also summarised by BDO:
  https://www.bdo.com/getmedia/c3d3c4c0-79f0-42ee-9950-3f994972668b/ASSR-ASP-PCI-4-0-Targeted-Risk-Analysis.pdf
- [S7] Visa, *What To Do If Compromised*, version 10.0, effective 25 June
  2026: https://usa.visa.com/dam/VCOM/download/merchants/cisp-what-to-do-if-compromised.pdf
- [S8] Mastercard, *Account Data Compromise User Guide*:
  https://www.mastercard.com.cn/content/dam/mccom/zh-cn/merchants/documents/AccountDataCompromiseUserGuide.pdf
- [S9] Mastercard, *Security Rules and Procedures* (chapter 10, Account Data
  Compromise Events), copy published by an acquirer:
  https://www.moneris.com/-/media/Files/Terms-and-Conditions/Card-Brands/Mastercard_Security_Rules_and_Procedures.ashx
  (could not be fetched for this research; the 24-hour figure is from [S8];
  ask the client's acquirer for the current edition).
- [S10] Secondary summary of card-brand deadlines (PFI within 72 hours for
  Mastercard): https://docs.solidgate.com/compliance/data/
- [S11] American Express, *Data Incident: what do I do?*:
  https://www.americanexpress.com/content/dam/amex/us/merchant/pdf/data-incident-what-do-i-do.pdf
- [S12] American Express, *Data Security Operating Policy*:
  https://www.americanexpress.com/datasecurity
- [S13] Regulation (EU) 2022/2554 (Digital Operational Resilience Act):
  https://eur-lex.europa.eu/eli/reg/2022/2554/oj
- [S14] GDPR Article 33, notification of a personal data breach to the
  supervisory authority: https://gdpr-info.eu/art-33-gdpr/
- [S15] PCI SSC, list of PCI Forensic Investigators:
  https://www.pcisecuritystandards.org/assessors_and_solutions/pci_forensic_investigators/
- [S16] Schellman, "Incident Response in PCI DSS v4" (QSA commentary on
  12.10): https://www.schellman.com/blog/pci-compliance/incident-response-in-pci-dss-v4

Trustline facts cited (local): `apps/api/src/database/schema.ts`
(evidence by reference, `user_kind` with `external_reviewer`, incident
response rules), `docs/specs/incident-reporting.md` (harm levels),
`docs/specs/incident-safeguards-and-deadlines.md` (deadline rules),
`docs/specs/risk-management.md`, `docs/specs/training.md`,
`apps/api/src/ai/redaction.ts`.
