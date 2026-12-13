# Card

The white panel everything sits in: optional icon tile, title, description and actions in the head, then content.
- `space-6` padding (`padding="sm"` gives `space-4`), `radius-lg`, hairline border, `shadow-sm`.
- `muted` for an inner grouped area, `dashed` for a placeholder region.

Props: `title?: string; description?: string; eyebrow?: string; icon?: IconName; actions?: React.ReactNode; variant?: 'default' | 'muted' | 'dashed'; padding?: 'md' | 'sm'; children?: React.ReactNode`
