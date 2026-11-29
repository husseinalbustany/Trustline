import { sql } from 'drizzle-orm';
import type { Database } from '../database/client.js';
import type { CertificateDelivery } from '../database/schema.js';
import { escapeHtml } from '../email/render.js';
import { MailFailure, type MailSender } from '../email/sender.js';
import type { MailConfig } from '../email/config.js';
import { SUPPORTED_LOCALES, type Locale } from '../i18n/locales.js';
import { wordDay } from '../i18n/dates.js';

type CertificateWording = {
  subject: string;
  /** Paragraphs: {name}, {identifier}, {day}, {keysUrl}, {sha256}, {file}. */
  body: string[];
  signOff: string;
};

const WORDING: Record<Locale, CertificateWording> = {
  en: {
    subject: 'Deletion certificate for {identifier}',
    body: [
      'Dear {name},',
      'At the end of its contract, Trustline deleted the data of your organization ({identifier}) on {day}.',
      'Attached are the deletion certificate ({file}) and Trustline’s signature of it ({file}.sig). The certificate gives the number of rows deleted from each table, the audit trail’s last signed checkpoint, the day the last backup holding the data expires, and what Trustline keeps.',
      'To check the signature, follow “After the contract ends” in the README of your data export, with the key Trustline publishes at {keysUrl}.',
      'The certificate’s SHA-256 fingerprint: {sha256}',
    ],
    signOff: 'Trustline',
  },
  ar: {
    subject: 'شهادة حذف بيانات {identifier}',
    body: [
      'السيد/السيدة {name}،',
      'عند انتهاء العقد، حذفت Trustline بيانات منشأتكم ({identifier}) بتاريخ {day}.',
      'تجدون مرفقًا شهادة الحذف ({file}) وتوقيع Trustline عليها ({file}.sig). وتذكر الشهادة عدد الصفوف المحذوفة من كل جدول، وآخر نقطة تحقق موقّعة في سجل التدقيق، واليوم الذي تنتهي فيه صلاحية آخر نسخة احتياطية تحوي البيانات، وما تحتفظ به Trustline.',
      'للتحقق من التوقيع، اتبعوا قسم «بعد انتهاء العقد» في ملف README المرفق بتصدير بياناتكم، بالمفتاح الذي تنشره Trustline على {keysUrl}.',
      'بصمة SHA-256 للشهادة: {sha256}',
    ],
    signOff: 'Trustline',
  },
  fr: {
    subject: 'Certificat de suppression pour {identifier}',
    body: [
      'Bonjour {name},',
      'À la fin de son contrat, Trustline a supprimé les données de votre organisation ({identifier}) le {day}.',
      'Vous trouverez ci-joint le certificat de suppression ({file}) et la signature qu’en a faite Trustline ({file}.sig). Le certificat indique le nombre de lignes supprimées de chaque table, le dernier point de contrôle signé de la piste d’audit, le jour où expire la dernière sauvegarde contenant les données, et ce que Trustline conserve.',
      'Pour vérifier la signature, suivez « Après la fin du contrat » dans le README de votre export de données, avec la clé que Trustline publie à {keysUrl}.',
      'Empreinte SHA-256 du certificat : {sha256}',
    ],
    signOff: 'Trustline',
  },
};

/** Every language has the same keys and the same number of paragraphs (certificate-mail.spec.ts). */
export const CERTIFICATE_MAIL_WORDING = WORDING;

export type CertificateMail = {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments: { filename: string; content: Buffer; contentType: string }[];
};

/** The certificate's file name, as the command line writes it. */
export const certificateFile = (tenantId: string) => `deletion-certificate-${tenantId}.json`;

