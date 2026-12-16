interface Props {
  // 0 to 100.
  percent: number;
  label: string;
  // Animated while work is going on.
  active?: boolean;
  size?: 'sm' | 'lg';
  done?: boolean;
}

export function ProgressBar({ percent, label, active = false, size = 'sm', done = false }: Props) {
  const value = Math.max(0, Math.min(100, percent));
  return (
    <div className={`bar bar-${size}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}>
      <div className={`bar-fill${active ? ' is-active' : ''}${done ? ' is-done' : ''}`} style={{ width: `${value}%` }} />
    </div>
  );
}
