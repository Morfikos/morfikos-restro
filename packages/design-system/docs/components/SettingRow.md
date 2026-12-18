# SettingRow

A bordered row with a title, a one-line description and a control on the right (a toggle by default).
- Use for item settings (Visible, In stock, Featured), permissions and order-type switches. Stack rows with `space-2`.
- `dot` puts a small status dot before the title; `muted` greys the row when it is optional or off.

Props: `title: string; description?: string; icon?: IconName; dot?: 'success' | 'warning' | 'danger' | 'primary' | 'ink'; control?: React.ReactNode; checked?: boolean; defaultChecked?: boolean; onChange?: (v: boolean) => void; muted?: boolean`
