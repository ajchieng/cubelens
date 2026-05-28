type MetricCardProps = {
  label: string;
  value: string;
  detail?: string;
};

export function MetricCard({ label, value, detail }: MetricCardProps) {
  return (
    <div className="border border-ink/10 bg-white p-4 shadow-card">
      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slatefog">{label}</p>
      <p className="mt-2 text-3xl font-black tracking-[-0.04em] text-ink">{value}</p>
      {detail ? <p className="mt-2 text-sm text-slatefog">{detail}</p> : null}
    </div>
  );
}
