import { CircleCheck, OctagonAlert } from "lucide-react";
import type { ReactNode } from "react";
import { can } from "@/components/shell/session";
import type { Dictionary } from "@/i18n/dictionaries";
import { clockOf, dateTimeFormat, fill, numberFormat, pluralFormat, shareFormat } from "@/lib/format";
import type { Session } from "@/lib/identity";
import type { Localized } from "@/lib/localized";
import type { Measure } from "@/lib/reports";
import { yearTo } from "@/lib/wall";
import { Blank, Dates, Heat, Months, NoShares, Parts, Shares, Strokes, Trend } from "./wall-art";
import { looksAfterDocuments, type Dated, type Feature, type Got } from "./wall-data";

export type WallText = Dictionary["dashboard"]["wall"];
type Bit = { text: string; late?: boolean };

/**
 * What one panel shows: a figure, a few words on it, a drawing and lines
 * under it. `none`: the feature holds nothing yet. `split`: the drawing
 * stands beside the words where the panel is wide enough.
 */
export type Panel =
  | { state: "loading" | "failed" | "none"; art: ReactNode }
  | { state: "live"; figure?: string; late?: boolean; bits: Bit[]; art: ReactNode; lines?: ReactNode[]; split?: boolean };

/** Shares worth following month by month, the first with enough months behind it. */
const TRENDS = ["incidents.triaged_on_time", "policies.acknowledged", "training.compliance", "investigations.on_time"];

