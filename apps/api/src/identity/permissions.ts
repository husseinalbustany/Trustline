import type { Locale } from '../i18n/locales.js';
import type { ModuleCode, ModuleKey } from '../subscriptions/modules.js';

/** Everything a role can allow. The web app shows a label for each. */
export const PERMISSIONS = [
  'incidents.report',
  'incidents.view',
  'incidents.triage',
  // See who reported an incident. Without it a handler is not told.
  'incidents.see_reporter',
  // Give the second signature that closes a sentinel event or a death.
  'incidents.sign_off',
  'actions.manage',
  'policies.view',
  'policies.manage',
  // May be named in a step of an approval route by role. Being assigned a
  // step gives the right to see that version and decide that step, nothing
  // else.
  'policies.approve',
  // Read every document, restricted ones and drafts included, and see the
  // acknowledgement figures. For the quality team and auditors.
  'policies.view_all',
  // Import an organization's existing documents as approved before
  // Trustline, for the whole organization (business decision 1): the
  // Quality officer's, not the Administrator's.
  'policies.import',
  'reports.view',
  'organization.manage',
  'users.manage',
  'roles.manage',
  'settings.manage',
  // Read the audit trail and its seal (docs/specs/audit-trail.md). Only a
  // grant for the whole organization counts: a trail for one unit would
  // still name records and people outside it.
  'audit.view',
  // Read the sent-email log (docs/specs/email.md, "The sent-email log"):
  // every email Trustline sent to the client's people in the last 30 days,
  // with its recipient's address, its subject and how it went. Only a
  // grant for the whole organization counts: the log is everyone's. Not for
  // external reviewers. Built-in: the Administrator (migration 0148).
  'email.log.view',
  // Ask for a correction of a month's figures, and set the client's targets
  // and reporting baseline (docs/specs/reports-and-measures.md). For the
  // whole organization only.
  'reports.manage',
  // Ask for, approve and download a full export of the client's data
  // (docs/specs/data-export.md): everything, reporters' names and
  // restricted documents included. Only a grant for the whole organization
  // counts. Built-in: the Administrator.
  'data.export',
  // Sign the agreement that lets the AI assistant make suggestions on
  // incidents that need a medical decision (docs/specs/ai-insights.md,
  // decision 5), committing the client. For the whole organization only.
  // Held by nobody, the Administrator included, until a client grants it.
  'ai.medical_agreement',
  // Use the chat assistant (docs/specs/ai-conversational-assistant.md,
  // decision 3): for the managers and quality staff each client grants it
  // to. In no built-in role.
  'assistant.use',
  // Risk management (docs/specs/risk-management.md). Read the risks of the
  // units a grant covers; risks of the whole organization need a grant for
  // the whole organization.
  'risks.view',
  // Keep the register of the units a grant covers: create, edit, rate,
  // take proposals onto it. For the whole organization, also the module's
  // settings (matrix, categories, committees).
  'risks.manage',
  // May be named, by role, in a step of a risk's acceptance or closure
  // route. Being assigned a step gives the right to read that risk and
  // decide that step, nothing else, as `policies.approve` does.
  'risks.approve',
  // Training and awareness (docs/specs/training.md). Read the training of
  // the people of the units a grant covers: assignments, records,
  // compliance.
  'training.view',
  // Keep the training of the units a grant covers: the matrix, the courses
  // kept there, assignments. For the whole organization, also the
  // module's settings and the requirements for everyone.
  'training.manage',
  // Investigations and root cause analysis (docs/specs/investigations.md).
  // Read the investigations of the units a grant covers.
  'investigations.view',
  // Open and run them there, link incidents, change the team, cancel; for
  // the whole organization, also the settings. The approval route of the
  // report names roles holding it (decision 2).
  'investigations.manage',
  // Committees (docs/specs/committees.md, decision 2), for the whole
  // organization only. Read every committee, its meetings, signed minutes
  // and actions arising: read only, so an external reviewer may hold it.
  'committees.view',
  // Keep the committees and prepare any committee's meetings (the
  // secretary's right). A committee's chair prepares its own without it.
  'committees.manage',
  // Third-party service providers (docs/specs/third-party-providers.md,
  // decision 2), for the whole organization only: read the register, its
  // matrices and reviews (read only, so an external reviewer may hold it);
  // and keep it.
  'providers.view',
  'providers.manage',
  // The compliance calendar (docs/specs/compliance-calendar.md, decision
  // 8), for the whole organization only: read the checks and their
  // occurrences (read only, so an external reviewer may hold it); and keep
  // them. A check's performer and reviewer act on it without either.
  'compliance.view',
  'compliance.manage',
  // The PCI inventory (docs/specs/pci-inventory.md, decision 4), for the
  // whole organization only: read the system components, keys and
  // certificates (read only, so an external reviewer may hold it); and keep
  // them.
  'inventory.view',
  'inventory.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * What an external reviewer may hold: reading only. Anything else, and the
 * reporter's name (`incidents.see_reporter`), is refused for them (400
 * `not_read_only`): a just culture does not show reporters to outsiders.
 */
