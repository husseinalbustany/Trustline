import type { QuizInput } from '../training/quizzes-input.js';

/**
 * The training the fintech demonstration client gives its staff
 * (seed-fintech-training.ts): the text and the quiz of each course.
 * Written to be read as it is by any company under PCI DSS, English only,
 * with no real company, bank or person and no card number.
 */

type Section = { heading: string; text: string };
type Question = { ask: string; right: string; wrong: string[]; why: string };
export type CourseText = { sections: Section[]; questions: Question[] };

export const COURSE_TEXTS = {
  // PCI DSS 12.6.1, 12.6.3, 12.6.3.2, 12.1.3, 12.2.1: taken at hire and every 12 months.
  security_awareness: {
    sections: [
      {
        heading: 'Why this course, and what you sign',
        text: `Everyone who works here takes this course when they join and again every 12 months, whatever their job. It takes about 30 minutes and ends with a short quiz.

When you complete it, you sign that you have understood it and that you have read two policies, which you will find in the document library:
- the Information Security Policy
- the Acceptable Use of End-User Technologies policy

If anything in them is unclear, ask the Information Security Officer before you sign.`,
      },
      {
        heading: 'What we protect',
        text: `Account data is what is printed on, or stored in, a payment card.
- Cardholder data: the card number (PAN), the name, the expiry date and the service code.
- Sensitive authentication data: the full magnetic stripe or chip data, the three or four digit security code, and the PIN. It is never kept once a payment is authorised, not even encrypted.

It lives only in the cardholder data environment: the systems built and checked for it. Your mailbox, a chat, a ticket, a spreadsheet, a screenshot and a notebook are not part of it.`,
      },
      {
        heading: 'Your part in protecting card data',
        text: `- Never ask anyone to send a card number by email, chat or ticket.
- Never write one down, copy it, photograph it or read it aloud where others can hear.
- Look only at the data your job needs. Every view of a full card number is logged.
- If you find a card number where it should not be, do not forward or copy it. Report it as an incident straight away and leave its removal to the people who handle it.`,
      },
      {
        heading: 'Passwords and signing in',
        text: `- Use your own account, always. Nobody else may use it, and you may not use theirs.
- Use a different password for each system, at least 12 characters long. The company password manager makes and remembers them for you.
- Multi-factor authentication protects you when a password is stolen. Approve a sign-in prompt only when you have just signed in yourself. An unexpected prompt means someone has your password: refuse it and report it.
- Nobody from IT, security or management will ever ask you for a password or a one-time code.`,
      },
      {
        heading: 'Acceptable use of company technology',
        text: `- Use company devices and approved services for company work. Install only software from the approved list.
- Keep your device locked when you step away, and let its updates install.
- Do not connect personal storage devices, and do not move company data to personal accounts or to online tools that have not been approved. That includes pasting it into public AI assistants.
- On the move, use the company VPN, keep your screen out of others' sight, and never leave a device in a car or a taxi.
- Tell IT the same day if a device is lost or stolen.`,
      },
      {
        heading: 'At the office',
        text: `- Wear your badge, and do not hold a secure door open for someone you do not know. Walk them to reception.
- Clear your desk and collect your printing. Put confidential paper in the locked shredding bins.
- If you see a payment terminal or a network socket that looks changed, damaged or new, do not use it. Report it.`,
      },
      {
        heading: 'Report it, at once',
        text: `Report anything that worries you in Trustline, under Report an incident, or by phone to the on-call responder outside office hours. Report:
- a suspicious message, call or visitor
- a card number found in the wrong place
- a lost device or badge
- a password you may have given away
- a system that behaves strangely

You do not need to be sure, and you will not be blamed for an honest mistake. Minutes matter: the sooner it is known, the less harm it does.`,
      },
    ],
    questions: [
      { ask: 'A customer emails you their full card number. What do you do?', right: 'Report it as an incident at once, without copying or forwarding the message', wrong: ['Forward it to your manager so they can decide', 'Delete it and say nothing', 'Copy the number into the ticket, so that it is not lost'], why: 'Card numbers are handled only in the cardholder data environment. Forwarding makes one more copy, and deleting it quietly leaves the other copies in place.' },
      { ask: 'Which of these may never be kept after a payment is authorised, even encrypted?', right: 'The card security code', wrong: ['The expiry date', 'The last four digits of the card number', 'The cardholder name'], why: 'The security code is sensitive authentication data.' },
      { ask: 'Your phone shows a sign-in prompt you did not expect. What does it most likely mean?', right: 'Someone has your password: refuse the prompt and report it', wrong: ['The system is refreshing your session: approve it', 'It is a test by IT: approve it', 'Nothing: ignore it and carry on'], why: 'The prompt is sent after the password has been accepted.' },
      { ask: 'IT support calls and asks for your one-time code to fix your account. What do you do?', right: 'Refuse, hang up and report the call', wrong: ['Give it, since the code expires in a minute', 'Give it if they know your employee number', 'Ask them to send the request by email, then give it'], why: 'Nobody here will ever ask for a password or a code.' },
      { ask: 'You want to summarise a customer file with a public AI tool. Is that allowed?', right: 'No: company data goes only to approved services', wrong: ['Yes, if you delete the conversation afterwards', 'Yes, if you use your personal account', 'Yes, if the file is short'], why: 'What is pasted into an unapproved tool has left the company.' },
      { ask: 'You think you may have made a mistake that affects security, but you are not sure. When do you report it?', right: 'Straight away', wrong: ['Once you are certain', 'At the next team meeting', 'Only if someone notices'], why: 'You do not need to be sure. Reporting early limits the harm.' },
    ],
  },

  // PCI DSS 12.6.3.1: phishing and social engineering, for everyone.
  phishing: {
    sections: [
      {
        heading: 'What social engineering is',
        text: `It is easier to trick a person than to break into a well-kept system. Social engineering is any attempt to make you do something that helps an attacker: click, pay, share, approve or open a door.

It arrives in several ways:
- Phishing: an email that pretends to come from someone you trust
- Spear phishing: the same, written for you, with your name, your project or your manager's name
- Smishing: by text message or messaging app
- Vishing: by phone, sometimes with a copied voice
- QR codes that open a false page
- In person: a visitor, a courier or a new colleague who has forgotten their badge`,
      },
      {
        heading: 'The signs',
        text: `One sign is enough to stop and check:
- It is urgent, secret or threatening: "today", "tell nobody", "your account will be closed"
- It asks for a password, a code, card data, a payment or a change of bank details
- The sender's address is not quite right: an extra letter, another domain, a reply address that differs
- The link goes somewhere other than what it says. Rest the pointer on it to see
- An attachment you did not expect, above all one that asks you to enable something
- The request goes around the normal way of doing things

Good spelling proves nothing. Attackers write well now, and can copy a logo, a style or a voice.`,
      },
      {
        heading: 'Stop, check, report',
        text: `1. Stop. Do not click, reply, open or call back on the number given.
2. Check by another way. Call the person on a number you already have, or go to the site by typing its address.
3. Report it with the report button in your mail, or in Trustline. Your report protects the colleagues who received the same message.

A real colleague, bank or supplier will never mind that you checked.`,
      },
      {
        heading: 'Three examples',
        text: `"Your code-hosting password expires today."
The page looks right, but its address has one letter too many. A password manager would not have offered your password there, which is a sign in itself.

"This is the chief executive. I am in a meeting. Please pay this supplier now and keep it between us."
Urgent, secret and outside the normal way of paying. Call them on their usual number.

"I am from the card terminal company, here to replace your device."
Nobody booked the visit. Keep them at reception, and check with the person who manages the terminals.`,
      },
      {
        heading: 'If you clicked, or gave something away',
        text: `Say so at once. Nobody is punished for reporting it.
- Report it in Trustline, or call the on-call responder.
- Change the password from another device, and end your open sessions.
- Do not switch the computer off, and do not delete the message. Both are needed to find out what happened.`,
      },
      {
        heading: 'Simulations',
        text: `Security sends practice phishing messages during the year. They are there to help everyone get used to checking. If you are caught by one, you take this course again.`,
      },
    ],
    questions: [
      { ask: 'An email from "the chief executive" asks you to pay a new supplier today and to keep it confidential. What do you do first?', right: 'Call the chief executive on their usual number', wrong: ['Reply to the email to ask if it is genuine', 'Pay it, since it is urgent', 'Wait until tomorrow and pay it then'], why: 'A reply goes to the attacker. Check by a way you already know.' },
      { ask: 'Which is a reliable sign that a message is genuine?', right: 'None of these on its own', wrong: ['It has no spelling mistakes', 'It uses the company logo', 'It knows your name and your job'], why: 'All three are easy to copy or to find. What counts is checking by another way.' },
      { ask: 'Your password manager does not offer your password on a sign-in page that looks right. What may that mean?', right: 'The address is not the real one: stop and report it', wrong: ['The password manager is out of date: type the password', 'You have been signed out: type the password', 'The page is new: save the password again'], why: 'The password manager compares addresses, which the eye does badly.' },
      { ask: 'You typed your password into a false page. What do you do?', right: 'Report it at once, then change the password from another device', wrong: ['Switch off the computer and wait', 'Delete the email', 'Change the password and mention it if something happens'], why: 'The attacker may already be signed in. The response team needs to know now, and needs the message.' },
      { ask: 'A technician you do not know is at a secure door and says their badge is broken. What do you do?', right: 'Walk them to reception', wrong: ['Hold the door for them', 'Ask to see their tools', 'Let them in and stay with them'], why: 'Following someone through a door is social engineering too.' },
      { ask: 'You recognise a phishing email and did not click. Is there anything left to do?', right: 'Yes: report it, so that others who received it are protected', wrong: ['No: just delete it', 'Yes: reply to tell them to stop', 'Yes: forward it to your team as a warning'], why: 'Forwarding puts the link in front of more people. Reporting lets security remove it everywhere.' },
    ],
  },

  // PCI DSS 6.2.2: for everyone who writes software.
  secure_coding: {
    sections: [
      {
        heading: 'Who takes this, and why',
        text: `Everyone who writes or reviews our software takes this course every 12 months. It covers secure design and coding for the work we do, and how to use the security testing tools in the pipeline.`,
      },
      {
        heading: 'The attacks we write against',
        text: `- Injection: use parameterised queries, never text joined into SQL, commands or templates.
- Attacks on data: check every input on the server for type, length and range.
- Attacks on cryptography: use the approved library and algorithms in the Cryptography and Key Management Standard. Never write your own.
- Attacks on business logic: check on the server that this person may do this, to this record, now.
- Attacks on access control: refuse by default. Hiding a button protects nothing.
- Cross-site scripting and request forgery: encode output, keep the framework's protections on, and keep the content security policy strict.`,
      },
      {
        heading: 'Card data and secrets in code',
        text: `- Never log a card number, and never use a real one in a test. Use the processor's published test values.
- Keep secrets in the secrets manager, never in code, configuration files or tickets. A secret that reached a repository is replaced, not only deleted.
- Remove test accounts and test data before release.`,
      },
      {
        heading: 'Components and payment page scripts',
        text: `- Every library we use is in the software component inventory made with each build. Add nothing without a reason, a maintained version and a compatible licence.
- A component with a critical or high vulnerability is updated within one month.
- A script on a payment page needs a change record, an entry in the script inventory with its reason, and an integrity check. A third party's script counts.`,
      },
      {
        heading: 'Review and release',
        text: `- Every change is reviewed before release by someone other than its author, who knows secure coding, and approved by management.
- Read what the static analysis, the dependency check and the secret scan report. Fix a finding, or record why it does not apply. Never switch a check off to get a build through.
- Every change to a system in scope has a change record: its reason, its security impact, its approval, its tests and its way back.`,
      },
    ],
    questions: [
      { ask: 'What is the right way to put a value from a form into a database query?', right: 'As a parameter of the query', wrong: ['Joined into the query after removing quotes', 'Joined into the query if the field is numeric', 'Joined into the query if the form checked it in the browser'], why: 'Parameters keep the data apart from the command.' },
      { ask: 'A secret was committed to a repository by mistake. What is needed?', right: 'Replace the secret and report it', wrong: ['Delete the line in a new commit', 'Make the repository private', 'Rewrite the history and carry on'], why: 'Anyone may have a copy already. Only a new secret makes the old one useless.' },
      { ask: 'Who reviews a change to our own code before release?', right: 'Someone other than its author, who knows secure coding', wrong: ['Its author, if the tests pass', 'Any member of the company', 'Nobody, if the change is small'], why: 'PCI DSS 6.2.3.1 asks for a review by someone other than the author, and for management to approve it before release.' },
      { ask: 'Marketing asks for an analytics script on the page where members type card details. What is needed first?', right: 'A change record, an entry in the script inventory and an integrity check', wrong: ['Nothing, if it is loaded from the vendor', 'An email from Marketing', 'A test in one browser'], why: 'Every script on a payment page is authorised, justified and checked (6.4.3).' },
      { ask: 'How soon is a library with a critical vulnerability updated?', right: 'Within one month of the fix', wrong: ['At the next major release', 'Within one year', 'When a customer asks'], why: 'PCI DSS 6.3.3 gives critical vulnerabilities one month. Our own policy holds high ones to the same time.' },
    ],
  },

  // PCI DSS 7.2.4, 8.2.5, 12.1.3, 12.7.1: for people managers.
  manager_responsibilities: {
    sections: [
      {
        heading: 'When someone joins',
        text: `- HR completes the screening before the first day of anyone who will reach the cardholder data environment, within the limits of local law. No access is given until its result is recorded.
- Ask for the access the job needs, and no more. The system owner approves it.
- The new person takes the awareness and phishing courses and signs the policies before they work with account data.`,
      },
      {
        heading: 'When someone changes job',
        text: `Ask for the new access and for the end of the old access in the same request. Access that piles up over the years is one of the most common findings of an assessment.`,
      },
      {
        heading: 'When someone leaves',
        text: `HR opens the termination checklist. You make sure that, by the end of the last day:
- every account is disabled, remote access and code hosting included
- shared secrets the person knew are changed
- the badge, keys, laptop, phone and authenticator are returned
- mailboxes and files are handed over

If someone leaves at once or on bad terms, call IT before the conversation, not after it.`,
      },
      {
        heading: 'Every six months: the access review',
        text: `You are sent the list of your team's access to systems in scope. For each line, say whether it is still needed. Do not approve the list as a whole: a line you cannot explain is a line to remove.`,
      },
      {
        heading: 'Your team\'s training',
        text: `You see in Trustline who in your team has training due. See that they have time for it. Someone whose awareness training has lapsed does not work with account data until it is done.`,
      },
    ],
    questions: [
      { ask: 'When must a leaver\'s accounts be disabled?', right: 'By the end of their last day', wrong: ['Within a month', 'At the next access review', 'When their laptop comes back'], why: 'Access of people who leave ends immediately (8.2.5).' },
      { ask: 'A new engineer starts on Monday, but the screening result is not in yet. What do you do?', right: 'Let them start without access to the cardholder data environment', wrong: ['Give full access and wait for the result', 'Share a colleague\'s account for the first week', 'Give access for one week only'], why: 'Screening comes before access (12.7.1).' },
      { ask: 'In the access review you find access you cannot explain. What do you do?', right: 'Ask for it to be removed', wrong: ['Approve it, in case it is needed', 'Leave it for the next review', 'Approve it if the person is senior'], why: 'Access stays only while the job needs it.' },
      { ask: 'Someone moves from your team to another. What is asked for?', right: 'The new access, and the end of the old', wrong: ['The new access only', 'Nothing, since they are still with the company', 'A copy of a new colleague\'s access'], why: 'Access follows the job, not the person.' },
    ],
  },

  // PCI DSS 12.10.4: taught in a session, with a tabletop exercise.
  incident_response: {
    sections: [
      {
        heading: 'Your part in the plan',
        text: `- The incident lead decides whether it is a major incident and runs the response.
- Security operations triage, contain and keep the evidence.
- The PCI compliance manager tells the acquirer, the card brands and the partner banks, and keeps the notice log.
- Engineering and Operations contain and recover.
- Each role has a deputy, and one responder is on call around the clock, every day (12.10.3).`,
      },
      {
        heading: 'Alerts that start the plan',
        text: `The plan is followed for alerts from intrusion detection, network controls, file integrity monitoring, change and tamper detection on payment pages, and for an unauthorised wireless access point (12.10.5). A log source that goes silent is an alert too.`,
      },
      {
        heading: 'The first hours',
        text: `1. Record the time of suspicion: every deadline counts from it.
2. Contain without destroying evidence: isolate, do not power off.
3. Call the acquirer within 4 hours if account data may be affected.
4. Write down every action with its time, in the incident.
5. Say nothing outside the team until the incident lead and Legal agree.`,
      },
      {
        heading: 'The exercise',
        text: `Scenario: on a Friday evening, a partner bank reports fraud on cards that were all used on our top-up page. In pairs, work through the playbook for a suspected account data compromise: who is called, in what order, what is switched off, what is kept, and who is told by when. Gaps found are recorded as actions, and the plan is updated.`,
      },
    ],
    questions: [],
  },
} satisfies Record<string, CourseText>;

export type CourseCode = keyof typeof COURSE_TEXTS;

/** A course's text as its draft takes it. */
export const contentOf = (code: CourseCode) => COURSE_TEXTS[code].sections.map((s) => ({ heading: { en: s.heading }, text: { en: s.text } }));

/** A course's quiz as the API takes it: every question asked, 80% to pass, three attempts. Null for a course taught in a session. */
export function quizOf(code: CourseCode, revision: number): QuizInput | null {
  const questions: Question[] = COURSE_TEXTS[code].questions;
  if (questions.length === 0) return null;
  return {
    passMark: 80,
    questionsPerAttempt: null,
    maxAttempts: 3,
    waitMinutes: 0,
    timeLimitMinutes: null,
    questions: questions.map((q) => ({
      kind: 'single' as const,
      prompt: { en: q.ask },
      options: [{ key: 'a', label: { en: q.right }, correct: true }, ...q.wrong.map((label, i) => ({ key: 'bcd'[i], label: { en: label }, correct: false }))],
      explanation: { en: q.why },
    })),
    revision,
  };
}
