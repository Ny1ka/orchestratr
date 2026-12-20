export interface AvatarPerson {
  id: string;
  displayName: string;
  avatarUrl?: string | null;
  live?: boolean;
  detail?: string;
}

const MAX_VISIBLE = 3;

export function initials(displayName: string): string {
  const parts = displayName.trim().split(/[\s_-]+/).filter(Boolean);
  const letters = parts.length >= 2 ? `${parts[0]![0]}${parts[1]![0]}` : (parts[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

export function Avatar({ person }: { person: AvatarPerson }) {
  return (
    <span className="orx-avatar" data-live={person.live ? "" : undefined} title={person.detail ?? person.displayName}>
      {person.avatarUrl ? (
        <img src={person.avatarUrl} alt="" width={24} height={24} className="orx-avatar__img" />
      ) : (
        initials(person.displayName)
      )}
    </span>
  );
}

export function AvatarStack({ people }: { people: readonly AvatarPerson[] }) {
  const visible = people.slice(0, MAX_VISIBLE);
  const hidden = people.length - visible.length;
  const onlineCount = people.filter((person) => person.live).length;
  const label = `${people.length} ${people.length === 1 ? "collaborator" : "collaborators"}, ${onlineCount} online`;
  return (
    <div className="orx-avatars" role="group" aria-label={label} title={people.map((person) => person.detail ?? person.displayName).join("\n")}>
      {visible.map((person) => (
        <Avatar key={person.id} person={person} />
      ))}
      {hidden > 0 ? <span className="orx-avatar orx-avatar--more">+{hidden}</span> : null}
    </div>
  );
}
