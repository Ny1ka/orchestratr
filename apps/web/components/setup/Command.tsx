import { CopyButton } from "@/components/CopyButton";

/** One shell command, set in mono, with a copy button. */
export function Command({ value, prose = false }: { value: string; /** Words to say to an agent, which wrap, rather than a shell command. */ prose?: boolean }) {
  return (
    <div className={prose ? "setup-command setup-command--prose" : "setup-command"}>
      <code className="code">{value}</code>
      <CopyButton value={value} />
    </div>
  );
}
