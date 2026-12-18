import { sanitizeAuthRequest } from "../../../../lib/auth-ingress";
import { getAuth } from "../../../../lib/auth";

async function handle(request: Request) {
  try {
    const sanitized = sanitizeAuthRequest(request);
    if (!sanitized) return new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });
    const response = await getAuth().handler(sanitized);
    if (response.status < 500) return response;
  } catch {
    // Auth errors can contain request or database details. Keep them out of logs.
  }
  return Response.json(
    { message: "A autenticação está temporariamente indisponível." },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

export { handle as GET, handle as POST };
