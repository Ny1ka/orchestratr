"use client";

import { useActionState } from "react";
import { Button } from "@orchestratr/ui";
import { acceptInvite, type JoinState } from "./actions";

export function JoinButton({ token, projectName }: { token: string; projectName: string }) {
  const [state, formAction, pending] = useActionState(acceptInvite.bind(null, token), { error: null } satisfies JoinState);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <Button type="submit" variant="primary" disabled={pending} className="justify-center">
        {pending ? "Joining" : `Join ${projectName}`}
      </Button>
      {state.error ? (
        <p className="field-error m-0" role="alert">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
