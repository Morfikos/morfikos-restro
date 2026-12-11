# OrderLine

An item in the current order: veg mark, name and notes, stepper, price and remove.
- After sending to the kitchen the stepper becomes "× 2" with "Sent to kitchen 12:41"; voided items are struck through.

Props: `name?: string; notes?: string; veg?: 'veg' | 'non-veg' | 'egg'; quantity?: number; price?: number; status?: 'open' | 'sent' | 'void'; sentAt?: string; onQuantityChange?: (n: number) => void; onRemove?: () => void`
