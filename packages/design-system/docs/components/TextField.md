# TextField

A labelled text input: optional leading icon, prefix or suffix, hint on the right, help or error below.
- 48px tall (56px with `size="lg"` for the till), 14px padding, 6px corners (8px large), a light outline that darkens on hover; labels in muted text.
- Focus: purple border plus a soft purple halo; the leading icon turns purple. Error: red border, red halo on focus, red help text.
- Text is 16px with tabular numbers, so prices and phone numbers line up and tablets don't zoom in.
- Prefix and suffix (₹, kg, %) sit inline in muted text, as part of the value, not in a grey box.
- Disabled is a flat grey fill; read-only is muted with a dashed outline. `required` adds a red asterisk. `multiline` gives a textarea.

Props: `label?: string; required?: boolean; hint?: string; help?: string; error?: string; icon?: IconName; prefix?: string; suffix?: string; multiline?: boolean; size?: 'md' | 'lg'; value?: string; placeholder?: string; disabled?: boolean`
