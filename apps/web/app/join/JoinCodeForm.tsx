"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { parseInviteInput } from "@orchestratr/core";
import { Button } from "@orchestratr/ui";

export function JoinCodeForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = parseInviteInput(String(new FormData(event.currentTarget).get("invite") ?? ""));
    if (!token) {
      setError("That isn't an invite code. Check that you copied all of it.");
      return;
    }
    router.push(`/join/${token}`);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-2">
        <span className="label">Invite code or link</span>
        <input name="invite" className="input input--mono" autoComplete="off" spellCheck={false} autoFocus required />
      </label>
      {error ? (
        <p className="field-error m-0" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="primary">
        Continue
      </Button>
    </form>
  );
}
