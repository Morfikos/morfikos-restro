# DataTable

A table with sortable headers, status badges, row actions and pagination.
- Empty: one calm line, "No results found." Loading: skeleton rows. Cells pad `space-3` × `space-4`; numbers right-aligned and tabular.
- A cell value of `{ badge: 'success', text: 'Active' }` renders as a status badge.

Props: `columns?: { key: string; label: string; sort?: boolean; align?: 'end' }[]; rows?: Record<string, any>[]; loading?: boolean; emptyText?: string; pagination?: boolean`
