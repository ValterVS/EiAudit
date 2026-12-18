"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "../lib/auth";
import { requireSession } from "../lib/session";

export async function revokeOtherSessions() {
  await requireSession();
  let revoked = false;
  try {
    const response = await getAuth().api.revokeOtherSessions({ headers: await headers() });
    revoked = response.status;
  } catch {
    // Credentials and identities stay out of logs.
  }
  redirect(revoked ? "/account?sessions=ended" : "/account?sessions=unavailable");
}
