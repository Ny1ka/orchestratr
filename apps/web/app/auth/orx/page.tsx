import type { Metadata } from "next";
import { Logo } from "@/components/Logo";
import { canSignInOrx, finishOrxSignIn } from "@/lib/orx-signin";

// The address holds a one-time sign-in code: never send it on as a referrer.
export const metadata: Metadata = { title: "Signed in", referrer: "no-referrer" };
export const dynamic = "force-dynamic";

/** Where GitHub sends the browser after signing the orx command in (straight after signing in to the app, or from the setup guide). */
export default async function OrxSignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { code } = await searchParams;
  const ok = canSignInOrx() && typeof code === "string" && code.length <= 256 && (await finishOrxSignIn(code));

  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="flex w-full max-w-form flex-col gap-6">
        <Logo />
        <div className="flex flex-col gap-2" role="status">
          <h1 className="heading m-0">{ok ? "You're signed in" : "You're signed in to Orchestratr"}</h1>
          <p className="body m-0 text-muted">
            {ok
              ? "Go back to Orchestratr. Your coding agents on this computer are signed in too. You can close this tab."
              : "Your coding agents on this computer didn't get signed in. Go back to Orchestratr; the setup guide can try again."}
          </p>
        </div>
      </div>
    </main>
  );
}
