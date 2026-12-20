"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChartGantt, House, Settings, SquareKanban, Tag, Users, type LucideIcon } from "lucide-react";

interface NavItem {
  label: string;
  segment: string;
  icon: LucideIcon;
  available: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { label: "Home", segment: "", icon: House, available: true },
  { label: "Board", segment: "board", icon: SquareKanban, available: true },
  { label: "Timeline", segment: "timeline", icon: ChartGantt, available: false },
  { label: "Versions", segment: "versions", icon: Tag, available: false },
  { label: "People", segment: "people", icon: Users, available: false },
  { label: "Settings", segment: "settings", icon: Settings, available: true },
];

export function RailNav({ basePath }: { basePath: string }) {
  const pathname = usePathname();
  const base = basePath;

  return (
    <nav aria-label="Project" className="flex flex-col gap-1">
      {NAV_ITEMS.map(({ label, segment, icon: Icon, available }) => {
        const href = segment ? `${base}/${segment}` : base;
        const active = pathname === href;
        const icon = <Icon size={16} strokeWidth={1.75} aria-hidden />;
        if (!available) {
          return (
            <span key={label} className="rail-link" aria-disabled="true" title={`${label} is not built yet`}>
              {icon}
              {label}
            </span>
          );
        }
        return (
          <Link key={label} href={href} className="rail-link" aria-current={active ? "page" : undefined}>
            {icon}
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
