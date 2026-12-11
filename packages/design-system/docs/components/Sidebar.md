# Sidebar

The app navigation: brand at the top, collapsible groups with a thin rail for child pages, settings at the bottom.

Props: `brand?: string; groups?: { label: string; icon: IconName; items: string[]; open?: boolean }[]; active?: string; footer?: [IconName, string][]; onNavigate?: (page: string) => void`
