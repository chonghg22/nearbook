import { cn } from '@/lib/utils'

export type Status = 'available' | 'borrowed' | 'none' | 'not_held' | 'unknown'

// 초록은 '있음'만 뜻한다. 나머지 상태는 외곽선으로 구분하고, 상태는 항상 글자로 읽힌다.
const STATUS_CONFIG = {
  available: { label: '대출 가능', className: 'bg-primary-50 text-primary-900 border-primary-50' },
  // loanAvailable=N does not explain why lending is unavailable.
  borrowed: { label: '대출 불가', className: 'bg-white text-foreground border-foreground' },
  none: { label: '소장 없음', className: 'bg-white text-muted-foreground border-border' },
  not_held: { label: '미소장', className: 'bg-white text-muted-foreground border-border' },
  unknown: { label: '확인 불가', className: 'bg-white text-muted-foreground border-gray-400 border-dashed' },
} as const

interface StatusBadgeProps {
  status: Status
  count?: number | undefined
  className?: string | undefined
}

export function StatusBadge({ status, count, className }: StatusBadgeProps) {
  const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.unknown
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 px-2.5 py-0.5',
        'text-xs font-semibold rounded-full border',
        cfg.className,
        className
      )}
    >
      {cfg.label}
      {count !== undefined && count > 0 && (
        <span className="font-normal tabular-nums">{count}명</span>
      )}
    </span>
  )
}
