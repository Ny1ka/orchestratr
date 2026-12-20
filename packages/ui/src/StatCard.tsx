import { Icon, type IconName } from "./Icon";

export interface StatCardProps {
  label: string;
  icon: IconName;
  value: string;
  /** Smaller, muted text after the value, such as " of 29". */
  unit?: string;
  foot?: React.ReactNode;
}

export function StatCard({ label, icon, value, unit, foot }: StatCardProps) {
  return (
    <section className="orx-card orx-stat" aria-label={label}>
      <div className="orx-stat__top">
        <span>{label}</span>
        <span className="orx-stat__icon">
          <Icon name={icon} />
        </span>
      </div>
      <div className="orx-fig orx-fig--lg">
        {value}
        {unit ? <span className="frac">{unit}</span> : null}
      </div>
      {foot ? <div className="orx-stat__foot">{foot}</div> : null}
    </section>
  );
}
