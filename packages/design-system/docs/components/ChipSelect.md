# ChipSelect

A row of pill chips for picking one (or several, with `multiple`) from a short set: categories, portions, tips, time slots, filters.
- 40px tall (32px with `size="sm"`). Selected chips are tinted purple with a purple outline and a check, so the solid primary button stays the loudest thing on screen.
- Unavailable ones are grey and struck through. Chips shrink slightly when tapped.

Props: `items?: (string | { value: string; label: string; icon?: IconName })[]; value?: string | string[]; defaultValue?: string | string[]; multiple?: boolean; unavailable?: string[]; size?: 'sm' | 'md'; label?: string; action?: React.ReactNode; onChange?: (v: any) => void`
