import { getAuth } from "../../../../lib/auth";

async function handle(request: Request) {
  try {
    const response = await getAuth().handler(request);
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
