import Link from "next/link";
import { notFound } from "next/navigation";
import { InlineAction } from "@/components/forms";
import { cx, LinkButton } from "@/components/ui";
import { requirePermission } from "@/lib/auth";
import { doneInWeek, draftedLabel, emailText, REPORT_STATUS_LABEL, SEND_LABEL } from "@/lib/client-report";
import { currentWeekStart, loadReportTasks, recipientsOf, REPORT_INCLUDE, reportContent, weekReports } from "@/lib/client-report-data";
import { db } from "@/lib/db";
import { TIME_ZONE } from "@/lib/org";
import { readParams, type SearchParams } from "@/lib/url";
import { markSent, saveReport, undoApproval } from "../actions";
import { CopyTextButton, ReportApprovalForm } from "../report-forms";

// Weekly report preview (UI handoff: Report.html): Email and WhatsApp previews on the left; the summary, tasks and
// recipients with Approve on the right; once approved, the next report to review.

export default async function ReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  await requirePermission("clients.manage");
  const { id } = await params;
  const query = await readParams(searchParams);
  const view = query.view === "wa" ? "wa" : "email";
  const now = new Date();
  const report = await db.clientReport.findUnique({ where: { id }, include: REPORT_INCLUDE });
  if (!report) notFound();
  const tasks = await loadReportTasks(report.clientId);
  const content = await reportContent(report, now, tasks);
  const weekStart = report.weekStart.toISOString().slice(0, 10);
  const draft = report.status === "DRAFT";
  const expired = draft && weekStart < currentWeekStart(now);

  // Position among this week's reports, and the next one still waiting.
  const { rows } = await weekReports(now);
  const sameWeek = rows.filter((r) => r.report.weekStart.getTime() === report.weekStart.getTime());
  const pos = sameWeek.findIndex((r) => r.report.id === id);
  const waiting = sameWeek.filter((r) => r.report.status === "DRAFT" && r.report.id !== id);
  const next = waiting.find((r) => sameWeek.indexOf(r) > pos) ?? waiting[0];

  const doneAll = doneInWeek(tasks, weekStart, TIME_ZONE);
  const contacts = report.client.contacts;
  const chosen = new Set(recipientsOf(report).map((c) => c.id));
  const channel = (c: (typeof contacts)[number]) =>
    [report.client.reportByEmail && c.email ? "email" : null, report.client.reportByWhatsapp && c.whatsapp ? "WhatsApp" : null].filter(Boolean).join(" + ") || "no email or WhatsApp on file";
  const tone = draft ? "text-warn" : "text-good";

  return (
    <div className="mx-auto max-w-[1200px]">
      <nav aria-label="Breadcrumb" className="mb-3 text-[13px] text-muted">
        <Link href="/clients?tab=reports" className="hover:text-ink">
          Reports to approve
        </Link>
        <span aria-hidden className="mx-1.5">
          ›
        </span>
        {report.client.name}
      </nav>
      <section aria-labelledby="rp-h" className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="border-b border-line px-6 py-5">
          <h1 id="rp-h" className="text-[30px] leading-tight text-ink">
            {report.client.name} · weekly report · {content.week}
          </h1>
          <p className="mt-1 text-[13px] text-muted">
            Report {pos + 1} of {sameWeek.length} · drafted {draftedLabel(weekStart)} · <span className={cx("font-semibold", expired ? "text-muted" : tone)}>{expired ? "Expired" : REPORT_STATUS_LABEL[report.status]}</span>
          </p>
        </div>

        <div className="grid lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 border-line bg-cream/60 p-6 lg:border-r">
            <div role="tablist" aria-label="Preview as" className="mb-4 flex w-fit rounded-full bg-sunken p-1 text-sm">
              {(["email", "wa"] as const).map((v) => (
                <Link
                  key={v}
                  role="tab"
                  aria-selected={view === v}
                  href={`/clients/reports/${id}${v === "wa" ? "?view=wa" : ""}`}
                  scroll={false}
                  className={cx("flex h-9 items-center rounded-full px-4 font-medium", view === v ? "bg-ink text-on-dark" : "text-muted hover:text-ink")}
                >
                  {v === "email" ? "Email" : "WhatsApp"}
                </Link>
              ))}
            </div>

            {view === "email" ? (
              <article aria-label="Email preview" className="mx-auto max-w-[620px] rounded-2xl border border-line bg-field p-7">
                <div className="mb-4 border-b border-line-soft pb-4">
                  <span className="text-xs text-muted">
                    To {content.recipients.map((r) => r.name).join(", ") || "nobody yet"} · From Buildatscale
                  </span>
                  <h2 className="mt-1 text-[26px] text-ink">Your week with Buildatscale</h2>
                </div>
                <p className="text-[15px] leading-relaxed text-ink">{content.summary}</p>
                <div className="my-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    ["Delivered", content.delivered],
                    ["On time", content.onTime == null ? "—" : `${content.onTime}%`],
                    ["In progress", String(content.wip)],
                    ["Needs you", String(content.needs)],
                  ].map(([l, v]) => (
                    <div key={l} className="rounded-xl bg-sunken/70 px-3 py-2.5">
                      <div className="text-xs text-muted">{l}</div>
                      <div className="font-display text-[26px] leading-tight text-ink">{v}</div>
                    </div>
                  ))}
                </div>
                {[
                  { h: "1 · Review: done this week", items: content.done, empty: "Nothing new this week." },
                  { h: "2 · Preview: coming up", items: content.next, empty: "Nothing scheduled yet." },
                ].map((part) => (
                  <div key={part.h} className="mb-5">
                    <h3 className="mb-2 text-sm font-semibold text-ink">{part.h}</h3>
                    {part.items.length === 0 ? (
                      <p className="text-sm text-muted">{part.empty}</p>
                    ) : (
                      part.items.map((d) => (
                        <div key={d.id} className="flex justify-between gap-4 border-t border-line-soft py-2 text-sm">
                          <span className="text-ink">{d.title}</span>
                          <span className="shrink-0 text-muted">{d.meta}</span>
                        </div>
                      ))
                    )}
                  </div>
                ))}
                <div className="rounded-xl bg-warn-tint px-4 py-3">
                  <h3 className="mb-1 text-sm font-semibold text-ink">3 · Action: what we need from you</h3>
                  {content.actions.length ? content.actions.map((a) => <p key={a} className="text-sm text-ink">{a}</p>) : <p className="text-sm text-muted">Nothing this week.</p>}
                </div>
              </article>
            ) : (
              <div aria-label="WhatsApp preview" className="mx-auto max-w-[420px] rounded-2xl bg-[#E5DDD0] p-5">
                <div className="ml-auto max-w-[340px] rounded-xl rounded-tr-sm bg-[#DCF3C8] px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap text-ink shadow-sm">
                  {content.whatsapp}
                  <span className="mt-1 block text-right text-[11px] text-muted">{report.status === "SCHEDULED" || draft ? "Sat 10:00" : "now"}</span>
                </div>
              </div>
            )}
          </div>

          <aside aria-label="Approval" className="p-6">
            {draft ? (
              <ReportApprovalForm
                action={saveReport.bind(null, id)}
                blocked={expired ? "This draft is from an earlier week and has expired. It can't be sent." : report.client.contacts.length === 0 ? "Add a contact on the client to approve this report." : null}
                summary={content.summary}
                view={view}
                sendLabel={SEND_LABEL}
                shownTaskIds={doneAll.filter((t) => !t.hideFromClientReport).map((t) => t.id)}
                hiddenTaskIds={doneAll.filter((t) => t.hideFromClientReport).map((t) => t.id)}
                tasks={doneAll.map((t) => ({
                  id: t.id,
                  label: t.hideFromClientReport ? `${t.title} (hidden from client)` : t.title,
                  checked: t.hideFromClientReport ? report.includedTaskIds.includes(t.id) : !report.excludedTaskIds.includes(t.id),
                }))}
                recipients={contacts.map((c) => ({ id: c.id, label: `${c.name} · ${channel(c)}`, checked: chosen.has(c.id) }))}
              />
            ) : (
              <div className="space-y-4">
                <div role="status" className="rounded-xl bg-good-tint px-4 py-3 text-sm font-semibold text-good">
                  {REPORT_STATUS_LABEL[report.status]}
                  {report.sentAt && ` · ${report.sentAt.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE })}`}
                </div>
                {next ? (
                  <LinkButton href={`/clients/reports/${next.report.id}`}>{`Review next: ${next.report.client.name}`}</LinkButton>
                ) : (
                  <LinkButton href="/clients?tab=reports" variant="secondary">
                    All {sameWeek.length} approved · back to Clients
                  </LinkButton>
                )}
                <div className="rounded-xl border border-line p-4">
                  <p className="text-[13px] text-muted">Email and WhatsApp sending isn&apos;t connected yet. Copy the report, send it, then mark it as sent.</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <CopyTextButton text={emailText(content)} label="Copy email text" />
                    <CopyTextButton text={content.whatsapp} label="Copy WhatsApp text" />
                  </div>
                  <p className="mt-3 text-xs text-muted">Goes to: {content.recipients.map((r) => `${r.name} (${r.channels})`).join(", ") || "nobody"}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {report.status !== "SENT" && <InlineAction action={markSent.bind(null, id)}>Mark as sent</InlineAction>}
                  <InlineAction action={undoApproval.bind(null, id)}>Undo approval</InlineAction>
                </div>
              </div>
            )}
          </aside>
        </div>
      </section>
    </div>
  );
}
