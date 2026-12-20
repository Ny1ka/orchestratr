import Link from "next/link";

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="flex max-w-form flex-col gap-2">
        <h1 className="heading m-0">Not found</h1>
        <p className="body m-0 text-muted">This page does not exist, or you are not a member of this project.</p>
        <Link href="/" className="caption">
          Go to your projects
        </Link>
      </div>
    </main>
  );
}
