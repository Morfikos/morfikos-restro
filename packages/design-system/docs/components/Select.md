# Select

A labelled dropdown for one choice from a short list.
- Same shell as `TextField`; the open list is a popover with `shadow-md` and the chosen option tinted purple.

Props: `label?: string; options?: (string | { value: string; label: string })[]; value?: string; defaultValue?: string; onChange?: (v: string) => void; placeholder?: string; icon?: IconName; open?: boolean; defaultOpen?: boolean; disabled?: boolean`
