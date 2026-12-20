import { NextResponse, type NextRequest } from "next/server";
import type { GitHubLinkResult } from "@/lib/github-app";

export function settingsRedirect(request: NextRequest, slug: string | null, result: GitHubLinkResult): NextResponse {
  const url = new URL(slug ? `/p/${encodeURIComponent(slug)}/settings` : "/", request.url);
  url.searchParams.set("github", result);
  url.hash = "github";
  return NextResponse.redirect(url);
}
