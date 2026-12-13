# Button

The one button for every action, tuned for a busy counter: big touch targets and a visible press on tablets.
- `primary`: solid purple with a soft raised edge. One per area: the action that moves the order forward ("Send KOT", "Pay ₹1,240", "Save").
- `secondary`: white with a warm outline that darkens on hover; its icon is purple ("Hold order", "Receive", "Export").
- `ghost`: no border, for close, row actions and toolbars. `danger`: red text and a red outline; turns solid red only while pressed (delete, void, cancel order).
- Every variant shrinks slightly when pressed, and shows a 2px purple focus ring for keyboards.
- Disabled is a flat grey fill with grey text (not see-through), so it never reads as a faded primary.
- Sizes: `sm` 36px for tables and cards, `md` 44px default, `lg` 56px for the till and checkout. Corners are nearly square: 6px small, 8px default, 10px large.
- Leave out the children and pass `icon` and `label` for an icon-only button.

Props: `variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md' | 'lg'; icon?: IconName; trailingIcon?: IconName; label?: string; loading?: boolean; block?: boolean`
