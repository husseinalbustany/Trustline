import { shiftDay } from '../i18n/time-zones.js';
import { INFOSEC_STARTER_COURSES, INFOSEC_STARTER_RISKS } from '../identity/infosec-content.js';
import type { StoryKey, UnitKey } from './seed-fintech-client.js';
import { pci } from './seed-fintech-documents.js';
import { pdfFile, textFile } from './seed-fintech-evidence.js';
import { en, incidentNotices, once, type Ctx } from './seed-fintech-pci.js';

/**
 * The fintech demonstration client's story (seed-fintech.ts): risks,
 * incidents and the investigation of the major one, and two courses (the
 * documents are in seed-fintech-documents.ts). Invented throughout; no text holds a card number.
 */

/** The parts of the starter list's requirements a risk is about, named besides them. */
const RISK_REFERENCES: Record<string, string[]> = {
  'Card numbers stored outside': ['3.2.1', '3.4.1', '12.10.7'],
  'Compromise of a privileged credential': ['7.2.4', '8.2.2', '8.4.2', '8.6.3'],
};

/**
 * Risks from the starter list (infosec-content.ts), rated. Those whose
 * cause is an open gap against a requirement have actions to close it.
 */
export async function risks({ call, p, units, today, story }: Ctx) {
  const settings = await call<{ categories: { code: string; id: string }[] }>('GET', '/risks/settings', undefined, p.leila.cookie);
  const category = (code: string) => settings.categories.find((c) => c.code === code)!.id;
  const starter = (title: string) => {
    const found = INFOSEC_STARTER_RISKS.find((r) => r.title.en.startsWith(title));
    if (!found) throw new Error(`No starter risk "${title}"`);
    return found;
  };
  const rated: [string, UnitKey | null, StoryKey, [number, number], [number, number], [number, number], number, string, string, string][] = [
    [
      'Card numbers stored outside', null, 'tomas', [4, 4], [3, 4], [2, 4], 60,
      'Customers type card numbers into support messages, and application logs are not masked everywhere.',
      'A card number is kept in a ticket, a log or an export where it is not protected.',
      'Card data exposed outside the cardholder data environment; a finding in the annual assessment.',
    ],
    [
      'Compromise of a privileged credential', 'OPS', 'farah', [3, 5], [2, 5], [1, 5], 90,
      'A few shared administrator accounts remain on the network devices (8.2.2), and access to the cardholder data environment has been reviewed once a year, not every six months (7.2.4).',
      'An attacker signs in with an administrator account.',
      'Systems in the cardholder data environment are changed or read without leave.',
    ],
    [
      'API keys or secrets leaked', 'ENG', 'priya', [4, 3], [3, 3], [2, 2], 45,
      'Secrets are sometimes pasted into configuration files during testing.',
      'A key is committed to a repository and found by someone outside the team.',
      'A partner bank interface is called by someone else in the company’s name.',
    ],
    [
      'Malicious script injected', 'ENG', 'priya', [3, 5], [3, 5], [2, 5], 30,
      'Third-party scripts on the redemption page are not all listed or checked for changes.',
      'A changed script reads what members type on the payment step.',
      'Account data compromised; card brands and customer banks must be notified.',
    ],
    [
      'A service provider is breached', null, 'tomas', [3, 4], [3, 4], [2, 3], 120,
      'The payment processor’s attestation of compliance has run out and its new one has not arrived; the content network that served payment page scripts and the hosted helpdesk were never assessed.',
      'A provider that handles data for the company is breached.',
      'Members’ data exposed through a provider; contracts with banks put at risk.',
    ],
    [
      'Security logging or monitoring fails', 'OPS', 'farah', [3, 4], [2, 4], [1, 4], 30,
      'Nothing raises an alert when a log source goes quiet.',
      'Log forwarding stops and nobody notices for hours.',
      'An intrusion in that window cannot be seen or investigated.',
    ],
    [
      'Loyalty account takeover', 'SUP', 'nour', [4, 3], [3, 2], [2, 2], 90,
      'Members reuse passwords, and a second sign-in step is optional.',
      'Members’ accounts are taken over and their points redeemed.',
      'Members lose points; complaints reach the partner bank.',
    ],
  ];
  const made: { id: string; revision: number }[] = [];
  for (const [title, home, owner, inherent, current, target, dueIn, cause, event, consequence] of rated) {
    const source = starter(title);
    made.push(
      await call('POST', '/risks', {
        orgUnitId: home ? units[home] : null,
        categoryId: category(source.categoryCode),
        title: en(source.title.en),
        cause: en(cause),
        event: en(event),
        consequence: en(consequence),
        ownerId: p[owner].id,
        inherent: { likelihood: inherent[0], impact: inherent[1] },
        current: { likelihood: current[0], impact: current[1] },
        target: { likelihood: target[0], impact: target[1] },
        treatment: 'reduce',
        targetOn: shiftDay(today, dueIn),
        references: pci([...new Set([...source.requirements, ...(RISK_REFERENCES[title] ?? [])])]),
      }, p.leila.cookie),
    );
  }
  await call('POST', `/risks/${made[0].id}/actions`, {
    revision: made[0].revision,
    title: en('Run a data discovery scan over the support mailbox and the ticket system every month'),
    description: en('Anything that looks like a card number is removed and the finding recorded as an incident.'),
    ownerId: p.tomas.id,
    dueOn: shiftDay(today, 21),
    strength: 'intermediate',
    hierarchy: 'administrative',
  }, p.leila.cookie);
  // The open gaps of the privileged credential risk, each with its action.
  const privileged = made[1];
  const first = await call<{ riskRevision: number }>('POST', `/risks/${privileged.id}/actions`, {
    revision: privileged.revision,
    title: en('Replace the shared administrator accounts on the network devices with personal accounts (8.2.2)'),
    description: en('Each administrator signs in through the bastion hosts with their own account and multi-factor authentication; the shared accounts are disabled once every device is moved.'),
    ownerId: p.farah.id,
    dueOn: shiftDay(today, 45),
    strength: 'stronger',
    hierarchy: 'engineering',
  }, p.leila.cookie);
  await call('POST', `/risks/${privileged.id}/actions`, {
    revision: first.riskRevision,
    title: en('Review access to the cardholder data environment every six months (7.2.4), starting with the overdue review'),
    description: en('The compliance calendar now schedules the review every six months; the first is overdue and is to be completed with each system owner.'),
    ownerId: p.farah.id,
    dueOn: shiftDay(today, 10),
    strength: 'intermediate',
    hierarchy: 'administrative',
  }, p.leila.cookie);
  await call('POST', `/risks/${made[3].id}/actions`, {
    revision: made[3].revision,
    title: en('List every script on the redemption page and alert on any change'),
    description: null,
    ownerId: p.priya.id,
    dueOn: shiftDay(today, 14),
    strength: 'stronger',
    hierarchy: 'engineering',
  }, p.leila.cookie);
  // For the reviews recorded after the incident (seed-fintech-programme.ts).
  story.riskIds = made.map((r) => r.id);
  return rated.length;
}

