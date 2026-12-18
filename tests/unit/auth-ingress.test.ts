import { expect, it } from "vitest";
import { sanitizeAuthRequest } from "../../apps/web/lib/auth-ingress";

const secret = "only-a-synthetic-ingress-test-secret";

it("uses one local bucket for arbitrary client headers and verifies one literal trusted address", () => {
  const make = (supplied: string, peer: string) => new Request("http://localhost/api/auth/sign-in/email", {
    headers: { "x-eiaudit-peer": "198.51.100.7", "x-forwarded-for": "198.51.100.9",
      "x-real-ip": peer, "x-eiaudit-ingress": supplied },
  });
  const local = sanitizeAuthRequest(make("client", "192.0.2.1"), "");
  expect(local?.headers.get("x-eiaudit-peer")).toBe("127.0.0.1");
  expect(local?.headers.has("x-forwarded-for")).toBe(false);
  expect(sanitizeAuthRequest(make("client", "192.0.2.1"), secret)).toBeUndefined();
  expect(sanitizeAuthRequest(make(secret, "192.0.2.1, 192.0.2.2"), secret)).toBeUndefined();
  const ingress = sanitizeAuthRequest(make(secret, "2001:db8::1"), secret);
  expect(ingress?.headers.get("x-eiaudit-peer")).toBe("2001:db8::1");
  expect(ingress?.headers.has("x-eiaudit-ingress")).toBe(false);
});

it("preserves the authentication payload when rebuilding the server request", async () => {
  const payload = { email: "fixture@example.test" };
  const original = new Request("http://localhost/api/auth/request-password-reset", {
    method: "POST", body: JSON.stringify(payload), headers: { "Content-Type": "application/json" },
  });
  const sanitized = sanitizeAuthRequest(original, "");
  expect(sanitized?.method).toBe("POST");
  expect(await sanitized?.json()).toEqual(payload);
});
