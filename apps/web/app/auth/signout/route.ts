import { isOwnRequest } from "@orchestratr/core";
import { NextResponse } from "next/server";
import { redirectToPath } from "@/lib/redirect";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  if (!isOwnRequest(request.url, request.headers.get("host"), request.headers.get("origin"))) {
    return new NextResponse("Cross-site sign-out refused", { status: 403 });
  }
  const supabase = await createClient();
  await supabase.auth.signOut();
  return redirectToPath("/login", 303);
}
