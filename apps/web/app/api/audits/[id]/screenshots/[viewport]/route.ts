import { findOwnedScreenshot } from "@eiaudit/database/audit-work";
import { viewportSchema } from "@eiaudit/shared/controlled";
import { getSession } from "../../../../../../lib/session";

export async function GET(_request: Request, { params }: {
  params: Promise<{ id: string; viewport: string }>;
}) {
  const [identity, { id, viewport }] = await Promise.all([getSession(), params]);
  const parsed = viewportSchema.safeParse(viewport);
  const png = identity && parsed.success ? await findOwnedScreenshot(identity.user.id, id, parsed.data) : undefined;
  const headers = { "Cache-Control": "private, no-store" };
  if (!png) return new Response(null, { status: 404, headers });
  return new Response(new Uint8Array(png), { headers: { ...headers, "Content-Type": "image/png" } });
}