/** Incidents of every severity, the external notices of the major one, and its investigation. */
export async function incidents(ctx: Ctx) {
  const { call, upload, p, units, today, at } = ctx;
  const categories = await call<{ code: string; id: string }[]>('GET', '/incident-categories', undefined, p.leila.cookie);
  const category = (code: string) => {
    const found = categories.find((c) => c.code === code);
    if (!found) throw new Error(`No incident category "${code}"`);
    return found.id;
  };
  const report = (who: StoryKey, code: string, home: UnitKey, daysAgo: number, hour: number, description: string, harmLevel: string, immediateAction: string) =>
    call<{ id: string; reference: string }>(
      'POST',
      '/incidents',
      { type: 'incident', categoryId: category(code), orgUnitId: units[home], occurredAt: at(daysAgo, hour), description, immediateAction, harmLevel, anonymous: false },
      p[who].cookie,
    );
  const triage = async (id: string, harmLevel: string, isSentinel: boolean, owner: UnitKey, assignee: StoryKey) => {
    const incident = await call<{ revision: number }>('GET', `/incidents/${id}`, undefined, p.leila.cookie);
    return call<{ revision: number }>('POST', `/incidents/${id}/triage`, { harmLevel, isSentinel, ownerUnitId: units[owner], assignedTo: p[assignee].id, revision: incident.revision }, p.leila.cookie);
  };
  const move = async (id: string, who: StoryKey, to: string, note: string) => {
    const incident = await call<{ revision: number }>('GET', `/incidents/${id}`, undefined, p[who].cookie);
    await call('POST', `/incidents/${id}/status`, { to, note, revision: incident.revision }, p[who].cookie);
  };

  // Critical, and a major incident: a changed script on the redemption page.
  const script = await report(
    'jonas', 'account_data_compromise', 'ENG', 6, 7,
    'The tamper check on the points-redemption page raised an alert: the partner analytics script, loaded from the partner’s content network, had changed. On the top-up step it drew a copy of the card form over the payment processor’s hosted payment fields and sent what members typed to an address we do not know. Our systems never receive card numbers for top-ups, but card details members typed into the copy were exposed.',
    'severe',
    'The script was taken off the page and the top-up step switched off. The web servers were isolated and left running to keep the evidence.',
  );
  // High: card numbers in a shared mailbox.
  const mailbox = await report(
    'elena', 'card_data_outside_cde', 'SUP', 4, 10,
    'A member wrote their full card number and expiry date in an email to support. The message sat in the shared support mailbox, which the whole support team can read, and was copied into a ticket.',
    'severe',
    'The email and the ticket text were removed, and the member was told not to send card details.',
  );
  // High: logging stopped overnight.
  const logging = await report(
    'farah', 'control_failure', 'OPS', 3, 6,
    'Log forwarding from the payment interface servers stopped late in the evening after a certificate ran out, and nothing alerted us. It was found at the morning check, about eight hours later.',
    'severe',
    'Certificate renewed and forwarding restarted. The logs kept on the servers for that night were copied to the log store.',
  );
  // Medium: a password typed into a fake page.
  const phished = await report(
    'marco', 'phishing', 'ENG', 9, 14,
    'I followed a link in an email that looked like our code-hosting sign-in page and typed my password before noticing the address was wrong. I had no second-step prompt.',
    'moderate',
    'Password changed within minutes and active sessions signed out.',
  );
  // Low: a lost laptop, encrypted.
  const laptop = await report(
    'nour', 'lost_device', 'SUP', 2, 18,
    'A support laptop was left in a taxi on the way back from a customer visit. Its disk is encrypted and it locks after a few minutes.',
    'mild',
    'IT was told the same evening; the laptop was locked and wiped remotely.',
  );
  // No impact, not yet triaged: a phishing email reported and not opened.
  await report(
    'elena', 'phishing', 'SUP', 0, 8,
    'An email claiming to be from one of our customer banks asked me to open an invoice. I did not open it and used the report button.',
    'none',
    'None needed.',
  );

  await triage(script.id, 'death', true, 'SEC', 'leila');
  await triage(mailbox.id, 'severe', false, 'SUP', 'tomas');
  await triage(logging.id, 'severe', false, 'OPS', 'farah');
  await triage(phished.id, 'moderate', false, 'SEC', 'jonas');
  await triage(laptop.id, 'mild', false, 'OPS', 'farah');

  await move(mailbox.id, 'leila', 'in_progress', 'Handled with the playbook for card numbers found outside the cardholder data environment: the mailbox and the ticket system are being scanned for other card numbers.');
  await move(phished.id, 'leila', 'in_progress', 'Sign-in records for the account are being checked.');
  await move(phished.id, 'leila', 'closed', 'No sign-in from an unknown place was found. A second sign-in step is now required for code hosting, and the sender’s address is blocked.');
  await move(script.id, 'leila', 'in_progress', 'The incident response team is working from the playbook for a suspected account data compromise.');
  await call('POST', `/incidents/${script.id}/comments`, { body: 'The acquirer was called two hours after the alert, and Mastercard and Visa were reported through the acquirer’s portal the same day. The notice log has each time and reference.', visibility: 'internal' }, p.leila.cookie);
  // Who outside was told, and when (PCI DSS 12.10.1).
  const notices = await incidentNotices(ctx, script.id, p.leila);
  // The evidence kept with the incidents, added by those who handle them.
  let files = 0;
  await upload('incident', script.id, 'evidence', textFile('Tamper check alert, redemption page', [
    `${at(6, 7)} tamper-check run=weekly page=/redeem/top-up result=CHANGED`,
    `${at(6, 7)} script="partner analytics" source="partner content network (fictional)" inventory=absent integrity-check=absent`,
    `${at(6, 7)} previous-digest=sha256:e3b0c442 (truncated) current-digest=sha256:9f86d081 (truncated)`,
    `${at(6, 7)} alert sent to: security operations mailbox`,
    `${at(6, 8)} acknowledged by security operations; script removed from the page; top-up step switched off`,
  ], 'log'), p.leila.cookie);
  await upload('incident', script.id, 'evidence', textFile('Acquirer incident line, call confirmation', [
    'To: the acquirer\'s incident desk (fictional)',
    `Sent: ${at(6, 9)}`,
    'Subject: Confirmation of our call: suspected account data compromise on our top-up page',
    '',
    'As reported by phone on your incident line a few minutes ago: a third-party script on our points',
    'redemption page was changed at its source and may have captured card details members typed on the',
    'top-up step. The script is removed and top-ups are switched off. Our systems do not receive card',
    'numbers for top-ups. Your reference for this report: ACQ-INC-4471.',
    '',
    `Information Security Officer, ${ctx.client.company.en}`,
  ]), p.leila.cookie);
  files += 2;
  await upload('incident', mailbox.id, 'evidence', textFile('Support mailbox and ticket, removal record', [
    'What was removed: one email in the shared support mailbox and the text of one ticket, each holding a card number a member had typed.',
    'Removed by: the PCI compliance manager, with the support lead, the day it was reported.',
    'Checked: the mailbox\'s deleted items and the ticket\'s history hold no copy. The helpdesk provider is asked to confirm its backups.',
    'The card number itself is recorded nowhere, this file included.',
  ]), p.tomas.cookie);
  files += 1;

  // The investigation of the major incident.
  const members = once([p.priya, p.farah]).filter((m) => m.id !== p.leila.id);
  const opened = await call<{ id: string; reference: string }>(
    'POST',
    '/investigations',
    { incidentIds: [script.id], title: en('Changed third-party script on the points-redemption page'), leadId: p.leila.id, memberIds: members.map((m) => m.id) },
    p.leila.cookie,
  );
  const inv = opened.id;
  const lead = p.leila.cookie;
  for (const [daysAgo, hour, text, source] of [
    [8, 16, 'The partner’s content network publishes a new build of its analytics script.', 'record'],
    [7, 22, 'The changed script is first served to members on the redemption page.', 'record'],
    [6, 7, 'The weekly tamper check runs and raises an alert to the security operations mailbox.', 'record'],
    [6, 8, 'Security operations confirm the change, take the script off the page and switch off top-ups.', 'statement'],
    [6, 9, 'The acquirer is called on its incident line, and the call confirmed by email.', 'record'],
    [6, 10, 'The incident response team meets and starts the playbook for a suspected account data compromise.', 'record'],
    [6, 12, 'Mastercard and Visa are reported through the acquirer’s portal.', 'record'],
  ] as const) {
    await call('POST', `/investigations/${inv}/timeline`, { moment: { precision: 'minute', at: at(daysAgo, hour) }, text: en(text), source }, lead);
  }
  await call('POST', `/investigations/${inv}/notes`, {
    kind: 'interview',
    text: en('The developer who added the analytics script said it was loaded straight from the partner’s network so that it would stay up to date, and that nobody asked for it to be added to the script inventory.'),
    evidenceReference: 'Interview record 1',
  }, lead);
  await upload('investigation', inv, 'evidence', pdfFile('Interview record 1', [
    ['Investigation', opened.reference],
    ['Interviewed', 'The developer who added the partner analytics script (name kept in the investigation)'],
    ['Interviewed by', 'The investigation lead'],
    ['Summary', 'The script was loaded straight from the partner\'s content network so that it would stay up to date. Nobody asked for it to be added to the script inventory, and adding a third-party script was not treated as a change needing a change record.'],
    ['Read back and agreed', 'Yes'],
  ]), lead);
  files += 1;
  const chain = await call<{ id: string }>('POST', `/investigations/${inv}/whys`, {
    problem: en('A changed script ran on the redemption page for about nine hours.'),
    whys: [
      en('The page loaded the script from a partner’s network without checking what it received.'),
      en('The script was not in the inventory of scripts allowed on payment pages.'),
      en('Adding a third-party script did not go through change management.'),
      en('The change procedure covers our own code only, not what a page loads from others.'),
    ],
  }, lead);
  const analysis = await call<{ categories: { id: string; key: string | null }[] }>('GET', `/investigations/${inv}/analysis`, undefined, lead);
  const fish = (key: string) => analysis.categories.find((c) => c.key === key)?.id ?? analysis.categories[0]?.id ?? null;
  const cause = async (text: string, key: string, classification: string, chainId?: string) =>
    (await call<{ id: string }>('POST', `/investigations/${inv}/causes`, { text: en(text), categoryId: fish(key), classification, ...(chainId ? { chainId } : {}) }, lead)).id;
  const root = await cause('Third-party scripts on payment pages are outside change management and the script inventory.', 'organization', 'root', chain.id);
  const weekly = await cause('The tamper check runs once a week, so a change can go unseen for days.', 'equipment', 'contributing');
  await cause('The alert went to a shared mailbox that is not watched at night.', 'communication', 'contributing');
  const recommend = (text: string, strength: string, hierarchy: string, causeIds: string[], owner: StoryKey, dueIn: number) =>
    call<{ id: string; revision: number }>('POST', `/investigations/${inv}/recommendations`, { text: en(text), strength, hierarchy, causeIds, proposedOwnerId: p[owner].id, proposedDueOn: shiftDay(today, dueIn) }, lead);
  const r1 = await recommend('Serve every script on payment pages from our own servers, with an integrity check, and keep them in the inventory.', 'stronger', 'engineering', [root], 'priya', 21);
  await recommend('Run the tamper check every hour and send its alerts to the on-call responder.', 'intermediate', 'engineering', [weekly], 'farah', 14);
  await recommend('Bring third-party scripts into the change procedure.', 'intermediate', 'administrative', [root], 'tomas', 30);
  const scriptAction = await call<{ action: { reference: string } }>('POST', `/investigations/${inv}/recommendations/${r1.id}/action`, {
    title: en('Host the redemption page’s scripts ourselves, with integrity checks'),
    description: null,
    revision: r1.revision,
  }, lead);
  const current = await call<{ revision: number }>('GET', `/investigations/${inv}`, undefined, lead);
  await call('PATCH', `/investigations/${inv}/report`, {
    summary: en('A partner’s analytics script on the redemption page was changed at its source. For about nine hours it drew a copy of the card form over the processor’s hosted payment fields and sent what members typed elsewhere, before the weekly tamper check caught it.'),
    findings: en('The script was loaded from outside without an integrity check, was not in the script inventory, and its alert reached a mailbox nobody watches at night.'),
    revision: current.revision,
  }, lead);
  ctx.story = { ...ctx.story, scriptIncident: script.reference, mailboxIncident: mailbox.reference, investigation: opened.reference, scriptAction: scriptAction.action.reference };
  return { incidents: 6, notices, files };
}

