import type { Wording } from './types.js';

// French typography: a no-break space (U+00A0) before « : », a narrow
// no-break space (U+202F) before « ? » (wording.spec.ts checks both).
export const fr: Wording = {
  dir: 'ltr',
  greeting: 'Bonjour,',
  open: 'Ouvrir dans Trustline',
  colon: ' : ',
  overdue: 'en retard',
  days: {
    zero: '{count} jour',
    one: '{count} jour',
    two: '{count} jours',
    few: '{count} jours',
    many: '{count} jours',
    other: '{count} jours',
  },
  immediate: {
    incident_reported: {
      subject: 'Incident grave déclaré : {reference}',
      body: 'Un incident grave, {reference}, a été déclaré dans un périmètre dont vous assurez le tri.',
    },
    incident_handed_over: {
      subject: 'Incident grave confié à votre service : {reference}',
      body: 'Un incident grave, {reference}, a été confié à un service dont vous traitez les incidents.',
    },
    sentinel_flagged: {
      subject: 'L’incident {reference} est désormais un événement sentinelle',
      body: 'L’incident {reference} a été qualifié d’événement sentinelle. Sa clôture devra être validée par une deuxième personne.',
    },
    incident_assigned: {
      subject: 'L’incident {reference} vous est attribué',
      body: 'L’incident {reference} vous a été attribué.',
    },
    sign_off_requested: {
      subject: 'Validation demandée : incident {reference}',
      body: 'La clôture de l’incident {reference} attend la validation d’une deuxième personne. Vous pouvez la donner.',
    },
    document_step_review: {
      subject: 'Le document {number} attend votre vérification',
      body: 'Le document {number}, version {version}, attend votre vérification.',
    },
    document_step_approve: {
      subject: 'Le document {number} attend votre approbation',
      body: 'Le document {number}, version {version}, attend votre approbation.',
    },
    review_approval_requested: {
      subject: 'Document {number} : une révision sans modification attend votre signature',
      body: 'Le responsable du document {number} a confirmé lors de sa révision périodique qu’il n’a pas besoin de modification. Sa prochaine révision n’est fixée qu’après votre signature.',
    },
    signing_pin_set: {
      subject: 'Votre code de signature a été défini',
      body: 'Un code de signature a été défini pour votre compte Trustline, et vos autres sessions ont été fermées. Si ce n’était pas vous, prévenez aussitôt votre administrateur.',
    },
    signing_pin_changed: {
      subject: 'Votre code de signature a été modifié',
      body: 'Le code de signature de votre compte Trustline a été modifié, et vos autres sessions ont été fermées. Si ce n’était pas vous, prévenez aussitôt votre administrateur.',
    },
    signing_pin_reset: {
      subject: 'Votre code de signature a été réinitialisé',
      body: 'Un administrateur a réinitialisé le code de signature de votre compte Trustline, et vous avez été déconnecté. Reconnectez-vous pour en définir un nouveau.',
    },
    two_factor_reset: {
      subject: 'Votre connexion en deux étapes a été réinitialisée',
      body: 'Un administrateur a réinitialisé la connexion en deux étapes de votre compte Trustline : votre application d’authentification et vos codes de récupération ne fonctionnent plus, et toutes vos sessions ont été déconnectées. Si vous l’avez demandé, réactivez-la à votre prochaine connexion. Sinon, prévenez tout de suite votre administrateur.',
    },
    password_changed: {
      subject: 'Votre mot de passe Trustline a été modifié',
      body: 'Le mot de passe de votre compte Trustline vient d’être modifié avec un lien, et toutes vos sessions ont été déconnectées. Si c’était vous, il n’y a rien à faire. Sinon, prévenez tout de suite votre administrateur : quelqu’un d’autre a peut-être utilisé le lien.',
    },
    signing_pin_locked: {
      subject: 'La signature par votre code est bloquée',
      body: 'Après trop de codes de signature erronés, la signature par votre code est bloquée dans Trustline, et la session où ils ont été saisis a été fermée. Demandez à votre administrateur de réinitialiser votre code ; si ce n’était pas vous, dites-le-lui.',
    },
    data_export_requested: {
      subject: "Une exportation complète des données de votre établissement a été demandée",
      body: "Une exportation complète des données de votre établissement a été demandée. Elle doit être approuvée par une deuxième personne avant d’être préparée. Ouvrez Trustline pour voir qui l’a demandée ; si vous ne l’attendiez pas, refusez-la.",
    },
    data_export_approved: {
      subject: "Une exportation complète des données de votre établissement a été approuvée",
      body: "Une exportation complète des données de votre établissement a été approuvée et est en cours de préparation. Ouvrez Trustline pour voir qui l’a approuvée.",
    },
    data_export_refused: {
      subject: "Une exportation complète des données de votre établissement a été refusée",
      body: "Une demande d’exportation complète des données de votre établissement a été refusée. Aucun fichier n’a été créé. Ouvrez Trustline pour en voir le motif.",
    },
    data_export_cancelled: {
      subject: "Une exportation complète des données de votre établissement a été annulée",
      body: "Une demande d’exportation complète des données de votre établissement a été annulée par la personne qui l’avait faite. Aucun fichier n’a été créé.",
    },
    data_export_lapsed: {
      subject: "Une demande d’exportation complète des données a expiré",
      body: "Une demande d’exportation complète des données de votre établissement n’a pas été approuvée dans les 7 jours et a expiré. Aucun fichier n’a été créé.",
    },
    data_export_ready: {
      subject: "L’exportation complète des données de votre établissement est prête",
      body: "L’exportation complète des données de votre établissement est prête. La personne qui l’a demandée et celle qui l’a approuvée peuvent la télécharger dans Trustline, jusqu’à 5 fois dans les 7 jours.",
    },
    data_export_downloaded: {
      subject: "L’exportation complète des données de votre établissement a été téléchargée",
      body: "L’exportation complète des données de votre établissement a été téléchargée. Ouvrez Trustline pour voir qui l’a téléchargée.",
    },
    data_export_failed: {
      subject: "L’exportation complète des données de votre établissement n’a pas pu être préparée",
      body: "L’exportation complète des données de votre établissement n’a pas pu être préparée, malgré plusieurs tentatives. Vous pouvez en demander une nouvelle.",
    },
    contract_ending: {
      subject: "Le contrat de votre établissement prend fin le {day}",
      body: "Le contrat de votre établissement avec Trustline prend fin le {day}. Vous pouvez en exporter les données d’ici là, depuis Administration, « Exportation des données ».",
    },
    audit_chain_head: {
      subject: 'Journal d’audit : le sceau de la semaine',
      body: 'Le journal d’audit de votre établissement a été vérifié le {day} : il est intact jusqu’à l’entrée {count}. Le sceau de cette entrée est :',
      keep: 'Conservez ce message : si une entrée jusqu’à celle-ci était un jour modifiée, supprimée ou ajoutée après coup, ce sceau ne correspondrait plus.',
    },
    risk_escalated: {
      subject: 'Risque extrême remonté : {reference}',
      body: 'Le risque {reference}, de niveau {band}, a été remonté à un comité. Vous recevez ce message parce que vous en êtes membre ou propriétaire du risque. Ouvrez-le dans Trustline pour en voir le motif.',
    },
    risk_step_assigned: {
      subject: 'Une étape de risque à décider : {reference}',
      body: 'Une étape de l’acceptation ou de la clôture du risque {reference} attend votre décision.',
    },
    report_pack_to_sign: {
      subject: 'En attente de votre signature : dossier de comité {number}',
      body: 'Le dossier de comité {number} vous a été envoyé pour signature, au titre de la présidence du comité. Ouvrez-le dans Trustline pour le lire et le signer, ou le renvoyer.',
    },
    committee_meeting_scheduled: {
      subject: "Réunion de comité {reference} le {day}",
      body: "La réunion de comité {reference} est prévue le {day}. Vous recevez ce message parce que vous siégez au comité. Ouvrez-la dans Trustline pour voir l’ordre du jour.",
    },
    committee_meeting_tomorrow: {
      subject: "La réunion de comité {reference} a lieu demain",
      body: "La réunion de comité {reference} a lieu demain, le {day}. Ouvrez-la dans Trustline pour voir l’ordre du jour et les actions à suivre.",
    },
    committee_minutes_signed: {
      subject: "Procès-verbal {reference} signé",
      body: "Le procès-verbal de la réunion de comité {reference} du {day} a été signé. Vous recevez ce message parce que vous avez assisté à la réunion. Ouvrez-le dans Trustline pour le lire et voir les actions qui en découlent.",
    },
    committee_minutes_to_sign: {
      subject: 'En attente de votre signature : procès-verbal {reference}',
      body: 'Le procès-verbal de la réunion de comité {reference} du {day} vous a été envoyé pour signature, au titre de la présidence du comité. Ouvrez-le dans Trustline pour le lire et le signer, ou le renvoyer.',
    },
    training_session_changed: {
      subject: 'La session de formation {reference} a changé',
      body: 'L’horaire ou le lieu de la session de formation {reference} ({code}) a changé. Vous recevez ce message parce que vous êtes inscrit à cette session ou que vous l’animez. Ouvrez-la dans Trustline pour voir quand et où elle a lieu désormais.',
    },
    training_session_cancelled: {
      subject: 'La session de formation {reference} est annulée',
      body: 'La session de formation {reference} ({code}) est annulée. Vous recevez ce message parce que vous êtes inscrit à cette session ou que vous l’animez.',
    },
    investigation_step_assigned: {
      subject: "En attente de votre décision : enquête {reference}",
      body: "Une étape de l’approbation du rapport de l’enquête {reference} attend votre décision. Ouvrez-la dans Trustline pour lire le rapport et l’approuver ou le renvoyer, avec votre signature.",
    },
    sentinel_without_investigation: {
      subject: "Événement sentinelle {reference} : pas encore d’enquête",
      body: "L’événement sentinelle {reference} n’a pas encore d’enquête. Vous recevez ce message parce que vous gérez les enquêtes de son unité.",
    },
    sentinel_untracked_past_deadline: {
      subject: "Événement sentinelle {reference} : date limite passée sans enquête",
      body: "La date limite pour enquêter sur l’événement sentinelle {reference} était le {day}. Elle est passée et il n’y a toujours pas d’enquête. Vous recevez ce message parce que vous gérez les enquêtes de son unité.",
    },
    action_not_effective: {
      subject: "L’action {reference} n’a pas été efficace",
      body: "La vérification de l’efficacité de l’action {reference} a montré qu’elle n’a pas fonctionné, et aucune autre action n’a été choisie. Vous recevez ce message parce que vous gérez son origine. Ouvrez-la dans Trustline pour décider s’il faut faire davantage.",
    },
    provider_aoc_expired: {
      subject: 'Prestataire {reference} : attestation de conformité expirée',
      body: 'L’attestation de conformité PCI DSS du prestataire {reference} a expiré le {day}. Sa conformité doit être vérifiée à nouveau (PCI DSS 12.8.4). Vous recevez ce message parce que vous suivez les prestataires.',
    },
    provider_review_overdue: {
      subject: 'Prestataire {reference} : revue annuelle en retard',
      body: 'La revue annuelle du prestataire {reference} était due le {day} et n’a pas été enregistrée. Vous recevez ce message parce que vous suivez les prestataires.',
    },
    incident_notice_overdue: {
      subject: 'Incident {reference} : une notification externe est en retard',
      body: 'Une notification externe exigée par l’incident {reference} (réseau de cartes, acquéreur, banque cliente ou autorité) a dépassé son échéance et n’est pas enregistrée comme envoyée. Ouvrez l’incident dans Trustline pour l’enregistrer.',
    },
    control_check_due: {
      subject: "Contrôle périodique {reference} : à réaliser pour le {day}",
      body: "Le contrôle périodique {reference} est à réaliser pour le {day} et ne l’a pas encore été. Vous recevez ce message parce que vous le réalisez. Ouvrez-le dans Trustline pour en enregistrer le résultat.",
    },
    control_check_overdue: {
      subject: "Le contrôle périodique {reference} est en retard",
      body: "Le contrôle périodique {reference} était à réaliser pour le {day} et ne l’a pas été. Un contrôle manqué est un constat lors de l’évaluation. Vous recevez ce message parce que vous le réalisez ou gérez la conformité.",
    },
    control_check_review_due: {
      subject: "Contrôle périodique {reference} : en attente de votre signature",
      body: "Le contrôle périodique {reference} a été réalisé et attend votre revue et votre signature. Tant qu’il n’est pas signé, il ne fait pas preuve. Vous recevez ce message parce que vous le révisez.",
    },
    control_check_review_overdue: {
      subject: "Contrôle périodique {reference} : toujours pas signé",
      body: "Le contrôle périodique {reference} a été réalisé le {day} et attend depuis plus de {days} la signature de son réviseur. Tant qu’il n’est pas signé, il ne fait pas preuve. Vous recevez ce message parce que vous le révisez ou gérez la conformité.",
    },
    inventory_crypto_expiring: {
      subject: "La clé ou le certificat {reference} atteint sa date de fin le {day}",
      body: "La clé ou le certificat {reference} de l’inventaire PCI atteint sa date de fin (expiration ou cryptopériode) le {day}. Renouvelez-le ou remplacez-le d’ici là, et enregistrez la nouvelle date de fin dans Trustline. Vous recevez ce message parce que vous en êtes responsable ou tenez l’inventaire.",
    },
    inventory_crypto_expired: {
      subject: "La clé ou le certificat {reference} a atteint sa date de fin",
      body: "La clé ou le certificat {reference} de l’inventaire PCI a atteint sa date de fin (expiration ou cryptopériode) le {day} et est toujours enregistré comme en service. Remplacez-le ou retirez-le, et indiquez-le dans Trustline. Vous recevez ce message parce que vous en êtes responsable ou tenez l’inventaire.",
    },
  },
  bands: { low: 'Faible', medium: 'Moyen', high: 'Élevé', extreme: 'Extrême' },
  passwordResetSelf: {
    subject: "Réinitialiser votre mot de passe Trustline",
    body: "Quelqu’un a demandé la réinitialisation du mot de passe de votre compte Trustline chez {organization}. Si c’est vous, définissez un nouveau mot de passe avec ce lien. Sinon, ignorez cet e-mail : votre mot de passe reste le même.",
    open: "Définir un nouveau mot de passe",
    expires: "Le lien ne peut servir qu’une fois, dans les {count} minutes. Ne le donnez à personne. Définir un nouveau mot de passe vous déconnecte partout où vous êtes connecté.",
  },
  invitation: {
    subject: "Invitation à Trustline : définissez votre mot de passe",
    body: "{organization} vous a donné accès à Trustline. Définissez votre mot de passe avec ce lien pour vous connecter la première fois.",
    open: "Définir votre mot de passe",
    expires: "Le lien ne peut servir qu’une fois, dans les {count} heures. Ne le donnez à personne. Si vous ne l’attendiez pas, prévenez votre établissement.",
  },
  passwordReset: {
    subject: "Définir un nouveau mot de passe pour Trustline",
    body: "Un administrateur de votre établissement a demandé que vous définissiez un nouveau mot de passe pour Trustline. Votre mot de passe reste le même tant que vous n’en avez pas défini un nouveau avec ce lien.",
    open: "Définir un nouveau mot de passe",
    expires: "Le lien ne peut servir qu’une fois, dans les {count} heures. Ne le donnez à personne. Si vous ne l’attendiez pas, prévenez votre établissement et connectez-vous comme d’habitude : rien n’a changé.",
  },
  signInCode: {
    subject: 'Votre code de connexion à Trustline',
    body: 'Votre code de connexion est {code}.',
    expires: 'Il ne peut servir qu’une fois, dans les {count} minutes. Ne le communiquez à personne. Si vous n’avez pas tenté de vous connecter à l’instant, quelqu’un d’autre connaît votre mot de passe : prévenez l’établissement qui vous a donné cet accès.',
    footer: 'Vous recevez cet e-⁠mail car vous disposez d’un accès d’évaluateur externe à Trustline pour {organization}.',
  },
  connectionTest: {
    subject: 'Message de test de Trustline',
    body: 'Ceci est un message de test de Trustline. L’équipe de Trustline l’a envoyé pour vérifier que les e-mails de {organization} parviennent à cette adresse. Aucune action n’est nécessaire.',
    footer: 'Vous recevez cet e-mail car un membre de l’équipe de Trustline a envoyé un message de test à cette adresse.',
  },
  weekly: {
    subject: 'Prises de connaissance en retard cette semaine',
    body: 'Des personnes de vos équipes n’ont pas confirmé à temps leur prise de connaissance de certains documents.',
    overdue: 'Prises de connaissance en retard : {overdue}',
    people: 'Personnes concernées : {people}',
    open: 'Voir le détail dans Trustline',
    stepsSubject: 'Étapes d’approbation en retard cette semaine',
    bothSubject: 'Prises de connaissance et étapes d’approbation en retard cette semaine',
    openSteps: 'Voir les étapes en retard dans Trustline',
    stepsBody: 'Certaines étapes d’approbation des documents que vous gérez ont dépassé leur échéance.',
    stepsOverdue: 'Étapes d’approbation en retard : {count}',
  },
  weeklyInvestigations: {
    subject: "Enquêtes en retard",
    subjectUntracked: "Événements sentinelles sans enquête",
    subjectBoth: "Enquêtes en retard et événements sentinelles sans enquête",
    body: "Voici le décompte hebdomadaire, dans votre périmètre, des enquêtes dont l’échéance est passée et des événements sentinelles dont la date limite est passée sans enquête.",
    overdue: "Enquêtes en retard : {count}",
    untracked: "Événements sentinelles dont la date limite est passée sans enquête : {count}",
    open: "Voir les enquêtes en retard",
  },
  weeklyPackUnsent: {
    subject: "Le dossier de comité {number} est toujours un brouillon",
    body: "Le dossier de comité {number} a été préparé et n’a pas encore été envoyé à la présidence du comité. Vous recevez ce message parce que vous préparez les dossiers de comité.",
    days: "Jours depuis sa préparation : {count}",
    open: "Ouvrir le dossier",
  },
  weeklyActions: {
    subject: "Actions en retard",
    body: "Voici le décompte hebdomadaire des actions de vos unités dont l’échéance est largement dépassée.",
    overdue: "Actions en retard : {count}",
    days: "Comptées au-delà de ce nombre de jours de retard : {count}",
    open: "Voir les actions en retard",
  },
  weeklyTraining: {
    subject: 'Formations en retard cette semaine',
    body: 'Des personnes de vos équipes ont des formations en retard ou expirées.',
    overdue: 'En retard ou expirées : {count}',
    open: 'Voir qui dans Trustline',
  },
  weeklyRisks: {
    subject: 'Revues de risques et actions en retard cette semaine',
    body: 'Des risques que vous gérez ont des revues ou des actions dont l’échéance est passée.',
    reviewsOverdue: 'Revues de risques en retard : {count}',
    actionsOverdue: 'Actions en retard : {count}',
    stepsOverdue: 'Étapes d’acceptation et de clôture en retard : {count}',
    open: 'Voir les revues à faire dans Trustline',
  },
  daily: {
    subject: 'Ce qui vous attend dans Trustline : {day}',
    intro: 'Voici ce qui vous attend aujourd’hui.',
    acknowledge: 'Documents dont vous devez confirmer la prise de connaissance : {count}',
    approve: 'Documents à vérifier ou à approuver : {count}',
    stepsOverdue: 'Étapes d’approbation en retard dans les documents que vous gérez : {count}',
    reviews: 'Révisions périodiques à faire : {count}',
    incidents: 'Incidents qui vous sont attribués : {count}',
    incidentsOverdue: 'Dont en retard : {count}',
    riskReviews: 'Risques à revoir : {count}',
    actionsDue: 'Actions à échéance : {count}',
    trainingDue: 'Formations à suivre : {count}',
    trainingExpiring: 'Formations arrivant à expiration dans les 60 jours : {count}',
    trainingSessions: 'Sessions de formation dans les 7 prochains jours : {count}',
    trainingToSignOff: 'Sessions de formation à clôturer : {count}',
    trainingOutOfAttempts: 'Formations dont des personnes ont épuisé leurs tentatives de quiz : {count}',
    trainingRevised: 'Formations dont un document lié a été révisé depuis leur version en vigueur : {count}',
    checksDue: 'Vérifications d’efficacité à faire : {count}',
    providers: 'Prestataires dont l’attestation ou la revue annuelle arrive à échéance dans les 30 jours ou est dépassée : {count}',
    riskProposals: 'Risques proposés au registre : {count}',
    riskSteps: 'Étapes de risques à décider : {count}',
    more: 'Et {count} de plus dans Trustline.',
    open: 'Ouvrir Trustline',
  },
  footer: {
    alwaysAuditSeal: 'Les administrateurs reçoivent toujours par e-⁠mail le sceau hebdomadaire du journal d’audit, quels que soient leurs réglages.',
    member: 'Vous recevez cet e-mail en tant que membre de {organization} dans Trustline.',
    noDetails: 'Les e-mails de Trustline ne contiennent aucun détail sur l’incident ou le document : connectez-vous pour les voir.',
    unsubscribeImmediate: 'Ne plus recevoir ces e-mails immédiats',
    unsubscribeDigest: 'Ne plus recevoir ces e-mails de synthèse',
    preferences: 'Modifier vos préférences d’e-mail',
  },
  page: {
    title: 'E-mails de Trustline',
    confirmImmediate: 'Ne plus recevoir les e-mails immédiats de Trustline ?',
    confirmDigest: 'Ne plus recevoir les e-mails de synthèse quotidiens et hebdomadaires de Trustline ?',
    button: 'Ne plus recevoir ces e-mails',
    doneImmediate: 'Vous ne recevrez plus les e-mails immédiats.',
    doneDigest: 'Vous ne recevrez plus les e-mails de synthèse.',
    turnBackOn: 'Vous pouvez les réactiver dans Trustline, dans vos préférences d’e-mail.',
    alwaysOn: 'Les alertes d’incidents graves et d’événements sentinelles, pour celles et ceux qui les trient, et les étapes d’approbation qui vous sont attribuées sont toujours envoyées : d’autres en dépendent.',
    invalid: 'Ce lien n’est pas valide ou a expiré. Vous pouvez modifier vos préférences d’e-mail dans Trustline.',
  },
};