export const READ_ONLY_PERMISSIONS: readonly Permission[] = [
  'incidents.view',
  'policies.view',
  'policies.view_all',
  'reports.view',
  'audit.view',
  // The risk register (risk management, decision 17): risks, ratings,
  // controls and reviews, read only.
  'risks.view',
  // Training records and compliance, as evidence for a survey (training,
  // decision 19).
  'training.view',
  // Investigations, read only (investigations, decision 3).
  'investigations.view',
  // Committee minutes, as surveyors read them (committees, decision 2).
  'committees.view',
  // The provider register, as an assessor reads it (PCI DSS 12.8).
  'providers.view',
  // The compliance calendar, as an assessor reads it (PCI DSS 12.4.2.1).
  'compliance.view',
  // The PCI inventory, as an assessor reads it (PCI DSS 12.5.1, 4.2.1.1).
  'inventory.view',
];

/**
 * The module each permission belongs to. A role keeps a permission of a
 * module the client does not have, so that switching the module back on
 * restores everything; meanwhile the permission does nothing, and the
 * session (`/auth/me`) does not list it. A new permission must say here
 * where it belongs.
 */
export const PERMISSION_MODULE: Record<Permission, ModuleKey> = {
  'incidents.report': 'incidents',
  'incidents.view': 'incidents',
  'incidents.triage': 'incidents',
  'incidents.see_reporter': 'incidents',
  'incidents.sign_off': 'incidents',
  'actions.manage': 'actions',
  'policies.view': 'policies',
  'policies.manage': 'policies',
  'policies.approve': 'policies',
  'policies.view_all': 'policies',
  'policies.import': 'policies',
  // Reports draw on whichever modules are on.
  'reports.view': 'core',
  'organization.manage': 'core',
  'users.manage': 'core',
  'roles.manage': 'core',
  'settings.manage': 'core',
  'audit.view': 'core',
  'email.log.view': 'core',
  'reports.manage': 'core',
  'data.export': 'core',
  'ai.medical_agreement': 'ai_assistant',
  'assistant.use': 'ai_assistant',
  'risks.view': 'risks',
  'risks.manage': 'risks',
  'risks.approve': 'risks',
  'training.view': 'training',
  'training.manage': 'training',
  'investigations.view': 'investigations',
  'investigations.manage': 'investigations',
  'committees.view': 'core',
  'committees.manage': 'core',
  'providers.view': 'providers',
  'providers.manage': 'providers',
  'compliance.view': 'compliance',
  'compliance.manage': 'compliance',
  'inventory.view': 'inventory',
  'inventory.manage': 'inventory',
};

/** Whether a permission does anything for a client with these modules. */
export const permissionInUse = (
  permission: string,
  modules: readonly ModuleCode[],
) => {
  const module = (PERMISSION_MODULE as Record<string, ModuleKey | undefined>)[
    permission
  ];
  return (
    module === 'core' || (module !== undefined && modules.includes(module))
  );
};

/**
 * Roles every client starts with. They cannot be edited or deleted. Named
 * and described in every supported language; a client sees its own.
 *
 * A change here reaches a new client through ensureSystemRoles() and the demo
 * hospitals through the seed. Clients that already exist get it only from a
 * migration: write one with the change, and an audit entry per client, as
 * 0039_policies_grants_and_existing_clients.sql does.
 */
