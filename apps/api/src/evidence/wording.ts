import type { Locale } from '../i18n/locales.js';

/**
 * The words of the exported PCI DSS evidence view (CSV and PDF): those of
 * the page (`pciEvidence`, the providers' matrix and the incident states in
 * the web dictionaries), so that the file says what the screen says, with
 * the few a file needs of its own. Kept in step by hand: a change to the
 * page's wording is made here too.
 */
export type EvidenceWording = (typeof EVIDENCE_WORDING)['en'];

export const EVIDENCE_WORDING = {
  "en": {
    "title": "PCI DSS evidence",
    "note": "Your records, under the PCI DSS requirement each one names. It is a way to find them: it does not say that a requirement is met.",
    "organization": "Organization",
    "date": "Date",
    "reader": "Exported by",
    "scope": "Lists only the records that the person who exported this file can open.",
    "headings": {
      "requirement": "Requirement",
      "part": "Number",
      "kind": "Kind",
      "reference": "Reference",
      "title": "Title",
      "state": "State"
    },
    "hidden": "Not shown: {kinds}. Either you do not read all of them across the organization, or they are not part of the subscription. A requirement may have records of these kinds that are not listed here.",
    "truncated": "There are more records than this page can list, so some are missing and a requirement may look emptier than it is. Look in each module for the full list.",
    "nothing": "Nothing recorded yet",
    "nextDue": "Next due: {date}",
    "lastPerformed": "Last performed: {date}",
    "recordedLate": "recorded later, on {date}",
    "awaitingReview": "waiting for its review",
    "responsible": "Responsible: {who}",
    "separator": " · ",
    "listSeparator": ", ",
    "kind": {
      "document": "Document",
      "check": "Control check",
      "course": "Course",
      "risk": "Risk",
      "provider": "Provider",
      "incident": "Incident"
    },
    "kinds": {
      "document": "documents",
      "check": "control checks",
      "course": "courses",
      "risk": "risks",
      "provider": "providers",
      "incident": "incidents"
    },
    "status": {
      "document": {
        "draft": "Draft, not published yet",
        "active": "In force",
        "retired": "Retired"
      },
      "check": {
        "active": "Active",
        "ended": "Ended"
      },
      "course": {
        "draft": "Draft, not published yet",
        "active": "In the catalogue",
        "inactive": "Switched off"
      },
      "risk": {
        "proposed": "Proposed, not yet on the register",
        "open": "On the register",
        "closed": "Closed",
        "rejected": "Not taken onto the register"
      }
    },
    "incident": {
      "major": "Major incident",
      "notices": "External notifications: sent {sent}, to send {pending}, not required {notRequired}",
      "overdue": "Overdue: {n}"
    },
    "incidentStatus": {
      "new": "New",
      "triaged": "Triaged",
      "in_progress": "In progress",
      "awaiting_sign_off": "Awaiting sign-off",
      "closed": "Closed",
      "rejected": "Not taken forward",
      "duplicate": "Duplicate"
    },
    "responsibility": {
      "provider": "Provider",
      "client": "Us",
      "shared": "Shared",
      "not_applicable": "Not applicable"
    },
    "requirements": {
      "1": "1. Install and maintain network security controls",
      "2": "2. Apply secure configurations to all system components",
      "3": "3. Protect stored account data",
      "4": "4. Protect cardholder data with strong cryptography during transmission over open, public networks",
      "5": "5. Protect all systems and networks from malicious software",
      "6": "6. Develop and maintain secure systems and software",
      "7": "7. Restrict access to system components and cardholder data by business need to know",
      "8": "8. Identify users and authenticate access to system components",
      "9": "9. Restrict physical access to cardholder data",
      "10": "10. Log and monitor all access to system components and cardholder data",
      "11": "11. Test security of systems and networks regularly",
      "12": "12. Support information security with organizational policies and programs"
    }
  },
  "ar": {
    "title": "أدلة PCI DSS",
    "note": "سجلاتك مرتّبة تحت متطلب PCI DSS الذي يشير إليه كل منها. هي وسيلة للعثور عليها، ولا تعني أن المتطلب مستوفى.",
    "organization": "المنشأة",
    "date": "التاريخ",
    "reader": "صدّره",
    "scope": "لا تُدرج إلا السجلات التي يستطيع فتحها من صدّر هذا الملف.",
    "headings": {
      "requirement": "المتطلب",
      "part": "الرقم",
      "kind": "النوع",
      "reference": "المرجع",
      "title": "العنوان",
      "state": "الحالة"
    },
    "hidden": "لا يظهر: {kinds}. إما أنك لا تطّلع عليها كلها على مستوى المنشأة، أو أنها ليست ضمن الاشتراك. قد تكون لمتطلبٍ ما سجلات من هذه الأنواع غير مدرجة هنا.",
    "truncated": "عدد السجلات أكبر مما يمكن لهذه الصفحة عرضه، لذا ينقص بعضها وقد يبدو متطلبٌ ما أقل سجلاتٍ مما هو عليه. راجع كل وحدة للاطلاع على القائمة الكاملة.",
    "nothing": "لا شيء مسجّل بعد",
    "nextDue": "الاستحقاق القادم: {date}",
    "lastPerformed": "آخر تنفيذ: {date}",
    "recordedLate": "سُجّل لاحقًا في {date}",
    "awaitingReview": "بانتظار مراجعته",
    "responsible": "المسؤول: {who}",
    "separator": " · ",
    "listSeparator": "، ",
    "kind": {
      "document": "وثيقة",
      "check": "فحص رقابي",
      "course": "دورة",
      "risk": "خطر",
      "provider": "مزوّد",
      "incident": "حادث"
    },
    "kinds": {
      "document": "الوثائق",
      "check": "الفحوص الرقابية",
      "course": "الدورات",
      "risk": "المخاطر",
      "provider": "المزوّدون",
      "incident": "الحوادث"
    },
    "status": {
      "document": {
        "draft": "مسودة لم تُنشر بعد",
        "active": "سارية",
        "retired": "مسحوبة"
      },
      "check": {
        "active": "فعّال",
        "ended": "منتهٍ"
      },
      "course": {
        "draft": "مسودة لم تُنشر بعد",
        "active": "في فهرس الدورات",
        "inactive": "معطّلة"
      },
      "risk": {
        "proposed": "مقترح لم يدخل السجل بعد",
        "open": "في السجل",
        "closed": "مغلق",
        "rejected": "لم يُقبل في السجل"
      }
    },
    "incident": {
      "major": "حادث كبير",
      "notices": "الإخطارات الخارجية: مُرسلة: {sent}، بانتظار الإرسال: {pending}، غير مطلوبة: {notRequired}",
      "overdue": "متأخر: {n}"
    },
    "incidentStatus": {
      "new": "جديد",
      "triaged": "تم الفرز",
      "in_progress": "قيد المعالجة",
      "awaiting_sign_off": "بانتظار اعتماد الإغلاق",
      "closed": "مغلق",
      "rejected": "مُستبعَد",
      "duplicate": "بلاغ مكرر"
    },
    "responsibility": {
      "provider": "المزوّد",
      "client": "نحن",
      "shared": "مشتركة",
      "not_applicable": "لا ينطبق"
    },
    "requirements": {
      "1": "1. تركيب ضوابط أمن الشبكات وصيانتها",
      "2": "2. تطبيق إعدادات آمنة على جميع مكوّنات النظام",
      "3": "3. حماية بيانات الحسابات المخزّنة",
      "4": "4. حماية بيانات حاملي البطاقات بتشفير قوي أثناء نقلها عبر الشبكات العامة المفتوحة",
      "5": "5. حماية جميع الأنظمة والشبكات من البرمجيات الخبيثة",
      "6": "6. تطوير أنظمة وبرمجيات آمنة وصيانتها",
      "7": "7. تقييد الوصول إلى مكوّنات النظام وبيانات حاملي البطاقات بحسب الحاجة إلى المعرفة",
      "8": "8. تحديد هوية المستخدمين والتحقق من وصولهم إلى مكوّنات النظام",
      "9": "9. تقييد الوصول المادي إلى بيانات حاملي البطاقات",
      "10": "10. تسجيل جميع حالات الوصول إلى مكوّنات النظام وبيانات حاملي البطاقات ومراقبتها",
      "11": "11. اختبار أمن الأنظمة والشبكات بانتظام",
      "12": "12. دعم أمن المعلومات بسياسات وبرامج تنظيمية"
    }
  },
  "fr": {
    "title": "Preuves PCI DSS",
    "note": "Vos enregistrements, classés sous l’exigence PCI DSS que chacun mentionne. C’est un moyen de les retrouver : cela ne dit pas qu’une exigence est satisfaite.",
    "organization": "Établissement",
    "date": "Date",
    "reader": "Exporté par",
    "scope": "Seuls figurent les enregistrements que la personne ayant exporté ce fichier peut ouvrir.",
    "headings": {
      "requirement": "Exigence",
      "part": "Numéro",
      "kind": "Type",
      "reference": "Référence",
      "title": "Titre",
      "state": "État"
    },
    "hidden": "Non présentés : {kinds}. Soit vous ne les consultez pas tous à l’échelle de l’établissement, soit ils ne font pas partie de l’abonnement. Une exigence peut avoir des enregistrements de ces types qui ne figurent pas ici.",
    "truncated": "Il y a plus d’enregistrements que cette page ne peut en présenter : certains manquent, et une exigence peut sembler moins fournie qu’elle ne l’est. Consultez chaque module pour la liste complète.",
    "nothing": "Rien d’enregistré pour l’instant",
    "nextDue": "Prochaine échéance : {date}",
    "lastPerformed": "Dernière réalisation : {date}",
    "recordedLate": "enregistrée plus tard, le {date}",
    "awaitingReview": "en attente de sa revue",
    "responsible": "Responsable : {who}",
    "separator": " · ",
    "listSeparator": ", ",
    "kind": {
      "document": "Document",
      "check": "Contrôle périodique",
      "course": "Formation",
      "risk": "Risque",
      "provider": "Prestataire",
      "incident": "Incident"
    },
    "kinds": {
      "document": "documents",
      "check": "contrôles périodiques",
      "course": "formations",
      "risk": "risques",
      "provider": "prestataires",
      "incident": "incidents"
    },
    "status": {
      "document": {
        "draft": "Brouillon, pas encore publié",
        "active": "En vigueur",
        "retired": "Retiré"
      },
      "check": {
        "active": "Actif",
        "ended": "Terminé"
      },
      "course": {
        "draft": "Brouillon, pas encore publiée",
        "active": "Au catalogue",
        "inactive": "Désactivée"
      },
      "risk": {
        "proposed": "Proposé, pas encore au registre",
        "open": "Au registre",
        "closed": "Clôturé",
        "rejected": "Non inscrit au registre"
      }
    },
    "incident": {
      "major": "Incident majeur",
      "notices": "Notifications externes : envoyées : {sent}, à envoyer : {pending}, non requises : {notRequired}",
      "overdue": "En retard : {n}"
    },
    "incidentStatus": {
      "new": "Nouveau",
      "triaged": "Trié",
      "in_progress": "En cours",
      "awaiting_sign_off": "En attente de validation",
      "closed": "Clôturé",
      "rejected": "Classé sans suite",
      "duplicate": "Doublon"
    },
    "responsibility": {
      "provider": "Prestataire",
      "client": "Nous",
      "shared": "Partagée",
      "not_applicable": "Sans objet"
    },
    "requirements": {
      "1": "1. Installer et maintenir des contrôles de sécurité réseau",
      "2": "2. Appliquer des configurations sécurisées à tous les composants du système",
      "3": "3. Protéger les données de compte stockées",
      "4": "4. Protéger les données de titulaires de carte par une cryptographie forte lors de leur transmission sur des réseaux publics ouverts",
      "5": "5. Protéger tous les systèmes et réseaux contre les logiciels malveillants",
      "6": "6. Développer et maintenir des systèmes et logiciels sécurisés",
      "7": "7. Restreindre l’accès aux composants du système et aux données de titulaires de carte selon le besoin d’en connaître",
      "8": "8. Identifier les utilisateurs et authentifier l’accès aux composants du système",
      "9": "9. Restreindre l’accès physique aux données de titulaires de carte",
      "10": "10. Journaliser et surveiller tous les accès aux composants du système et aux données de titulaires de carte",
      "11": "11. Tester régulièrement la sécurité des systèmes et des réseaux",
      "12": "12. Soutenir la sécurité de l’information par des politiques et des programmes organisationnels"
    }
  }
} satisfies Record<Locale, unknown>;
