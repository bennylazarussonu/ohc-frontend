import { useEffect, useRef, useState } from 'react';
import { dateOnly } from './worker-fields.jsx';

export function TrendChart({ title, points, onSelect, compact = false }) {
  const element = useRef(null);
  const [measuredWidth, setMeasuredWidth] = useState(600);
  useEffect(() => {
    if (!compact || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setMeasuredWidth(Math.max(260, Math.round(entry.contentRect.width))));
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [compact]);
  const width = compact ? measuredWidth : 360; const height = compact ? 220 : 300; const left = 34; const right = width - 14; const top = 16; const bottom = height - 42;
  const step = Math.max(1, Math.ceil(Math.max(...points.map(point => point.count), 0) / 4));
  const max = step * 4;
  const x = index => points.length === 1 ? (left + right) / 2 : left + (right - left) * index / (points.length - 1);
  const y = count => bottom - (bottom - top) * count / max;
  const total = points.reduce((sum, point) => sum + point.count, 0);
  return <div className="clinical-trend" ref={element}>
    <svg viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`${title} daily trend`}>
      {[0, step, step * 2, step * 3, max].map(count => <g key={count}><line className="trend-axis" x1={left - 4} x2={left} y1={y(count)} y2={y(count)} /><text x={left - 8} y={y(count) + 4} textAnchor="end">{count}</text></g>)}
      <path className="trend-axis" d={`M${left},${top}V${bottom}H${right}`} />
      <polyline className="trend-line" vectorEffect="non-scaling-stroke" points={points.map((point, index) => `${x(index)},${y(point.count)}`).join(' ')} />
      {points.map((point, index) => point.count > 0 && <g key={point.date} className="trend-point" role="button" tabIndex={0} aria-label={`${title}: ${dateOnly(point.date)}, ${point.count} records`} onClick={() => onSelect(point)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(point); } }}>
        <title>{dateOnly(point.date)} · {point.count} records</title><circle className="trend-hit" cx={x(index)} cy={y(point.count)} r={Math.max(4, Math.min(10, (right - left) / Math.max(1, points.length - 1) * .45))} /><circle cx={x(index)} cy={y(point.count)} r="3" />
      </g>)}
      {[...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])].filter(index => index >= 0).map(index => <text key={index} x={x(index)} y={height - 16} textAnchor={points.length === 1 ? 'middle' : index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'}>{dateOnly(points[index].date)}</text>)}
    </svg>
    {!total && <p className="section-note">No records in this period.</p>}
    {!!total && <p className="trend-caption">{total} records · Select a point to view records.</p>}
  </div>;
}
