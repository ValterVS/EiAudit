import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { invitedBetaEmail } from "./auth-ingress";
import { getAuth } from "./auth";

export const getSession = cache(async () => {
  const requestHeaders = await headers();
  const result = await getAuth().api.getSession({ headers: requestHeaders });
  if (process.env.EIAUDIT_PRIVATE_BETA === "1" &&
    (!result?.user.emailVerified || !invitedBetaEmail(result.user.email))) return null;
  return result;
});

export async function requireSession() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}
