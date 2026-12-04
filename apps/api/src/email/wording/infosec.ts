import type { ProfileOverrides } from '../../i18n/profiles.js';
import type { Wording } from './types.js';

/**
 * The emails' wording for the information security profile: only what
 * changes (docs/specs/industry-profiles.md, decisions 3 and 9). A sentinel
 * event is a major incident there.
 */
export const infosec: ProfileOverrides<Wording> = {
  en: {
    immediate: {
      incident_reported: {
        subject: 'High or critical incident reported: {reference}',
        body: 'An incident of high or critical severity, {reference}, has been reported in an area you triage.',
      },
      incident_handed_over: {
        subject: 'High or critical incident handed to your department: {reference}',
        body: 'An incident of high or critical severity, {reference}, has been handed to a department you handle.',
      },
      sentinel_flagged: {
        subject: 'Incident {reference} is now a major incident',
        body: 'Incident {reference} has been marked as a major incident. Closing it will need a second person’s sign-off.',
      },
      sentinel_without_investigation: {
        subject: 'Major incident {reference}: no investigation yet',
        body: 'Major incident {reference} has no investigation yet. You receive this because you manage investigations for its unit.',
      },
      sentinel_untracked_past_deadline: {
        subject: 'Major incident {reference}: deadline passed with no investigation',
        body: 'The deadline for investigating major incident {reference} was {day}. It has passed and there is still no investigation. You receive this because you manage investigations for its unit.',
      },
    },
    weeklyInvestigations: {
      subjectUntracked: 'Major incidents with no investigation',
      subjectBoth: 'Investigations overdue and major incidents with no investigation',
      body: 'This is the weekly count, in your reach, of investigations past their due date and of major incidents past their deadline with no investigation.',
      untracked: 'Major incidents past their deadline with no investigation: {count}',
    },
    page: {
      alwaysOn: 'Alerts of high and critical incidents and of major incidents, for those who triage them, and approval steps assigned to you are always sent: others rely on them.',
    },
  },
  ar: {
    immediate: {
      incident_reported: {
        subject: 'بلاغ عن حادث بدرجة خطورة مرتفعة أو حرجة: {reference}',
        body: 'ورد بلاغ عن حادث بدرجة خطورة مرتفعة أو حرجة، {reference}، ضمن نطاق تتولى فرز بلاغاته.',
      },
      incident_handed_over: {
        subject: 'أُحيل حادث بدرجة خطورة مرتفعة أو حرجة إلى قسمك: {reference}',
        body: 'أُحيل حادث بدرجة خطورة مرتفعة أو حرجة، {reference}، إلى قسم يقع ضمن نطاق مسؤوليتك.',
      },
      sentinel_flagged: {
        subject: 'أصبح الحادث {reference} حادثًا كبيرًا',
        body: 'حُدِّد الحادث {reference} على أنه حادث كبير، وسيتطلب إغلاقه اعتماد شخص ثانٍ.',
      },
      sentinel_without_investigation: {
        subject: 'الحادث الكبير {reference}: لا تحقيق بعد',
        body: 'الحادث الكبير {reference}: لا تحقيق بعد. تصلك هذه الرسالة لأنك تدير التحقيقات في وحدته.',
      },
      sentinel_untracked_past_deadline: {
        subject: 'الحادث الكبير {reference}: انقضى الموعد النهائي بلا تحقيق',
        body: 'الحادث الكبير {reference}: كان الموعد النهائي للتحقيق فيه {day}، وقد انقضى ولا تحقيق بعد. تصلك هذه الرسالة لأنك تدير التحقيقات في وحدته.',
      },
    },
    weeklyInvestigations: {
      subjectUntracked: 'حوادث كبيرة بلا تحقيق',
      subjectBoth: 'تحقيقات متأخرة وحوادث كبيرة بلا تحقيق',
      body: 'هذا هو العدد الأسبوعي، ضمن نطاقك، للتحقيقات التي تجاوزت موعد استحقاقها وللحوادث الكبيرة التي انقضى موعدها النهائي بلا تحقيق.',
      untracked: 'حوادث كبيرة انقضى موعدها النهائي بلا تحقيق: {count}',
    },
    page: {
      alwaysOn: 'تُرسل دائمًا تنبيهات الحوادث ذات الخطورة المرتفعة أو الحرجة والحوادث الكبيرة لمن يتولى فرزها، وخطوات الاعتماد المسندة إليك، لأن عمل غيرك يتوقف عليها.',
    },
  },
  fr: {
    immediate: {
      incident_reported: {
        subject: 'Incident de gravité élevée ou critique déclaré\u00a0: {reference}',
        body: 'Un incident de gravité élevée ou critique, {reference}, a été déclaré dans un périmètre dont vous assurez le tri.',
      },
      incident_handed_over: {
        subject: 'Incident de gravité élevée ou critique confié à votre service\u00a0: {reference}',
        body: 'Un incident de gravité élevée ou critique, {reference}, a été confié à un service dont vous traitez les incidents.',
      },
      sentinel_flagged: {
        subject: 'L’incident {reference} est désormais un incident majeur',
        body: 'L’incident {reference} a été qualifié d’incident majeur. Sa clôture devra être validée par une deuxième personne.',
      },
      sentinel_without_investigation: {
        subject: 'Incident majeur {reference} : pas encore d’enquête',
        body: 'L’incident majeur {reference} n’a pas encore d’enquête. Vous recevez ce message parce que vous gérez les enquêtes de son unité.',
      },
      sentinel_untracked_past_deadline: {
        subject: 'Incident majeur {reference} : date limite passée sans enquête',
        body: 'La date limite pour enquêter sur l’incident majeur {reference} était le {day}. Elle est passée et il n’y a toujours pas d’enquête. Vous recevez ce message parce que vous gérez les enquêtes de son unité.',
      },
    },
    weeklyInvestigations: {
      subjectUntracked: 'Incidents majeurs sans enquête',
      subjectBoth: 'Enquêtes en retard et incidents majeurs sans enquête',
      body: 'Voici le décompte hebdomadaire, dans votre périmètre, des enquêtes dont l’échéance est passée et des incidents majeurs dont la date limite est passée sans enquête.',
      untracked: 'Incidents majeurs dont la date limite est passée sans enquête : {count}',
    },
    page: {
      alwaysOn: 'Les alertes d’incidents de gravité élevée ou critique et d’incidents majeurs, pour celles et ceux qui les trient, et les étapes d’approbation qui vous sont attribuées sont toujours envoyées : d’autres en dépendent.',
    },
  },
};