/** The mail that carries a deletion certificate to the client's contract contact, in the client's language. */
export function certificateMail(input: {
  locale: string;
  tenantId: string;
  identifier: string;
  deletedOn: string;
  contact: { name: string; email: string };
  certificateText: string;
  signature: unknown;
  sha256: string;
  keysUrl: string;
}): CertificateMail {
  const locale: Locale = (SUPPORTED_LOCALES as readonly string[]).includes(input.locale) ? (input.locale as Locale) : 'en';
  const w = WORDING[locale];
  const file = certificateFile(input.tenantId);
  const fill = (t: string) =>
    t
      .replaceAll('{name}', input.contact.name)
      .replaceAll('{identifier}', input.identifier)
      .replaceAll('{day}', wordDay(input.deletedOn, locale))
      .replaceAll('{keysUrl}', input.keysUrl)
      .replaceAll('{sha256}', input.sha256)
      .replaceAll('{file}', file);
  const paragraphs = [...w.body.map(fill), w.signOff];
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  return {
    to: input.contact.email,
    // One line: nothing written by a person can break the header.
    subject: fill(w.subject).replace(/[\r\n]+/g, ' '),
    text: `${paragraphs.join('\n\n')}\n`,
    html: `<!doctype html><html lang="${locale}" dir="${dir}"><body>${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}</body></html>`,
    attachments: [
      { filename: file, content: Buffer.from(input.certificateText, 'utf8'), contentType: 'application/json' },
      { filename: `${file}.sig`, content: Buffer.from(`${JSON.stringify(input.signature, null, 2)}\n`, 'utf8'), contentType: 'application/json' },
    ],
  };
}

/** Where Trustline publishes its keys. */
export const keysUrlOf = (webBaseUrl: string) => `${webBaseUrl.replace(/\/+$/, '')}/api/v1/audit/keys`;

/**
 * Sends a done deletion's certificate to the contract contact recorded on
 * it, after its transaction has committed (never from inside it: a mail
 * cannot be taken back), and records how it went on the deletion:
 * `sent`; `kept` when no mail service is configured (outbox mode), for
 * staff to send by hand; `failed` with the error's code, never its text.
 * Run as the owner (the command line) or the platform role (the portal's
 * "send again").
 */
export async function deliverCertificate(
  db: Database,
  deletionId: string,
  sender: MailSender | null,
  config: Pick<MailConfig, 'from' | 'webBaseUrl'>,
): Promise<CertificateDelivery> {
  const { rows } = await db.execute<{
    tenant_id: string;
    status: string;
    certificate_text: string | null;
    certificate_sha256: string | null;
    signature: unknown;
    certificate_to: { name: string; email: string } | null;
    certificate_delivery: CertificateDelivery | null;
    deleted_on: string | null;
    slug: string;
    default_locale: string;
  }>(sql`
    select d.target_tenant_id as tenant_id, d.status::text as status, d.certificate_text, d.certificate_sha256, d.signature,
           d.certificate_to, d.certificate_delivery, d.certificate ->> 'deletedOn' as deleted_on, t.slug, t.default_locale
    from client_deletions d join tenants t on t.id = d.target_tenant_id
    where d.id = ${deletionId}`);
  const d = rows[0];
  if (!d || d.status !== 'done' || !d.certificate_text || !d.certificate_sha256 || !d.deleted_on) {
    throw new Error('no certificate to send: the deletion is not done');
  }
  if (!d.certificate_to) throw new Error('no contract contact recorded for this deletion');
  const attempts = (d.certificate_delivery?.attempts ?? 0) + 1;
  const mail = certificateMail({
    locale: d.default_locale,
    tenantId: d.tenant_id,
    identifier: d.slug,
    deletedOn: d.deleted_on,
    contact: d.certificate_to,
    certificateText: d.certificate_text,
    signature: d.signature,
    sha256: d.certificate_sha256,
    keysUrl: keysUrlOf(config.webBaseUrl),
  });
  let delivery: CertificateDelivery;
  if (!sender || sender.mode !== 'smtp') {
    delivery = { status: 'kept', at: new Date().toISOString(), attempts, code: null };
  } else {
    const domain = config.from.address.split('@')[1] ?? 'trustline.invalid';
    try {
      await sender.send({
        tenantId: d.tenant_id,
        queueId: deletionId,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        messageId: `<deletion-certificate-${deletionId}-${attempts}@${domain}>`,
        headers: {},
        attachments: mail.attachments,
      });
      delivery = { status: 'sent', at: new Date().toISOString(), attempts, code: null };
    } catch (error) {
      delivery = { status: 'failed', at: new Date().toISOString(), attempts, code: error instanceof MailFailure ? error.code : 'unknown' };
    }
  }
  await db.execute(sql`update client_deletions set certificate_delivery = ${JSON.stringify(delivery)}::jsonb where id = ${deletionId}`);
  return delivery;
}
