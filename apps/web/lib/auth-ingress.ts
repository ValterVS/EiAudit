import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

export function sanitizeAuthRequest(request: Request, secret = process.env.EIAUDIT_INGRESS_SECRET) {
  const supplied = request.headers.get("x-eiaudit-ingress");
  const peer = request.headers.get("x-real-ip");
  if (secret) {
    if (secret.length < 32 || !supplied || Buffer.byteLength(secret) !== Buffer.byteLength(supplied) ||
      !timingSafeEqual(Buffer.from(secret), Buffer.from(supplied)) || !peer || !isIP(peer)) return;
  }

  const headers = new Headers(request.headers);
  for (const name of [
    "forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port",
    "x-real-ip", "x-eiaudit-peer", "x-eiaudit-ingress",
  ]) headers.delete(name);
  // Local development shares one origin bucket. Only the authenticated ingress can supply a peer.
  headers.set("x-eiaudit-peer", secret && peer ? peer : "127.0.0.1");
  const options: RequestInit & { duplex?: "half" } = { method: request.method, headers, signal: request.signal };
  if (request.body) {
    options.body = request.body;
    options.duplex = "half";
  }
  return new Request(request.url, options);
}

export function invitedBetaEmail(email: string, values = process.env) {
  return (values.EIAUDIT_BETA_EMAILS ?? "").split(",").some((candidate) => candidate.trim().toLowerCase() === email.toLowerCase());
}
