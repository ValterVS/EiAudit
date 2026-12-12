import { findOwnedAudit } from "@eiaudit/database";
import { findOwnedScreenshot } from "@eiaudit/database/audit-work";
import { latestDiagnosis } from "@eiaudit/database/diagnosis";
import { auditResultSchema } from "@eiaudit/shared";
import { diagnosisSchema } from "@eiaudit/shared/diagnosis";
import { renderReportPdf } from "../../../../../lib/report-pdf";
import { getSession } from "../../../../../lib/session";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
let rendering = 0;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const [identity, { id }] = await Promise.all([getSession(), params]);
  const audit = identity ? await findOwnedAudit(identity.user.id, id) : undefined;
  const technical = auditResultSchema.safeParse(audit?.result);
  if (!identity || !audit || !technical.success) return new Response(null, { status: 404, headers });
  if (rendering >= 2) return new Response("A exportação está ocupada. Tente novamente.", { status: 503, headers });

  rendering += 1;
  try {
    const [record, ...screenshots] = await Promise.all([
      latestDiagnosis(identity.user.id, id),
      ...audit.screenshots.map(async (viewport) => ({
        name: viewport === "desktop" ? "Desktop" : "Mobile emulado",
        png: await findOwnedScreenshot(identity.user.id, id, viewport),
      })),
    ]);
    const diagnostic = diagnosisSchema.safeParse(record?.result);
    const bytes = await renderReportPdf({
      website: audit.finalUrl ?? audit.requestedUrl,
      date: audit.finishedAt ?? audit.createdAt,
      partial: audit.status === "PARTIAL",
      result: technical.data,
      diagnosis: diagnostic.data,
      simulated: record?.mode === "simulated" && diagnostic.success,
      evidenceLabels: record?.evidenceLabels ?? {},
      images: screenshots.flatMap(({ name, png }) => png ? [{ name, png }] : []),
    });
    return new Response(new Uint8Array(bytes), {
      headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="eiaudit-${id}.pdf"` },
    });
  } catch {
    return new Response("Não foi possível gerar o PDF. Tente novamente.", { status: 503, headers });
  } finally {
    rendering -= 1;
  }
}
