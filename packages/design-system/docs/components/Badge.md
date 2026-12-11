# Badge

A small pill for status, counts and labels; the only place status colour appears.
- `soft` (default): tinted. `outline`: white with a hairline, for neutral tags like order channels. `solid`: dark, for labels on top of photos.
- Tones: `neutral`, `primary`, `success`, `warning`, `danger`. Add `dot` to lead with a status dot.
- Pass `onRemove` for a removable filter, `count` for a number.

Props: `tone?: 'neutral' | 'primary' | 'success' | 'warning' | 'danger'; variant?: 'soft' | 'outline' | 'solid'; size?: 'sm' | 'md'; dot?: boolean; icon?: IconName; count?: number; onRemove?: () => void; children?: React.ReactNode`
