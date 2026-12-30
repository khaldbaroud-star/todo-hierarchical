/**
 * حلقة نمو (Growth Ring) - العنصر البصري المميز للتطبيق.
 * تمثّل تقدم مهمة مركّبة: تمتلئ تدريجياً بمقدار النسبة المكتملة من أوراقها،
 * وعند الوصول لـ 100% تتحول لدائرة ممتلئة بعلامة صح.
 * الألوان قابلة للتخصيص (مثلاً داخل بطاقة التقدم الملوّنة في صفحة اليوم).
 */
export default function ProgressRing({
  percent = 0,
  size = 32,
  strokeWidth,
  color = 'var(--color-growth)',
  trackColor = 'var(--color-line)',
  labelColor = 'var(--color-ink)',
  checkColor = 'var(--color-on-growth)',
  showLabel = true,
}) {
  const sw = strokeWidth ?? Math.max(3, Math.round(size * 0.11));
  const radius = (size - sw) / 2;
  const circumference = 2 * Math.PI * radius;
  const safe = Math.max(0, Math.min(100, percent || 0));
  const offset = circumference * (1 - safe / 100);
  const isComplete = safe >= 100;
  const c = size / 2;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      style={{ flexShrink: 0, display: 'block' }}
      role="img"
      aria-label={`${safe}%`}
    >
      <circle cx={c} cy={c} r={radius} fill="none" stroke={trackColor} strokeWidth={sw} />
      <circle
        cx={c}
        cy={c}
        r={radius}
        fill={isComplete ? color : 'none'}
        stroke={color}
        strokeWidth={sw}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform={`rotate(-90 ${c} ${c})`}
        style={{ transition: 'stroke-dashoffset 0.6s cubic-bezier(0.22, 1, 0.36, 1), fill 0.3s ease' }}
      />
      {isComplete ? (
        <path
          d={`M${size * 0.32} ${size * 0.52} L${size * 0.45} ${size * 0.64} L${size * 0.69} ${size * 0.38}`}
          fill="none"
          stroke={checkColor}
          strokeWidth={Math.max(2, size * 0.08)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        showLabel && (
          <text
            x="50%"
            y="50%"
            textAnchor="middle"
            dominantBaseline="central"
            fontFamily="var(--font-display)"
            fontWeight="600"
            fontSize={Math.round(size * 0.3)}
            fill={labelColor}
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {safe}
          </text>
        )
      )}
    </svg>
  );
}
