import type { Metadata } from "next";
import { isPlausibleInviteToken, MEMBER_ROLE_LABELS, type MemberRole } from "@orchestratr/core";
import { SignInButton } from "@/components/SignInButton";
import { signInInBrowser } from "@/lib/browser-signin";
import { Logo } from "@/components/Logo";
import { getCurrentUser } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { JoinButton } from "./JoinButton";

export const metadata: Metadata = { title: "Join project", robots: { index: false } };

interface InvitePreview {
  project_name: string | null;
  role: MemberRole | null;
  is_valid: boolean;
  reason: "not_found" | "revoked" | "expired" | "used_up" | null;
}

const INVALID_MESSAGES: Record<NonNullable<InvitePreview["reason"]>, string> = {
  not_found: "This invite link is not valid. Check that you copied all of it.",
  revoked: "This invite link was turned off. Ask for a new one.",
  expired: "This invite link has expired. Ask for a new one.",
  used_up: "This invite link has been used the maximum number of times. Ask for a new one.",
};

const ROLE_DESCRIPTIONS: Record<MemberRole, string> = {
  owner: "manage the project",
  builder: "claim tasks and merge work",
  viewer: "see the dashboard",
};

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let preview: InvitePreview = { project_name: null, role: null, is_valid: false, reason: "not_found" };

  if (isPlausibleInviteToken(token)) {
    const supabase = await createClient();
    const { data } = await supabase.rpc("get_invite_preview", { raw_token: token });
    const row = (data as InvitePreview[] | null)?.[0];
    if (row) preview = row;
  }

  const user = await getCurrentUser();

  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="flex w-full max-w-form flex-col gap-6">
        <Logo />
        {preview.is_valid && preview.project_name && preview.role ? (
          <>
            <div className="flex flex-col gap-2">
              <span className="label">You&rsquo;re invited</span>
              <h1 className="heading m-0">Join {preview.project_name}</h1>
              <p className="body m-0 text-muted">
                You&rsquo;ll join as a {MEMBER_ROLE_LABELS[preview.role]}, so you can {ROLE_DESCRIPTIONS[preview.role]}.
              </p>
            </div>
            {user ? (
              <>
                <JoinButton token={token} projectName={preview.project_name} />
                <p className="caption m-0 text-muted">Signed in as {user.display_name}.</p>
              </>
            ) : (
              <SignInButton next={`/join/${token}`} inBrowser={signInInBrowser()} />
            )}
          </>
        ) : (
          <div className="flex flex-col gap-2">
            <h1 className="heading m-0">Invite not available</h1>
            <p className="body m-0 text-muted">{INVALID_MESSAGES[preview.reason ?? "not_found"]}</p>
          </div>
        )}
      </div>
    </main>
  );
}
