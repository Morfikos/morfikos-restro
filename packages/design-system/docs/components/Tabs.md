# Tabs

Switches between views of one page. `solid` (selected = purple) for the main view switch; `soft` (selected = raised white) for sub-sections and inside dialogs.
- Items can carry an icon, a count and a status dot, so the same component also filters by status.
- `prefix` adds a small label such as "STATUS:"; `fill` stretches tabs across the width.

Props: `items?: (string | { value: string; label: string; icon?: IconName; count?: number; dot?: 'success' | 'warning' | 'danger' | 'primary' })[]; value?: string; defaultValue?: string; onChange?: (v: string) => void; variant?: 'solid' | 'soft'; prefix?: string; fill?: boolean`
