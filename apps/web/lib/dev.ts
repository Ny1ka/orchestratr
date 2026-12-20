import "server-only";
import { notFound } from "next/navigation";

/** Preview routes render fixtures without a backend. They exist only under `next dev`. */
export function assertDevPreview(): void {
  if (process.env.NODE_ENV !== "development") notFound();
}
