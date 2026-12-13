# EmptyState

What a page or panel shows before there is data, while loading, on error, or when a plan doesn't include it.
- Icon tile, a short title, one sentence, and the action that fixes it. Dashed border inside a page; `card` when it stands alone.
- States: `empty`, `no-results`, `loading`, `error`, `locked`, `success`.

Props: `state?: 'empty' | 'no-results' | 'loading' | 'error' | 'locked' | 'success'; title?: string; description?: string; icon?: IconName; actionLabel?: string; actionIcon?: IconName; onAction?: () => void; variant?: 'dashed' | 'card' | 'plain'`