/** Two of the starter courses, required in the training matrix, with a few completions. */
export async function training({ call, p, units }: Ctx, assignRequired: () => Promise<unknown>) {
  const starter = (code: string) => INFOSEC_STARTER_COURSES.find((c) => c.code === code)!;
  const course = async (code: string, short: string, minutes: number) => {
    const source = starter(code);
    const made = await call<{ id: string; revision: number }>('POST', '/training/courses', {
      code: short,
      name: en(source.name.en),
      delivery: 'online',
      ownerId: p.leila.id,
      ownerUnitId: null,
      durationMinutes: minutes,
      renewalMonths: source.renewalMonths,
      locales: ['en'],
      references: pci(source.requirements),
    }, p.leila.cookie);
    const draft = await call<{ revision: number }>('PUT', `/training/courses/${made.id}/versions/draft`, { content: [{ heading: null, text: en(source.description.en) }], revision: made.revision }, p.leila.cookie);
    await call('POST', `/training/courses/${made.id}/versions/draft/publish`, { retrainingNeeded: false, password: p.leila.password, revision: draft.revision }, p.leila.cookie);
    return made.id;
  };
  const awareness = await course('security_awareness', 'SEC-AWARE', 30);
  const coding = await course('secure_coding', 'SEC-CODE', 60);
  // Required in the training matrix, so that compliance has something to count:
  // awareness of everyone, secure coding of Engineering.
  await call('POST', '/training/requirements', { courseId: awareness, orgUnitId: null, kind: 'mandatory', dueDays: 21 }, p.leila.cookie);
  await call('POST', '/training/requirements', { courseId: coding, orgUnitId: units.ENG, kind: 'mandatory', dueDays: 30 }, p.leila.cookie);
  await assignRequired();
  for (const who of once((['tomas', 'jonas', 'priya', 'nour'] as const).map((k) => p[k]))) {
    await call('POST', `/training/courses/${awareness}/complete`, { password: who.password }, who.cookie);
  }
  await call('POST', `/training/courses/${coding}/complete`, { password: p.priya.password }, p.priya.cookie);
}
