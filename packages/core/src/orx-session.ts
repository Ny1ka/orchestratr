/** The file in orx's home folder holding its sign-in for one Supabase project. The desktop app writes the same file. */
export function orxSessionFileName(supabaseUrl: string): string {
  return `session-${supabaseUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "").replace(/[^a-zA-Z0-9.-]/g, "_")}.json`;
}
