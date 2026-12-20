import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignInButton } from "@/components/SignInButton";
import { signInInBrowser } from "@/lib/browser-signin";
import { Logo } from "@/components/Logo";
import { getCurrentUser } from "@/lib/data";
import { safeNextPath } from "@/lib/env";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  const nextPath = safeNextPath(next);
  if (await getCurrentUser()) redirect(nextPath);

  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="flex w-full max-w-form flex-col gap-6">
        <Logo />
        <div className="flex flex-col gap-2">
          <h1 className="heading m-0">Sign in</h1>
          <p className="body m-0 text-muted">
            One view of the project, and coordination that keeps everyone&rsquo;s agents out of each other&rsquo;s way.
          </p>
        </div>
        {error ? (
          <p className="field-error" role="alert">
            Sign-in did not finish. Try again.
          </p>
        ) : null}
        <SignInButton next={nextPath} inBrowser={signInInBrowser()} />
        <p className="caption m-0 text-muted">Orchestratr reads your GitHub name and avatar. It never stores your code.</p>
      </div>
    </main>
  );
}