export const SYSTEM_ROLES: {
  code: string;
  name: Record<Locale, string>;
  description: Record<Locale, string>;
  permissions: Permission[];
}[] = [
  {
    code: 'administrator',
    name: { en: 'Administrator', ar: 'مسؤول النظام', fr: 'Administrateur' },
    description: {
      en: 'Full access, including users, roles and settings.',
      ar: 'صلاحية كاملة تشمل المستخدمين والأدوار والإعدادات.',
      fr: 'Accès complet, y compris les utilisateurs, les rôles et les paramètres.',
    },
    // Everything but importing documents, which is the Quality officer's
    // (business decision 1): the Administrator is often IT. And signing the
    // medical option's agreement, which nobody holds until it is granted.
    // Nor the chat assistant, which each client gives its managers.
    permissions: PERMISSIONS.filter((p) => p !== 'policies.import' && p !== 'ai.medical_agreement' && p !== 'assistant.use'),
  },
  {
    code: 'quality_officer',
    name: {
      en: 'Quality officer',
      ar: 'مسؤول الجودة',
      fr: 'Responsable qualité',
    },
    description: {
      en: 'Triages incidents, manages actions, policies, risks and training, and views reports.',
      ar: 'يفرز الحوادث ويدير الإجراءات التصحيحية والسياسات والمخاطر والتدريب ويطّلع على التقارير.',
      fr: 'Trie les incidents, gère les actions, les politiques, les risques et la formation, et consulte les rapports.',
    },
    permissions: [
      'incidents.report',
      'incidents.view',
      'incidents.triage',
      'incidents.see_reporter',
      'incidents.sign_off',
      'actions.manage',
      'policies.view',
      'policies.manage',
      'policies.approve',
      'policies.view_all',
      'policies.import',
      'reports.view',
      'audit.view',
      'reports.manage',
      'risks.view',
      'risks.manage',
      'risks.approve',
      'training.view',
      'training.manage',
      'investigations.view',
      'investigations.manage',
      'committees.view',
      'committees.manage',
      'providers.view',
      'providers.manage',
      'compliance.view',
      'compliance.manage',
      'inventory.view',
      'inventory.manage',
    ],
  },
  {
    code: 'department_manager',
    name: { en: 'Department manager', ar: 'مدير القسم', fr: 'Chef de service' },
    description: {
      en: 'Sees incidents, manages actions, risks and training, and reads and approves documents for a department.',
      ar: 'يطّلع على الحوادث ويدير الإجراءات التصحيحية والمخاطر والتدريب ويقرأ الوثائق ويعتمدها في قسمه.',
      fr: 'Consulte les incidents, gère les actions, les risques et la formation, et lit et approuve les documents de son service.',
    },
    permissions: [
      'incidents.report',
      'incidents.view',
      'actions.manage',
      'policies.view',
      'policies.approve',
      'policies.view_all',
      'reports.view',
      'risks.view',
      'risks.manage',
      'training.view',
      'training.manage',
      'investigations.view',
      'investigations.manage',
    ],
  },
  {
    // Named at onboarding: whoever gives the final approval of the
    // organization's documents (a medical director, a chief executive, a
    // plant manager, a head teacher). The starting approval route ends with
    // it (policies/defaults.ts). Given to the clients that existed before it
    // by migration 0045.
    code: 'approving_authority',
    name: {
      en: 'Approving authority',
      ar: 'صاحب صلاحية الاعتماد',
      fr: 'Autorité d’approbation',
    },
    description: {
      // Reworded by language review 11 (a migration after 0067 rewords existing clients' roles).
      en: 'Gives the final approval of controlled documents, reads every document (restricted ones and drafts included), reads the document measures in Reports, and signs the acceptance of risks above tolerance.',
      ar: 'يتولى الاعتماد النهائي للوثائق المضبوطة، ويقرأ كل الوثائق بما فيها المقيّدة والمسودات، ويطّلع على مؤشرات الوثائق في التقارير، ويوقّع على قبول المخاطر فوق حدّ التحمّل.',
      fr: 'Donne l’approbation finale des documents maîtrisés, lit tous les documents (brouillons et documents restreints compris), consulte les indicateurs documentaires des rapports et signe l’acceptation des risques au-delà de la tolérance.',
    },
    // `reports.view` from migration 0067 (reports decision 6): with no
    // incident permission, it sees the document measures only.
    permissions: [
      'policies.view',
      'policies.view_all',
      'policies.approve',
      'reports.view',
      'risks.view',
      'risks.approve',
    ],
  },
  {
    code: 'reporter',
    name: { en: 'Reporter', ar: 'مُبلِّغ', fr: 'Déclarant' },
    description: {
      en: 'Reports incidents and reads policies.',
      ar: 'يبلّغ عن الحوادث ويقرأ السياسات.',
      fr: 'Déclare les incidents et lit les politiques.',
    },
    permissions: ['incidents.report', 'policies.view'],
  },
  {
    // A surveyor or auditor from outside, for a few days
    // (docs/specs/audit-trail.md): reading only, and never reporters'
    // names. Given to the clients that existed before it by migration
    // 0061. A narrower role of the client's may be given instead.
    code: 'external_reviewer',
    name: { en: 'External reviewer', ar: 'مقيّم خارجي', fr: 'Évaluateur externe' },
    description: {
      en: "Reads, for a limited time, the audit trail, all documents, reports, the risk register, training records, and incidents without the reporters' names. For surveyors and auditors from outside.",
      ar: 'يطّلع لمدة محدودة على سجل التدقيق وجميع الوثائق والتقارير وسجل المخاطر وسجلات التدريب، وعلى الحوادث دون أسماء المبلّغين. للمقيّمين والمدققين من خارج المنشأة.',
      fr: 'Consulte pour une durée limitée le journal d’audit, tous les documents, les rapports, le registre des risques, les dossiers de formation et les incidents sans le nom des déclarants. Pour les évaluateurs et auditeurs extérieurs.',
    },
    // `risks.view` from migration 0075 (risk management, decision 17).
    // `training.view` from the training module's migration (decision 19).
    // `providers.view`, `compliance.view` and `inventory.view` only for an information-security client, by its
    // profile (industry-profiles.ts `rolePermissions`; security review 35,
    // decision 3; the migration after 0127 takes it off hospitals' reviewers).
    permissions: ['audit.view', 'policies.view_all', 'incidents.view', 'reports.view', 'risks.view', 'training.view', 'investigations.view', 'committees.view'],
  },
];
