const MAX_SLUG_LENGTH = 48;

export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, "");
}

export function isValidSlug(slug: string): boolean {
  return slug.length >= 2 && slug.length <= MAX_SLUG_LENGTH && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}

export function isValidRepoFullName(repoFullName: string): boolean {
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/.test(repoFullName);
}

export function taskBranchName(taskNumber: number, title: string): string {
  const slug = slugify(title).slice(0, 32).replace(/-+$/g, "");
  return slug ? `orx/${taskNumber}-${slug}` : `orx/${taskNumber}`;
}
