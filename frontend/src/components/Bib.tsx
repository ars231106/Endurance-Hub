interface Props { value: string; left: string; right: string }

// The load ratio, pinned on like a race number.
export function Bib({ value, left, right }: Props) {
  return (
    <div className="bib">
      <div className="pins"><span className="bib-title">Training load ratio</span></div>
      <div className="bib-value">{value}</div>
      <div className="bib-foot"><span>{left}</span><span>{right}</span></div>
      <div className="pins" />
    </div>
  );
}
