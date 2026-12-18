# StatCard

One headline number with a label, a caption and an optional trend. No coloured borders: the number is the point.
- Works with no data: show "₹ 0" and a caption that says what will appear ("0 settled bills"). `loading` shows skeletons.

Props: `label?: string; value?: string; caption?: string; icon?: IconName | null; trend?: 'up' | 'down'; delta?: string; loading?: boolean; children?: React.ReactNode`
