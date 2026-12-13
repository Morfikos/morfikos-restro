# Menu

An overflow menu of actions opened from a "more" button. Destructive actions sit last, after a divider, in `danger`.

Props: `items?: ({ label: string; icon?: IconName; danger?: boolean; disabled?: boolean; shortcut?: string; onClick?: () => void } | { divider: true })[]; label?: string`
