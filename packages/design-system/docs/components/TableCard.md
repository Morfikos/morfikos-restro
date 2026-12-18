# TableCard

A table on the live floor, drawn from above with its chairs; status as a badge, guests and bill underneath.
- Shapes: `square`, `round`, `rect`. Running and bill-ready tables tint purple so busy tables stand out; free tables stay neutral.
- Lay out in a grid with `space-4` gaps; with no tables, show an `EmptyState`.

Props: `name?: string; shape?: 'square' | 'round' | 'rect'; seats?: number; status?: 'available' | 'running' | 'bill' | 'reserved' | 'disabled'; guests?: number; time?: string; amount?: number; selected?: boolean; onClick?: () => void`
