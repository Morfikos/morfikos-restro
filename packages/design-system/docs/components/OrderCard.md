# OrderCard

A live order: number, channel, status with timer, items, total and the next action.
- Status: New (purple), Preparing (amber), Ready (green), Late (red border too), Served (grey).
- `variant="kitchen"` enlarges the order number and items for the kitchen display.

Props: `orderId?: string; channel?: string; status?: 'new' | 'preparing' | 'ready' | 'late' | 'served'; timer?: string; meta?: string | null; items?: string[]; note?: string; total?: number; actions?: React.ReactNode; variant?: 'default' | 'kitchen'`
