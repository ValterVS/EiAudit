"use client";

import { useActionState, useId, useState } from "react";
import { checkAuditUrl, requestAudit, type AuditFormState } from "../app/audit-action";
import { Icon } from "./icons";

const initial: AuditFormState = { status: "idle" };

export function UrlForm({ requestKey, initialUrl = "" }: { requestKey?: string; initialUrl?: string }) {
  const id = useId();
  const [url, setUrl] = useState(initialUrl);
  const [submittedUrl, setSubmittedUrl] = useState("");
  const [state, action, pending] = useActionState(requestKey ? requestAudit : checkAuditUrl, initial);
  const feedback = !pending && url === submittedUrl && state.status !== "idle" ? state : null;
  return (
    <form className="url-form" action={action} noValidate onSubmit={() => setSubmittedUrl(url)}>
      {requestKey && <input type="hidden" name="requestKey" value={requestKey} />}
      <label htmlFor={id}>URL do site</label>
      <div className="url-controls">
        <div className="url-input">
          <Icon name="link" size={19} />
          <input id={id} name="url" type="text" inputMode="url" autoComplete="url" autoCapitalize="none"
            spellCheck={false} required placeholder="https://seusite.com.br" value={url}
            onChange={(event) => setUrl(event.target.value)}
            aria-invalid={feedback?.status === "invalid"}
            aria-describedby={feedback ? `${id}-help ${id}-feedback` : `${id}-help`} />
        </div>
        <button type="submit" className="button button-primary" disabled={pending}>
          Analisar site <Icon name="arrow" size={18} />
        </button>
      </div>
      <p className="input-help" id={`${id}-help`}>Use o endereço completo de uma página pública.</p>
      <div id={`${id}-feedback`} aria-live="polite">
        {feedback && (
          <p className={`notice ${feedback.status === "invalid" ? "notice-error" : ""}`}>
            <Icon name="info" size={18} /> {feedback.message}
          </p>
        )}
      </div>
    </form>
  );
}
