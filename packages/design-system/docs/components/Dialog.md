# Dialog

A modal for focused tasks such as adding a dish or confirming a void.
- Head: icon, title, close. Body scrolls; sections inside are `Card`s. Foot: Cancel (secondary) and one primary action.

Props: `title?: string; subtitle?: string; icon?: IconName; size?: 'md' | 'sm'; children?: React.ReactNode; footer?: React.ReactNode | null; confirmLabel?: string; onClose?: () => void; onConfirm?: () => void`