export function panelOf(
  feature: Feature,
  {
    got,
    dated,
    late,
    lang,
    today,
    session,
    t,
    clock,
    measureNames,
    inLang,
    unit,
  }: {
    got: Got;
    dated: Dated[];
    late: number;
    lang: string;
    today: string;
    session: Session;
    t: WallText;
    clock: Dictionary["dashboard"]["clock"];
    measureNames: Dictionary["reports"]["measures"];
    inLang: (text: Localized | null | undefined) => string;
    /** The one unit whose reports are read, for who does not read them all. */
    unit: string | null;
  },
): Panel {
  const s = t.says;
  const n = numberFormat(lang);
  const percent = shareFormat(lang);
  const plural = pluralFormat(lang);
  const ofUnit: Bit[] = unit ? [{ text: unit }] : [];
  const count = (text: string, value: number) => fill(text, { count: n.format(value) });
  /** A bit that is only said when there is something to say. */
  const some = (text: string, value: number | undefined, isLate = false): Bit[] => (value ? [{ text: count(text, value), late: isLate }] : []);
  const lateBit: Bit[] = some(s.late, late, true);
  const own = dated.filter((d) => d.feature === feature);
  const dates = <Dates dated={own} />;
  const live = (rest: Omit<Extract<Panel, { state: "live" }>, "state" | "late">): Panel => ({ state: "live", late: late > 0, ...rest });
  /** Still on its way, failed, or nothing recorded: the drawing stands there unlit. */
  const wait = (art: ReactNode, ...reads: unknown[]): Panel | null =>
    reads.includes(null) ? { state: "failed", art } : reads.includes(undefined) ? { state: "loading", art } : null;
  const none = (art: ReactNode): Panel => ({ state: "none", art });

  switch (feature) {
    case "incidents": {
      const { reports, everyReport } = got;
      const off = <Months counts={null} />;
      if (!reports || !everyReport) return wait(off, reports, everyReport)!;
      if (everyReport.total === 0) return none(off);
      const months = got.months ? yearTo(today.slice(0, 7)).map((m) => got.months!.rows.find((r) => r.key === m)?.count ?? 0) : null;
      // Someone who only reports is sent no deadline, so nothing is said of lateness.
      const handles = can(session, "incidents.triage") || can(session, "incidents.view");
      return live({
        figure: n.format(reports.open),
        bits: [{ text: plural(s.open, reports.open) }, ...(late > 0 ? lateBit : handles ? [{ text: s.lateNone }] : []), ...(months ? [] : some(s.toSort, reports.awaitingTriage))],
        art: months ? (
          <Months counts={months} late={late > 0} />
        ) : (
          <Parts
            parts={[
              { count: reports.open - reports.awaitingTriage, tone: "lit" },
              { count: reports.awaitingTriage, tone: "rest" },
            ]}
          />
        ),
        lines: months ? [count(s.year, months.reduce((a, b) => a + b, 0)), ...ofUnit.map((b) => b.text)] : [],
        split: true,
      });
    }
    case "policies": {
      const d = got.documents;
      const off = <Strokes percent={0} />;
      if (!d) return wait(off, d)!;
      if (d.active === 0) return none(off);
      const a = d.acknowledgement;
      // Over those already due; before any is, over everyone asked.
      const read = a?.percent ?? a?.live.percent ?? null;
      const soon = looksAfterDocuments(session) ? some(s.reviewSoon, d.dueWithin30Days) : [];
      return read !== null && a
        ? live({ figure: percent(read), bits: [{ text: s.read }, { text: count(s.inForceCount, d.active) }, ...lateBit, ...soon], art: <Strokes percent={read} low={read < a.target} /> })
        : live({ figure: n.format(d.active), bits: [{ text: s.inForce }, ...some(s.toRead, d.awaitingMyAcknowledgement), ...lateBit, ...soon], art: dates });
    }
    case "training": {
      const { training, courses, mine } = got;
      const off = <NoShares />;
      const manages = can(session, "training.view") || can(session, "training.manage");
      const waiting = manages ? wait(off, training, courses) : wait(off, mine);
      if (waiting) return waiting;
      if (manages && training && courses) {
        const { value, target } = training.measure;
        if (value === null) return courses.items.length === 0 ? none(off) : live({ figure: n.format(courses.items.length), bits: [{ text: s.courses }, { text: s.trainedNone }, ...lateBit], art: dates });
        // The organization's own row says what the figure says already.
        const units = training.rows.filter((r) => training.rows.length === 1 || r.counted < training.total.counted);
        const rows = units.slice(0, 4).map((r) => ({ key: r.key, name: inLang(training.names[r.key]), share: r.share ?? 0, text: percent(r.share ?? 0), low: (r.share ?? 0) < target }));
        return live({
          figure: percent(value),
          bits: [{ text: s.trained }, { text: fill(s.target, { value: percent(target) }) }, ...lateBit],
          art: rows.length > 0 ? <Shares rows={rows} /> : <Strokes percent={value} low={value < target} />,
        });
      }
      const items = mine?.items ?? [];
      return items.length === 0 ? none(off) : live({ figure: n.format(items.filter((x) => x.state !== "completed" && x.state !== "withdrawn").length), bits: [{ text: s.toDo }, ...lateBit], art: dates });
    }
    case "investigations": {
      const { investigations, underWay, inReview } = got;
      if (!investigations || !underWay || !inReview) return wait(<Dates />, investigations, underWay, inReview)!;
      if (investigations.total === 0) return none(<Dates />);
      return live({
        figure: n.format(underWay.total + inReview.total),
        bits: [{ text: s.underWay }, ...(late > 0 ? lateBit : [{ text: s.lateNone }]), ...some(s.inReview, inReview.total)],
        art: dates,
      });
    }
    case "actions": {
      const tracked = session.tenant.modules.includes("actions");
      const waiting = wait(<Blank />, tracked ? got.actions : got.myActions);
      if (waiting) return waiting;
      const c = got.actions
        ? { open: got.actions.views.all, ever: got.actions.totals?.all ?? got.actions.views.all, late: got.actions.states.overdue, soon: got.actions.states.due_soon, check: got.actions.states.awaiting_check }
        : { open: got.myActions!.open, ever: got.myActions!.open, late: got.myActions!.overdue, soon: got.myActions!.dueSoon, check: 0 };
      if (c.ever === 0) return none(<Blank />);
      return live({
        figure: n.format(c.open),
        bits: [{ text: plural(s.actionsOpen, c.open) }, ...(late > 0 ? lateBit : [{ text: s.lateNone }]), ...some(s.dueSoon, c.soon), ...some(s.toCheck, c.check)],
        art: (
          <Parts
            parts={[
              { count: Math.max(0, c.open - c.late - c.soon), tone: "lit" },
              { count: c.soon, tone: "wait" },
              { count: c.late, tone: "late" },
              { count: c.check, tone: "rest" },
            ]}
          />
        ),
      });
    }
    case "risks": {
      const { risks, riskMap } = got;
      const off = <Heat map={null} write={String} />;
      if (!risks || !riskMap) return wait(off, risks, riskMap)!;
      if (risks.openRisks === 0) return none(off);
      return live({
        figure: n.format(risks.highAndExtreme),
        bits: [{ text: s.high }, { text: count(s.ofRisks, risks.openRisks) }, ...lateBit],
        art: <Heat map={riskMap} write={(x) => n.format(x)} />,
        lines: [s.map],
        split: true,
      });
    }
    case "committees": {
      const list = got.committees;
      if (!list) return wait(<Dates />, list)!;
      if (list.items.length === 0) return none(<Dates />);
      const next = list.items.flatMap((c) => (c.nextMeeting && c.nextMeeting.meetingOn >= today ? [{ on: c.nextMeeting.meetingOn, name: inLang(c.name) }] : [])).sort((a, b) => (a.on < b.on ? -1 : 1))[0];
      const day = next && new Date(`${next.on}T00:00:00Z`);
      return day
        ? live({ figure: dateTimeFormat(lang, "UTC", { day: "numeric" }).format(day), bits: [{ text: dateTimeFormat(lang, "UTC", { month: "long" }).format(day) }, { text: s.meeting }], art: dates, lines: own.some((d) => d.state === "coming") ? [] : [next.name] })
        : live({ figure: n.format(list.items.length), bits: [{ text: s.committees }, { text: s.meetingNone }], art: dates });
    }
    case "reports": {
      const list = got.measures;
      const off = <NoShares />;
      if (!list) return wait(off, list)!;
      const now = list.measures.filter((m) => m.current && m.current.value !== null);
      if (now.length === 0) return none(off);
      const nameOf = (m: Measure) => (measureNames as Record<string, { name: string } | undefined>)[m.code]?.name ?? m.code;
      const followed = TRENDS.flatMap((code) => now.filter((m) => m.code === code)).find((m) => m.target !== null && m.months.filter((x) => x.value !== null && x.month !== m.current!.month).length >= 2);
      if (followed) {
        const values = [...followed.months.filter((x) => x.value !== null && x.month !== followed.current!.month).map((x) => x.value!), followed.current!.value!];
        return live({
          figure: percent(values.at(-1)!),
          bits: [...ofUnit, { text: nameOf(followed) }, { text: fill(s.target, { value: percent(followed.target!) }) }],
          art: <Trend values={values} target={followed.target!} low={followed.current!.met === false} />,
        });
      }
      // Too few months for a line yet: this month's measures, those off target first.
      const judged = now.filter((m) => m.current!.met !== null).sort((a, b) => Number(a.current!.met) - Number(b.current!.met));
      if (judged.length === 0) return none(off);
      const value = (m: Measure) => {
        const v = m.current!.value!;
        if (m.valueUnit === "percent") return percent(v);
        if (m.valueUnit !== "seconds") return n.format(v);
        const { unit, time } = clockOf(v);
        return fill(clock[unit], { time });
      };
      return live({
        figure: `${n.format(judged.filter((m) => m.current!.met).length)}/${n.format(judged.length)}`,
        bits: [{ text: s.onTarget }, ...ofUnit],
        art: (
          <ul className="wall-marks">
            {judged.slice(0, 4).map((m) => (
              <li key={m.code} data-met={m.current!.met}>
                {m.current!.met ? <CircleCheck aria-hidden /> : <OctagonAlert aria-hidden />}
                <span>{nameOf(m)}</span>
                <b>{value(m)}</b>
              </li>
            ))}
          </ul>
        ),
      });
    }
    case "compliance": {
      const { checks, checksDone } = got;
      if (!checks) return wait(<Dates />, checks)!;
      if (checks.total === 0) return none(<Dates />);
      const share = checksDone?.onTimePercent ?? null;
      return live({
        figure: share === null ? n.format(checks.total) : percent(share),
        bits: [{ text: share === null ? s.checks : s.checked }, ...(late > 0 ? lateBit : [{ text: s.lateNone }])],
        art: dates,
      });
    }
    case "providers": {
      const list = got.providers;
      if (!list) return wait(<Dates />, list)!;
      if (list.total === 0) return none(<Dates />);
      return live({ figure: n.format(list.total), bits: [{ text: s.providers }, ...lateBit, ...some(s.reviewSoon, own.filter((d) => d.state === "coming" && d.days <= 30).length)], art: dates });
    }
    case "inventory": {
      const { systems, keys } = got;
      if (!systems || !keys) return wait(<Dates />, systems, keys)!;
      if (systems.total + keys.total === 0) return none(<Dates />);
      return live({ figure: n.format(systems.total), bits: [{ text: s.systems }, ...lateBit, ...some(s.keys, keys.total)], art: dates });
    }
    case "assistant":
      return live({ bits: [], art: null });
  }
}
