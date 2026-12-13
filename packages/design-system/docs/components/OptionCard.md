# OptionCard

A large selectable tile for one choice from a few: veg type, portion size, payment method, add-on.
- Selected: purple outline on `primary-soft` with a check. `align="center"` for short, equal choices.

Props: `label: string; description?: string; icon?: IconName; dot?: 'success' | 'warning' | 'danger'; price?: number | string; selected?: boolean; multiple?: boolean; align?: 'start' | 'center'; disabled?: boolean; onSelect?: () => void`
