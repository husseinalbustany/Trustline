import { ApiError, OfflineError, type Photo, type Transport } from '../api/client';
import type { Localized } from '../api/types';
import type { HospitalLook } from '../api/types';
import { addDays, addMonths, dayOf } from '../lib/format';
import type { Lang } from '../words';
import * as seed from './data';
import type { CategoryKey, Role, SeedCase, SeedEvent, UnitKey, Who } from './data';
import { samplePhoto } from './samples';

/**
 * The preview's server: it answers the app's own requests in the real
 * server's shapes, from invented records held in memory, and follows the
 * same rules (who sees what, which step may follow, a second person for a
 * sign-off), so that a tap in the preview does what it will do. Nothing
 * leaves the page.
 */
type Json = Record<string, unknown>;
type Comment = { id: string; by: Who; at: string; visibility: 'everyone' | 'internal'; body: Localized | string };
type Case = Omit<SeedCase, 'events' | 'comments' | 'text' | 'done' | 'summary'> & {
  id: string; reference: string; revision: number; text: Localized | string; done?: Localized | string; summary?: Localized | string; requestedBy?: Who; anonymous?: boolean; photos: string[];
  reportedAt: string; occurredAt: string; events: { id: string; kind: string; who: Who | null; at: string; from: string | null; to: string | null; note?: Localized | string }[]; comments: Comment[];
};
const TZ = 'Asia/Beirut';
const year = new Date().getFullYear();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class DemoServer implements Transport {
  offline = false;
  role: Role = 'youssef';
  look: HospitalLook = 'calm';
  lang: () => Lang = () => 'en';
  /** Milliseconds each answer takes, so that loading states are seen as they are. */
  pace = 260;

  private n = 100;
  private cases: Case[] = [];
  private photos = new Map<string, string>();
  private acknowledged = new Set<string>();
  private decided = new Map<string, string>();
  private completed = new Map<string, string>();
  private passed = new Set<string>();
  private attempts = new Map<string, number>();
  private attended = new Map<string, string>();
  private actions = seed.actions.map((a) => ({ ...a, revision: 1, effectiveness: null as null | 'effective' | 'not_effective', done: a.note as Localized | string | undefined, where: undefined as string | undefined, check: undefined as string | undefined, doneAt: a.note ? seed.ago(60) : null }));
  private read = new Set<string>();
  private sent = new Map<string, Json>();

  constructor() {
    this.cases = seed.cases.map((c) => {
      let status: string | null = null;
      return {
        ...c,
        id: seed.idOf(4, c.n),
        reference: this.ref('INC', c.n),
        revision: 3,
        reportedAt: seed.ago(c.reported),
        occurredAt: seed.ago(c.happened),
        photos: c.photo ? [this.keep(samplePhoto)] : [],
        requestedBy: c.events.find((e: SeedEvent) => e[0] === 'sign_off_requested')?.[1] ?? undefined,
        events: c.events.map(([kind, who, at, note, to], i) => {
          const from = to || kind === 'reported' ? status : null;
          if (kind === 'reported') status = 'new';
          if (to) status = to;
          return { id: seed.idOf(5, c.n * 100 + i), kind, who, at: seed.ago(at), from, to: to ?? (kind === 'reported' ? 'new' : null), note };
        }),
        comments: (c.comments ?? []).map(([by, at, visibility, body], i) => ({ id: seed.idOf(6, c.n * 100 + i), by, at: seed.ago(at), visibility, body })),
      };
    });
  }

  private ref = (kind: string, n: number) => `${kind}-${year}-${String(n).padStart(5, '0')}`;
  private keep(uri: string) {
    const id = seed.idOf(9, ++this.n);
    this.photos.set(id, uri);
    return id;
  }
  private say = (x: Localized | string | undefined | null) => (!x ? null : typeof x === 'string' ? x : (x[this.lang()] ?? x.en!));
  private person = (who: Who | null | undefined) => (who ? seed.people[who] : null);
  private unit = (k: UnitKey) => ({ id: seed.units[k].id, name: seed.units[k].name, active: true });
  private category = (k: CategoryKey) => ({ id: seed.categoryId(k), name: seed.categories[k] });
  private may = (p: string) => seed.permissions[this.role].split(' ').includes(p);
  private today = () => dayOf(new Date(), TZ);

  picture = async (id: string) => this.photos.get(id) ?? samplePhoto;

  async upload<R>(path: string, photo: Photo): Promise<R> {
    await wait(this.pace);
    if (this.offline) throw new OfflineError();
    const c = this.cases.find((x) => path.includes(x.id));
    if (!c) throw new ApiError(404);
    c.photos.push(this.keep(photo.uri));
    return {} as R;
  }

  async request<R>(path: string, init?: { method?: string; body?: unknown }): Promise<R> {
    await wait(this.pace * (0.6 + Math.random() * 0.6));
    if (this.offline) throw new OfflineError();
    const url = new URL(path, 'http://preview.invalid');
    const answer = this.answer(init?.method ?? 'GET', url.pathname, url.searchParams, (init?.body ?? {}) as Json);
    // As over the network: what a screen holds is a copy.
    return (answer === undefined ? undefined : JSON.parse(JSON.stringify(answer))) as R;
  }

  private answer(method: string, path: string, q: URLSearchParams, body: Json): unknown {
    const p = path.split('/').slice(1);
    if (method === 'GET') {
      switch (p[0]) {
        case 'auth':
          return this.me();
        case 'incident-categories':
          return Object.keys(seed.categories).map((k) => ({ ...this.category(k as CategoryKey), code: k, active: true }));
        case 'org-units':
          return Object.values(seed.units);
        case 'incidents':
          if (p[1] === 'summary') return this.summary();
          if (p[1] === 'assignable-users') return Object.values(seed.people).map((x) => ({ ...x, orgUnitId: null }));
          if (p[2] === 'actions') return { ...this.names(), items: this.actions.filter((a) => a.from.type === 'incident' && seed.idOf(4, a.from.n) === p[1]).map((a) => this.actionRow(a)), allWeaker: false, mayAdd: false };
          return p[1] ? this.incident(this.find(p[1])) : this.incidents(q);
        case 'attachments': {
          const c = this.find(q.get('recordId')!);
          return { canAdd: this.may('incidents.triage') || c.assigned === this.role, purposes: ['evidence'], items: c.photos.map((id, i) => ({ id, fileName: `photo-${i + 1}.jpg`, contentType: 'image/jpeg', removed: null })) };
        }
        case 'policies':
          if (p[1] === 'approvals') return { items: this.approvals() };
          if (p[2] && p[3] === 'versions') return this.version(this.document(p[2]));
          return p[2] ? this.documentPage(this.document(p[2])) : this.documents(q);
        case 'training':
          return this.training(p, q);
        case 'actions':
          return p[1] ? this.action(this.actions.find((a) => seed.idOf(7, a.n) === p[1])!) : this.actionList(q);
        case 'reports':
          return p[1] === 'measures' ? this.measures(q) : this.breakdown(q);
        case 'risks':
          return p[1] === 'heat-map' ? this.heatMap() : p[1] ? this.risk(seed.risks.find((r) => seed.idOf(8, r.n) === p[1])!) : { items: this.risksAt(q).map((r) => this.riskRow(r)), total: 0, ...this.names() };
        case 'calendar':
          return this.calendar(q);
        case 'notifications':
          return p[1] === 'count' ? { unread: this.notifications().filter((n) => !n.readAt).length } : { items: this.notifications(), total: 0 };
      }
      throw new ApiError(404);
    }
    if (p[0] === 'incidents') return p[1] ? this.change(this.find(p[1]), p[2], body) : this.file(body);
    if (p[0] === 'policies') {
      if (p[5] === 'acknowledge') this.acknowledged.add(`${this.role}${p[2]}`);
      else this.decided.set(`${this.role}${p[2]}`, p[5]);
      return {};
    }
    if (p[0] === 'training') return this.train(p, body);
    if (p[0] === 'actions') return this.act(this.actions.find((a) => seed.idOf(7, a.n) === p[1])!, p[2], body);
    if (p[0] === 'notifications') {
      if (p[1] === 'read-all') this.notifications().forEach((n) => this.read.add(this.role + n.id));
      else this.read.add(this.role + p[1]);
      return {};
    }
    return {};
  }

  private me() {
    const who = seed.people[this.role];
    return {
      tenant: {
        id: seed.idOf(2, 0), slug: 'preview', name: seed.L('Cedar Grove Hospital', 'مستشفى بستان الأرز', 'Hôpital du Bosquet des Cèdres'), locales: ['en', 'ar', 'fr'], defaultLocale: 'en', accreditationStandard: 'JCI', publicReporting: false, timeZone: TZ, look: this.look,
        modules: ['incidents', 'investigations', 'actions', 'policies', 'risks', 'training'], subscription: { status: 'active', notice: null }, exit: null,
      },
      user: { ...who, email: `${this.role}@preview.invalid`, orgUnitId: seed.units[seed.unitOf[this.role]].id, theme: 'system' },
      permissions: seed.permissions[this.role].split(' '),
      signingMethod: 'password',
      scope: Object.fromEntries(seed.permissions[this.role].split(' ').map((p) => [p, 'all'])),
    };
  }
  private names = () => ({ people: Object.fromEntries(Object.values(seed.people).map((x) => [x.id, x.name])), units: Object.fromEntries(Object.values(seed.units).map((x) => [x.id, x.name])) });

  // Incidents
  private seesAll = () => this.may('incidents.view');
  private visible = () => this.cases.filter((c) => this.seesAll() || (c.by === this.role && !c.anonymous));
  private find(id: string) {
    const c = this.visible().find((x) => x.id === id);
    if (!c) throw new ApiError(404);
    return c;
  }
  private open = (c: Case) => !['closed', 'rejected', 'duplicate'].includes(c.status);
  private late = (c: Case) => (c.status === 'new' && c.triageDue < 0 ? 'triage' : this.open(c) && c.status !== 'new' && c.closeDue < 0 ? 'closure' : null);
  private grave = (c: Case) => !!c.sentinel || c.harm === 'severe' || c.harm === 'death';

  private row(c: Case) {
    return {
      id: c.id, reference: c.reference, type: c.type, category: this.category(c.category), orgUnit: this.unit(c.unit), ownerUnit: c.owner ? this.unit(c.owner) : null, occurredAt: c.occurredAt, reportedAt: c.reportedAt, harmLevel: c.harm, isSentinel: !!c.sentinel, status: c.status,
      assignedToMe: c.assigned === this.role, access: this.seesAll() ? 'full' : 'reporter', channel: null, triageDueAt: seed.ahead(c.triageDue), closeDueAt: seed.ahead(c.closeDue), overdue: this.late(c), duplicateOf: null, descriptionExcerpt: this.say(c.text)!,
    };
  }
  private incidents(q: URLSearchParams) {
    const yes = (k: string) => q.get(k) === 'true';
    const harm = ['none', 'mild', 'moderate', 'severe', 'death'];
    const items = this.visible()
      .filter((c) => (!yes('open') || this.open(c)) && (!yes('mine') || (c.by === this.role && !c.anonymous)) && (!yes('assignedToMe') || c.assigned === this.role) && (!yes('serious') || this.grave(c)) && (!yes('overdue') || !!this.late(c)) && (!q.get('status') || c.status === q.get('status')))
      .map((c) => this.row(c))
      .sort((a, b) => (q.get('sort') === 'due' ? (a.status === 'new' ? a.triageDueAt : a.closeDueAt).localeCompare(b.status === 'new' ? b.triageDueAt : b.closeDueAt) : q.get('sort') === 'harm' ? harm.indexOf(b.harmLevel) - harm.indexOf(a.harmLevel) : b.reportedAt.localeCompare(a.reportedAt)));
    return { items: items.slice(0, Number(q.get('pageSize') ?? 20)), total: items.length };
  }
  private summary() {
    const v = this.visible();
    const open = v.filter(this.open);
    return { open: open.length, awaitingTriage: open.filter((c) => c.status === 'new').length, closedLast30Days: v.length - open.length, assignedToMe: open.filter((c) => c.assigned === this.role).length, serious: open.filter(this.grave).length, overdue: open.filter((c) => this.late(c)).length };
  }
  private handles = (c: Case) => this.may('incidents.triage') || c.assigned === this.role;
  private moves(c: Case) {
    const m = (kind: string, to: string, noteRequired = false) => ({ kind, to, noteRequired, revisionRequired: kind === 'sign_off' });
    const two = !!c.sentinel || c.harm === 'death';
    if (c.status === 'awaiting_sign_off') {
      if (this.may('incidents.sign_off') && c.requestedBy !== this.role) return [m('sign_off', 'closed'), m('send_back', 'in_progress', true)];
      return c.requestedBy === this.role ? [m('withdraw', 'in_progress', true)] : [];
    }
    if (!this.handles(c)) return [];
    const end = two ? m('request_sign_off', 'awaiting_sign_off', true) : m('close', 'closed', true);
    const reject = this.may('incidents.triage') && !two ? [m('reject', 'rejected', true)] : [];
    switch (c.status) {
      case 'new':
        return reject;
      case 'triaged':
        return [m('start', 'in_progress'), end, ...reject];
      case 'in_progress':
        return [end, ...reject];
      default:
        return this.may('incidents.triage') ? [m('reopen', 'in_progress', true)] : [];
    }
  }
  private incident(c: Case) {
    const full = this.seesAll();
    const actor = (who: Who | null) => ({ actor: full && who && (who !== c.by || this.may('incidents.see_reporter')) ? this.person(who) : !full && who && who !== c.by ? this.person(who) : null, byReporter: who === c.by || who === null, byStaff: who !== null && who !== c.by });
    const { assignedToMe: _a, descriptionExcerpt: _d, ...row } = this.row(c);
    return {
      ...row,
      description: this.say(c.text), immediateAction: this.say(c.done), reporterShown: this.may('incidents.see_reporter') || (c.by === this.role && !c.anonymous), reporter: (this.may('incidents.see_reporter') || c.by === this.role) && !c.anonymous ? this.person(c.by) : null,
      needsSignOff: !!c.sentinel || c.harm === 'death', closureRequestedBy: c.status === 'awaiting_sign_off' && full ? this.person(c.requestedBy) : null, closureRequestedAt: c.status === 'awaiting_sign_off' && full ? c.events.at(-1)!.at : null,
      assignedTo: full ? this.person(c.assigned) : null, triagedAt: c.events.find((e) => e.kind === 'triaged')?.at ?? null, closedAt: null, closureSummary: c.status === 'closed' || (full && c.status === 'awaiting_sign_off') ? this.say(c.summary) : null, rejectionReason: null,
      revision: c.revision, ...this.names(), categories: {}, canTriage: this.may('incidents.triage'), canRetriage: this.may('incidents.triage') && ['new', 'triaged', 'in_progress'].includes(c.status), moves: this.moves(c),
      events: c.events.filter((e) => full || e.kind !== 'assigned').map((e) => ({ id: e.id, kind: e.kind, occurredAt: e.at, fromStatus: e.from, toStatus: e.to, details: e.kind === 'assigned' ? { ownerUnitId: c.owner ? seed.units[c.owner].id : '', assignedTo: c.assigned ? seed.people[c.assigned].id : null } : e.note ? { note: this.say(e.note) } : null, ...actor(e.who) })),
      comments: c.comments.filter((x) => full || x.visibility === 'everyone').map((x) => ({ id: x.id, body: this.say(x.body), visibility: x.visibility, createdAt: x.at, author: actor(x.by).actor ?? (x.by === this.role ? this.person(x.by) : null), byReporter: x.by === c.by, byStaff: x.by !== c.by })),
    };
  }
  private log(c: Case, kind: string, to: string | null, note?: string) {
    c.events.push({ id: seed.idOf(5, 90_000 + ++this.n), kind, who: this.role, at: new Date().toISOString(), from: to ? c.status : null, to, note });
    if (to) c.status = to;
    c.revision++;
  }
  private change(c: Case, what: string, body: Json) {
    if (what === 'comments') {
      c.comments.push({ id: seed.idOf(6, 90_000 + ++this.n), by: this.role, at: new Date().toISOString(), visibility: body.visibility as 'everyone', body: String(body.body) });
      return {};
    }
    if (what === 'triage') {
      if (!this.may('incidents.triage')) throw new ApiError(403);
      c.harm = body.harmLevel as Case['harm'];
      c.sentinel = !!body.isSentinel;
      c.owner = (Object.keys(seed.units) as UnitKey[]).find((k) => seed.units[k].id === body.ownerUnitId);
      c.assigned = (Object.keys(seed.people) as Who[]).find((k) => seed.people[k].id === body.assignedTo);
      this.log(c, 'triaged', 'triaged');
      this.log(c, 'assigned', null);
      return {};
    }
    const move = this.moves(c).find((m) => m.kind === body.kind);
    if (!move) throw new ApiError(409, 'invalid_transition');
    const note = body.note ? String(body.note) : undefined;
    if (move.kind === 'request_sign_off' || move.kind === 'close') c.summary = note;
    if (move.kind === 'request_sign_off') c.requestedBy = this.role;
    this.log(c, { start: 'status_changed', close: 'closed', reject: 'rejected', reopen: 'reopened', request_sign_off: 'sign_off_requested', sign_off: 'signed_off', send_back: 'sent_back', withdraw: 'status_changed' }[move.kind]!, move.to, move.kind === 'close' || move.kind === 'request_sign_off' ? undefined : note);
    return {};
  }
  private file(body: Json) {
    const before = this.sent.get(String(body.submissionId));
    if (before) return before;
    const n = Math.max(...this.cases.map((c) => c.n)) + 1;
    const key = <K extends string>(all: Record<K, unknown>, test: (k: K) => boolean) => (Object.keys(all) as K[]).find(test)!;
    const c: Case = {
      n, id: seed.idOf(4, n), reference: this.ref('INC', n), type: body.type as Case['type'], category: key(seed.categories, (k) => seed.categoryId(k) === body.categoryId), unit: key(seed.units, (k) => seed.units[k].id === body.orgUnitId), by: this.role, anonymous: !!body.anonymous, harm: body.harmLevel as Case['harm'], status: 'new', happened: 0, reported: 0, triageDue: 72, closeDue: 720, revision: 1,
      text: String(body.description), done: body.immediateAction ? String(body.immediateAction) : undefined, reportedAt: new Date().toISOString(), occurredAt: String(body.occurredAt), photos: [], events: [], comments: [],
    };
    c.events.push({ id: seed.idOf(5, 90_000 + ++this.n), kind: 'reported', who: c.anonymous ? null : this.role, at: c.reportedAt, from: null, to: 'new' });
    if (c.anonymous) c.by = null;
    this.cases.push(c);
    const answer = c.anonymous ? { followUpCode: 'K7QM-3XTD-9PWR' } : { id: c.id, reference: c.reference };
    this.sent.set(String(body.submissionId), answer);
    return answer;
  }

  // Documents
  private document = (id: string) => seed.documents.find((d) => seed.idOf(7, 500 + d.n) === id)!;
  private ackOf(d: seed.SeedDocument) {
    const due = d.ack?.[this.role];
    if (due === undefined) return null;
    const id = seed.idOf(7, 500 + d.n);
    const done = this.acknowledged.has(this.role + id);
    return { versionId: id, dueOn: seed.day(due), acknowledgedAt: done ? new Date().toISOString() : null, overdue: !done && due < 0 };
  }
  private documents(q: URLSearchParams) {
    const words = (q.get('q') ?? '').toLowerCase();
    const items = seed.documents
      .filter((d) => (!words || `${d.number} ${Object.values(d.title).join(' ')} ${Object.values(d.text).map((x) => Object.values(x).join(' ')).join(' ')}`.toLowerCase().includes(words)))
      .map((d) => {
        const mine = this.ackOf(d);
        return { id: seed.idOf(7, 500 + d.n), number: d.number, title: d.title, type: { id: 't', code: 't', name: d.type }, category: { id: 'c', code: 'c', name: d.category }, ownerUnit: this.unit('quality'), status: 'active', confidentiality: 'all_staff', version: d.approval ? d.version - 1 : d.version, source: 'written', effectiveOn: seed.day(d.effective), publishedAt: null, nextReviewOn: null, inProgress: null, review: null, access: 'other', myAcknowledgement: mine && !mine.acknowledgedAt ? { dueOn: mine.dueOn, overdue: mine.overdue } : null };
      })
      .filter((d) => q.get('awaitingMyAcknowledgement') !== 'true' || d.myAcknowledgement);
    return { items, total: items.length };
  }
  private documentPage(d: seed.SeedDocument) {
    const id = seed.idOf(7, 500 + d.n);
    const version = d.approval ? d.version - 1 : d.version;
    return { id, number: d.number, title: d.title, type: { name: d.type }, category: { name: d.category }, published: { id, version, effectiveOn: seed.day(d.effective), acknowledgementRequired: !!d.ack }, myAcknowledgement: this.ackOf(d), acknowledgementRoundOn: seed.day(-9), lastReviewedOn: seed.day(d.effective), nextReviewOn: seed.day(d.effective + 730), today: this.today(), moves: [], revision: 1 };
  }
  private version(d: seed.SeedDocument) {
    const id = seed.idOf(7, 500 + d.n);
    const kind = d.approval?.[this.role];
    const decided = this.decided.get(this.role + id);
    const langs = ['en', 'ar', 'fr'];
    const lines = (l: string, key: string) => {
      const after = (d.text[key][l] ?? '').split('\n');
      const old = (d.before?.[key]?.[l] ?? d.text[key][l] ?? '').split('\n');
      const words = (x: string) => x.replace(/^\d+\.\s*/, '');
      const out = after.map((text) => ({ op: old.some((o) => words(o) === words(text)) ? 'same' : 'added', text }));
      return [...out, ...old.filter((o) => !after.some((a) => words(a) === words(o))).map((text) => ({ op: 'removed', text }))];
    };
    const step = (position: number, k: 'review' | 'approve', who: Who, status: string) => ({ position, kind: k, assignee: { type: 'user', user: seed.people[who] }, status, dueAt: seed.ahead(60), overdue: false, decidedBy: status === 'approved' ? seed.people[who] : null, decidedAt: status === 'approved' ? seed.ago(30) : null, comment: null });
    const reviewed = this.role === 'hana' || this.decided.get('sara' + id) === 'approve';
    return {
      id, documentId: id, number: d.number, title: d.title, version: d.version, status: d.approval ? 'in_review' : 'published', sections: seed.documentSections, languages: langs, content: Object.fromEntries(langs.map((l) => [l, Object.fromEntries(Object.entries(d.text).map(([k, x]) => [k, x[l]]))])),
      changeSummary: d.change ?? null, preparedBy: seed.people.nadia, preparedAt: seed.ago(80), today: this.today(), revision: 2,
      comparison: d.before ? seed.documentSections.map((s) => ({ key: s.key, name: s.name, required: true, changed: !!d.before![s.key], locales: Object.fromEntries(langs.map((l) => [l, { changed: true, lines: lines(l, s.key) }])) })) : null,
      myStep: kind && !decided ? { position: kind === 'approve' ? 2 : 1, kind, dueAt: seed.ahead(60), samePerson: false } : null, myAcknowledgement: this.ackOf(d), moves: kind && !decided ? ['approve', 'return'] : [],
      run: d.approval ? { id, status: 'in_progress', currentPosition: 1, startedAt: seed.ago(80), completedAt: null, steps: [step(1, 'review', 'sara', reviewed ? 'approved' : 'pending'), step(2, 'approve', 'hana', decided && this.role === 'hana' ? 'approved' : reviewed ? 'pending' : 'waiting')] } : null,
    };
  }
  private approvals() {
    if (!this.may('policies.approve')) throw new ApiError(403, 'missing_permission');
    return seed.documents
      .filter((d) => d.approval?.[this.role] && !this.decided.has(this.role + seed.idOf(7, 500 + d.n)))
      .map((d) => ({ stepId: `step${d.n}`, position: 1, kind: d.approval![this.role]!, dueAt: seed.ahead(60), activatedAt: seed.ago(30), overdue: false, document: { id: seed.idOf(7, 500 + d.n), number: d.number, title: d.title }, type: { name: d.type }, version: { id: seed.idOf(7, 500 + d.n), version: d.version, revision: 2 } }));
  }

  // Training
  private courseId = (n: number) => seed.idOf(6, 700 + n);
  private stateOf(c: seed.SeedCourse) {
    const due = c.due[this.role];
    if (due === undefined) return null;
    const done = this.completed.get(this.role + c.n) ?? (typeof due === 'object' ? seed.ago(due.done * 24) : null);
    return { state: done ? 'completed' : (due as number) < 0 ? 'overdue' : 'due', dueOn: seed.day(typeof due === 'number' ? due : 0), completedAt: done, assignedAt: seed.ago(24 * 20) };
  }
  private training(p: string[], q: URLSearchParams): unknown {
    if (p[1] === 'me')
      return { today: this.today(), items: seed.courses.flatMap((c) => { const s = this.stateOf(c); return s ? [{ id: `a${c.n}`, userId: seed.people[this.role].id, courseId: this.courseId(c.n), status: s.state, ...s, person: seed.people[this.role], course: { id: this.courseId(c.n), code: c.code, name: c.name, delivery: c.delivery } }] : []; }) };
    if (p[1] === 'compliance') {
      if (!this.may('training.view')) throw new ApiError(403, 'missing_permission');
      return { measure: { value: 87, target: 90, met: false }, total: { counted: 212, compliant: 184, expired: 6, overdue: 22, expiring: 9, share: 87 }, rows: seed.trainingByUnit.map(([k, share]) => ({ key: seed.units[k].id, counted: 40, compliant: Math.round(share * 0.4), share })), names: this.names().units };
    }
    if (p[1] === 'sessions') {
      const one = this.session();
      return p[2] ? one : { items: q.get('mine') === 'true' && !['youssef', 'sara'].includes(this.role) ? [] : [one], total: 1 };
    }
    const c = seed.courses.find((x) => this.courseId(x.n) === p[2])!;
    if (p[3] === 'quiz') {
      const used = this.attempts.get(this.role + c.n) ?? 0;
      return { courseId: p[2], manages: false, draft: null, published: c.quiz ? { id: `q${c.n}`, versionId: `v${c.n}`, version: 1, passMark: 80, questionsPerAttempt: null, maxAttempts: 3, waitMinutes: 0, timeLimitMinutes: null, questionCount: c.quiz.length } : null, mine: { attempts: [], allowed: 3, left: Math.max(0, 3 - used), passed: this.passed.has(this.role + c.n) } };
    }
    return { id: p[2], code: c.code, name: c.name, description: c.about, delivery: c.delivery, durationMinutes: c.minutes, revision: 1, active: true, manages: false, published: { id: `v${c.n}`, version: 1, status: 'published', name: c.name, content: c.content.map(([heading, text]) => ({ heading, text })), links: [] } };
  }
  private session() {
    const c = seed.courses[1];
    const at = this.attended.get(this.role);
    return {
      id: seed.idOf(6, 800), reference: this.ref('TRS', 12), courseId: this.courseId(2), startsAt: seed.ago(0.4), endsAt: seed.ahead(0.8), place: seed.L('Training room 1', 'قاعة التدريب 1', 'Salle de formation 1'), locale: 'en', status: 'signing', revision: 1, course: { id: this.courseId(2), code: c.code, name: c.name, version: 1, delivery: 'classroom' },
      trainers: [seed.people.layla], manages: false, isTrainer: false, me: { state: at ? 'attended' : 'invited', attendance: at ? { id: 'x', how: 'qr', signedAt: at } : null }, list: null, moves: at ? [] : ['sign'],
    };
  }
  private train(p: string[], body: Json) {
    if (p[1] === 'check-in') {
      this.attended.set(this.role, new Date().toISOString());
      return {};
    }
    if (p[1] === 'attempts') {
      const c = seed.courses.find((x) => `t${x.n}` === p[2])!;
      const answers = body.answers as Record<string, string[]>;
      const right = c.quiz!.filter((x, i) => [...(answers[`${c.n}-${i}`] ?? [])].sort().join() === x.right.map((r) => `k${r}`).join()).length;
      const score = Math.round((100 * right) / c.quiz!.length);
      if (score >= 80) this.passed.add(this.role + c.n);
      return { timeUp: false, attemptId: p[2], score, passed: score >= 80, passMark: 80, wrong: [], rightAnswers: null, records: [] };
    }
    const c = seed.courses.find((x) => this.courseId(x.n) === p[2])!;
    if (p[3] === 'attempts') {
      this.attempts.set(this.role + c.n, (this.attempts.get(this.role + c.n) ?? 0) + 1);
      return { id: `t${c.n}`, number: 1, locale: 'en', startedAt: new Date().toISOString(), deadlineAt: null, questions: c.quiz!.map((x, i) => ({ id: `${c.n}-${i}`, kind: x.right.length > 1 ? 'multiple' : 'single', prompt: x.prompt, options: x.options.map((label, k) => ({ key: `k${k}`, label })) })) };
    }
    this.completed.set(this.role + c.n, new Date().toISOString());
    return {};
  }

  // Actions
  private actionRow(a: DemoServer['actions'][number]) {
    const open = a.status === 'open' || a.status === 'in_progress';
    return {
      id: seed.idOf(7, a.n), reference: this.ref('ACT', a.n), sourceType: a.from.type, source: { type: a.from.type, id: seed.idOf(a.from.type === 'incident' ? 4 : 8, a.from.n), reference: this.ref(a.from.type === 'incident' ? 'INC' : 'RSK', a.from.n) }, title: a.title, ownerId: seed.people[a.owner].id, orgUnitId: seed.units[a.unit].id, dueOn: seed.day(a.due), originalDueOn: seed.day(a.due), dueMoved: false,
      strength: a.strength, hierarchy: null, status: a.status, effectiveness: a.effectiveness, overdue: open && a.due < 0, awaitingCheck: a.status === 'completed', checkRequired: !!a.required, checkDueOn: a.status === 'completed' ? seed.day(3) : null, checkOverdue: false, revision: a.revision,
    };
  }
  private actionList(q: URLSearchParams) {
    const items = this.actions.filter((a) => (q.get('view') !== 'mine' || a.owner === this.role) && (!q.get('state') || (a.status === 'completed' && this.may('actions.manage') && a.checkBy === this.role))).map((a) => this.actionRow(a));
    return { items, total: items.length, page: 1, pageSize: 50, ...this.names() };
  }
  private action(a: DemoServer['actions'][number]) {
    const open = a.status === 'open' || a.status === 'in_progress';
    const row = this.actionRow(a);
    return { ...row, source: { ...row.source, allWeaker: false }, ...this.names(), description: a.about, completedAt: a.doneAt, completedBy: a.doneAt ? seed.people[a.owner].id : null, completionNote: this.say(a.done), evidenceReference: a.where ?? null, verifiedBy: null, verifiedAt: null, verificationNote: a.check ?? null, cancelReason: null, createdBy: seed.people.rami.id, createdAt: seed.ago(200), editable: a.owner === this.role && open ? 'progress' : null, moves: a.owner === this.role && open ? ['complete'] : a.status === 'completed' && a.owner !== this.role && this.may('actions.manage') ? ['verify'] : [], events: [] };
  }
  private act(a: DemoServer['actions'][number], what: string | undefined, body: Json) {
    a.revision++;
    if (what === 'complete') Object.assign(a, { status: 'completed', done: String(body.note), where: body.evidenceReference, doneAt: new Date().toISOString() });
    else if (what === 'verify') Object.assign(a, body.outcome === 'effective' ? { status: 'verified', effectiveness: 'effective', check: body.note } : { status: 'open', doneAt: null, due: 14, check: body.note });
    else a.status = 'in_progress';
    return {};
  }

  // Figures
  private monthsOf(q: URLSearchParams) {
    const last = this.today().slice(0, 7);
    return seed.monthly.map((count, i) => ({ month: addMonths(last, i - 11), count, i })).filter((m) => m.month >= q.get('from')! && m.month <= q.get('to')!);
  }
  private breakdown(q: URLSearchParams) {
    const months = this.monthsOf(q);
    const total = months.reduce((n, m) => n + m.count, 0);
    const by = q.get('by')!;
    const split = (rows: [string, number][], name?: (k: string) => { id: string; name: Localized }) => {
      const all = rows.map(([k, share]) => ({ k, count: Math.round((total * share) / 100) }));
      return all.map(({ k, count }) => ({ key: name ? name(k).id : k, name: name?.(k).name, count, share: count / total }));
    };
    const rows = by === 'month' ? months.map((m) => ({ key: m.month, count: m.count, share: null, partial: m.i === 11 })) : by === 'harm' ? split(seed.shares.harm) : by === 'unit' ? split(seed.shares.unit, (k) => this.unit(k as UnitKey)) : split(seed.shares.category, (k) => this.category(k as CategoryKey));
    return { from: q.get('from'), to: q.get('to'), by, total, currentMonth: this.today().slice(0, 7), asOf: new Date().toISOString(), rows };
  }
  private measures(q: URLSearchParams) {
    const months = this.monthsOf(q);
    return {
      unitId: null,
      measures: seed.measures.map((m) => {
        const met = (v: number) => (m.direction === 'below' ? v < m.target : v >= m.target);
        const at = (i: number) => ({ month: months.find((x) => x.i === i)!.month, value: m.months[i], numerator: null, denominator: null, met: met(m.months[i]), target: m.target });
        return { code: m.code, module: m.module, direction: m.direction, valueUnit: m.unit, definitionVersion: 1, target: m.target, targetSource: 'client', months: months.filter((x) => x.i < 11).map((x) => at(x.i)), current: { ...at(11), provisional: true, asOf: new Date().toISOString(), details: null } };
      }),
    };
  }

  // Risks
  private band = (l: number, i: number) => { const s = l * i; return s >= 15 ? 'extreme' : s >= 9 ? 'high' : s >= 5 ? 'medium' : 'low'; };
  private rating = ([likelihood, impact]: [number, number]) => ({ likelihood, impact, score: likelihood * impact, band: this.band(likelihood, impact) });
  private riskRow = (r: seed.SeedRisk) => ({ id: seed.idOf(8, r.n), reference: this.ref('RSK', r.n), title: r.title, orgUnitId: r.unit && seed.units[r.unit].id, ownerId: seed.people[r.owner].id, status: 'open', inherent: this.rating(r.inherent), current: this.rating(r.current), target: this.rating(r.target), standing: r.standing, nextReviewOn: seed.day(r.review) });
  private risksAt = (q: URLSearchParams) => seed.risks.filter((r) => !q.get('likelihood') || (r.current[0] === Number(q.get('likelihood')) && r.current[1] === Number(q.get('impact')))).sort((a, b) => b.current[0] * b.current[1] - a.current[0] * a.current[1]);
  private risk = (r: seed.SeedRisk) => ({ access: 'full', ...this.riskRow(r), cause: r.cause, event: r.event, consequence: r.consequence, controls: r.controls.map((description, i) => ({ id: `c${i}`, description, active: true })), actions: this.actions.filter((a) => a.from.type === 'risk' && a.from.n === r.n).map((a) => this.actionRow(a)), ...this.names() });
  private heatMap() {
    const l = seed.L;
    const likelihood = [l('Rare', 'نادر', 'Rare'), l('Unlikely', 'غير مرجّح', 'Peu probable'), l('Possible', 'ممكن', 'Possible'), l('Likely', 'مرجّح', 'Probable'), l('Almost certain', 'شبه مؤكد', 'Quasi certain')].map((label, i) => ({ level: i + 1, label }));
    const impact = [l('Negligible', 'ضئيل', 'Négligeable'), l('Minor', 'طفيف', 'Mineur'), l('Moderate', 'ملحوظ', 'Modéré'), l('Major', 'كبير', 'Majeur'), l('Catastrophic', 'كارثي', 'Catastrophique')].map((label, i) => ({ level: i + 1, label }));
    const bands = [['low', l('Low', 'منخفض', 'Faible')], ['medium', l('Medium', 'متوسط', 'Moyen')], ['high', l('High', 'مرتفع', 'Élevé')], ['extreme', l('Extreme', 'بالغ الخطورة', 'Extrême')]].map(([code, name]) => ({ code, name }));
    return { matrix: { likelihood, impact, bands }, total: seed.risks.length, unrated: 0, cells: likelihood.flatMap((a) => impact.map((b) => ({ likelihood: a.level, impact: b.level, band: this.band(a.level, b.level), count: seed.risks.filter((r) => r.current[0] === a.level && r.current[1] === b.level).length }))) };
  }

  private calendar(q: URLSearchParams) {
    const today = this.today();
    const items: Json[] = [];
    const add = (kind: string, id: string, date: string, title: Localized, path: string, more: Json = {}) => items.push({ kind, id, date, title: this.say(title), state: date < today ? 'overdue' : 'due', mine: true, path, ...more });
    for (const d of seed.documents) {
      const mine = this.ackOf(d);
      const id = seed.idOf(7, 500 + d.n);
      if (mine && !mine.acknowledgedAt) add('policy_acknowledgement', id, mine.dueOn, d.title, `/policies/${id}`);
    }
    for (const c of seed.courses) {
      const s = this.stateOf(c);
      if (s && s.state !== 'completed') add('training_due', this.courseId(c.n), s.dueOn, c.name, '/training');
    }
    for (const a of this.actions) if (a.owner === this.role && (a.status === 'open' || a.status === 'in_progress')) add('action', seed.idOf(7, a.n), seed.day(a.due), a.title, `/actions/${seed.idOf(7, a.n)}`);
    for (const r of seed.risks) if (r.owner === this.role) add('risk_review', seed.idOf(8, r.n), seed.day(r.review), r.title, `/risks/${seed.idOf(8, r.n)}`);
    if (this.role !== 'youssef') add('committee_meeting', 'm1', addDays(today, 7), seed.L('Quality and Patient Safety Committee', 'لجنة الجودة وسلامة المرضى', 'Comité qualité et sécurité des patients'), '/committees/meetings/m1', { time: '10:00', state: 'scheduled' });
    if (this.role === 'youssef') add('training_session', 's2', addDays(today, 9), seed.L('Moving patients safely', 'نقل المرضى بأمان', 'Déplacer les patients en sécurité'), '/training/sessions/later', { time: '14:30', state: 'scheduled' });
    return { from: q.get('from'), to: q.get('to'), today, truncated: false, items: items.filter((i) => String(i.date) >= q.get('from')! && String(i.date) <= q.get('to')!).sort((a, b) => String(a.date).localeCompare(String(b.date))) };
  }

  private notifications() {
    const of = (n: number, kind: string, hours: number, about: Json, data: Json | null = null) => {
      const id = seed.idOf(9, n);
      return { id, kind, createdAt: seed.ago(hours), readAt: this.read.has(this.role + id) || hours > 90 ? seed.ago(1) : null, incident: null, document: null, risk: null, action: null, data, ...about };
    };
    const inc = (n: number) => ({ incident: { id: seed.idOf(4, n), reference: this.ref('INC', n), canOpen: true } });
    const doc = (n: number) => ({ document: { id: seed.idOf(7, 500 + n), number: seed.documents[n - 1].number, title: seed.documents[n - 1].title, canOpen: true } });
    const act = (n: number) => ({ action: { id: seed.idOf(7, n), reference: this.ref('ACT', n), riskId: null, canOpen: true } });
    const session = of(1, 'training_session_invited', 20, { trainingSession: { id: seed.idOf(6, 800) } }, { name: seed.courses[1].name });
    return {
      youssef: [of(2, 'comment_added', 6, inc(49)), session, of(3, 'acknowledgement_assigned', 70, doc(1)), of(4, 'status_changed', 150, inc(49)), of(5, 'status_changed', 520, inc(41))],
      sara: [of(6, 'action_overdue', 9, act(29)), of(7, 'document_step_assigned', 30, doc(3)), session, of(8, 'incident_assigned', 50, inc(52)), of(9, 'risk_review_due', 100, { risk: { id: seed.idOf(8, 1), reference: this.ref('RSK', 1), title: seed.risks[0].title, canOpen: true } })],
      rami: [of(10, 'incident_reported', 3, inc(55)), of(11, 'overdue', 4, inc(53)), of(12, 'sign_off_requested', 5, inc(47)), of(13, 'incident_reported', 18, inc(54)), of(14, 'action_completed', 60, act(26)), of(15, 'risk_review_overdue', 140, { risk: { id: seed.idOf(8, 3), reference: this.ref('RSK', 3), title: seed.risks[2].title, canOpen: true } })],
      hana: [of(16, 'sign_off_requested', 5, inc(47)), of(17, 'document_step_assigned', 30, doc(3)), of(18, 'sentinel_flagged', 322, inc(47))],
    }[this.role];
  }
}
