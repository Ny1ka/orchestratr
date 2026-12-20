import { CopyButton } from "@/components/CopyButton";

/** One shell command, set in mono, with a copy button. */
export function Command({ value }: { value: string }) {
  return (
    <div className="setup-command">
      <code className="code">{value}</code>
      <CopyButton value={value} />
    </div>
  );
}
