# DishCard

A dish in the menu manager: photo, visibility and stock badges, code, veg mark, category, channels, price and edit.
- No photo: a quiet placeholder ("No photo uploaded"). No description: a faint italic line.
- Price is the only purple text on the card.

Props: `name?: string; price?: number; image?: string; imageAlt?: string; veg?: 'veg' | 'non-veg' | 'egg'; code?: string; category?: string; description?: string; channels?: string[]; visible?: boolean; inStock?: boolean; onEdit?: () => void; onMore?: () => void`
