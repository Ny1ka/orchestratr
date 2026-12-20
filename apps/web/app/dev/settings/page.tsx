import { AccountSettings } from "@/components/account/AccountSettings";
import { assertDevPreview } from "@/lib/dev";
import { demoSnapshot } from "@/lib/fixtures";

/** The account settings page with demo data. ?empty=1 shows someone with nothing connected yet. */
export default async function DevAccountSettingsPage({ searchParams }: { searchParams: Promise<{ empty?: string }> }) {
  assertDevPreview();
  const { empty } = await searchParams;
  const snapshot = demoSnapshot();
  const me = snapshot.members[0]!.user;
  const now = Date.now();
  return (
    <AccountSettings
      user={me}
      theme="dark"
      projects={empty ? [] : [
        { id: "demo", name: "Blockstrike", slug: "blockstrike", role: "owner", memberCount: 3, ownerCount: 1 },
        { id: "coop", name: "Co-op Tycoon", slug: "co-op-tycoon", role: "builder", memberCount: 4, ownerCount: 1 },
      ]}
      deleted={empty ? [] : [{ id: "old", name: "Obby prototype", slug: "obby-prototype", deleted_at: new Date(now - 2 * 86_400_000).toISOString(), purge_after: new Date(now + 28 * 86_400_000).toISOString() }]}
      connections={empty ? [] : [
        { installation_id: 1, account_login: me.github_login ?? "you", owned: true },
        { installation_id: 2, account_login: "sam-builds", owned: false },
      ]}
      orx={{ state: empty ? "none" : "me", canSignIn: true }}
      justDeleted={false}
      githubResult={null}
    />
  );
}
