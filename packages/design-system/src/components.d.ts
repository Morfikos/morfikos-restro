// Types for components.js. From the design tool's export (components/index.d.ts),
// with the window.RestaurantDS global removed, iconNames added, and native
// attributes (onClick, onChange, disabled, children…) added to Button and
// TextField, which pass them through to the underlying element.
import type * as React from 'react';
export type IconName = 'plus' | 'minus' | 'check' | 'x' | 'chevron-down' | 'chevron-up' | 'chevron-right' | 'chevron-left' | 'chevrons-up-down' | 'arrow-right' | 'arrow-up' | 'search' | 'alert-triangle' | 'info' | 'alert-circle' | 'check-circle' | 'trash' | 'edit' | 'refresh' | 'user' | 'clock' | 'filter' | 'menu' | 'more-horizontal' | 'more-vertical' | 'settings' | 'inbox' | 'receipt' | 'printer' | 'calendar' | 'bell' | 'download' | 'wifi-off' | 'spinner' | 'pie-chart' | 'layout' | 'users' | 'package' | 'shopping-bag' | 'file-text' | 'percent' | 'user-plus' | 'upload-cloud' | 'note' | 'arrow-left' | 'link';
export interface ButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> { children?: React.ReactNode; variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md' | 'lg'; icon?: IconName; trailingIcon?: IconName; label?: string; loading?: boolean; block?: boolean }
export declare function Button(props: ButtonProps): React.ReactElement;
export interface BadgeProps { tone?: 'neutral' | 'primary' | 'success' | 'warning' | 'danger'; variant?: 'soft' | 'outline' | 'solid'; size?: 'sm' | 'md'; dot?: boolean; icon?: IconName; count?: number; onRemove?: () => void; children?: React.ReactNode }
export declare function Badge(props: BadgeProps): React.ReactElement;
export interface VegMarkProps { type?: 'veg' | 'non-veg' | 'egg'; label?: string; showLabel?: boolean }
export declare function VegMark(props: VegMarkProps): React.ReactElement;
export interface AvatarProps { name?: string; initials?: string; src?: string; size?: 'sm' | 'md' | 'lg'; variant?: 'solid' | 'soft' }
export declare function Avatar(props: AvatarProps): React.ReactElement;
export interface IconTileProps { icon: IconName; size?: 'sm' | 'md' | 'lg'; tone?: 'neutral' | 'primary' | 'success' | 'warning' | 'danger' }
export declare function IconTile(props: IconTileProps): React.ReactElement;
export interface IconProps { name: IconName; size?: number; label?: string; className?: string }
export declare function Icon(props: IconProps): React.ReactElement;
export interface TextFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement & HTMLTextAreaElement>, 'size' | 'prefix' | 'value'> { className?: string; label?: string; required?: boolean; hint?: string; help?: string; error?: string; icon?: IconName; prefix?: string; suffix?: string; multiline?: boolean; size?: 'md' | 'lg'; value?: string; placeholder?: string; disabled?: boolean }
export declare function TextField(props: TextFieldProps): React.ReactElement;
export interface SelectProps { label?: string; options?: (string | { value: string; label: string })[]; value?: string; defaultValue?: string; onChange?: (v: string) => void; placeholder?: string; icon?: IconName; open?: boolean; defaultOpen?: boolean; disabled?: boolean }
export declare function Select(props: SelectProps): React.ReactElement;
export interface CheckboxProps { checked?: boolean; defaultChecked?: boolean; indeterminate?: boolean; label?: string; description?: string; disabled?: boolean; onChange?: (v: boolean) => void }
export declare function Checkbox(props: CheckboxProps): React.ReactElement;
export interface ToggleProps { checked?: boolean; defaultChecked?: boolean; onChange?: (v: boolean) => void; label: string; disabled?: boolean }
export declare function Toggle(props: ToggleProps): React.ReactElement;
export interface SettingRowProps { title: string; description?: string; icon?: IconName; dot?: 'success' | 'warning' | 'danger' | 'primary' | 'ink'; control?: React.ReactNode; checked?: boolean; defaultChecked?: boolean; onChange?: (v: boolean) => void; muted?: boolean }
export declare function SettingRow(props: SettingRowProps): React.ReactElement;
export interface OptionCardProps { label: string; description?: string; icon?: IconName; dot?: 'success' | 'warning' | 'danger'; price?: number | string; selected?: boolean; multiple?: boolean; align?: 'start' | 'center'; disabled?: boolean; onSelect?: () => void }
export declare function OptionCard(props: OptionCardProps): React.ReactElement;
export interface ChipSelectProps { items?: (string | { value: string; label: string; icon?: IconName })[]; value?: string | string[]; defaultValue?: string | string[]; multiple?: boolean; unavailable?: string[]; size?: 'sm' | 'md'; label?: string; action?: React.ReactNode; onChange?: (v: any) => void }
export declare function ChipSelect(props: ChipSelectProps): React.ReactElement;
export interface QuantityStepperProps { value: number; onChange?: (n: number) => void; min?: number; max?: number; size?: 'sm' | 'md' | 'lg' }
export declare function QuantityStepper(props: QuantityStepperProps): React.ReactElement;
export interface NumericKeypadProps { onKey?: (key: string) => void; keys?: string[] }
export declare function NumericKeypad(props: NumericKeypadProps): React.ReactElement;
export interface DateRangePickerProps { year?: number; month?: number; defaultRange?: [number[], number[]]; presets?: string[]; onApply?: () => void; onCancel?: () => void }
export declare function DateRangePicker(props: DateRangePickerProps): React.ReactElement;
export interface FileUploadProps { variant?: 'default' | 'accent'; title?: string; hint?: string; error?: string; icon?: IconName; accept?: string; onChange?: React.ChangeEventHandler<HTMLInputElement> }
export declare function FileUpload(props: FileUploadProps): React.ReactElement;
export interface PageHeaderProps { eyebrow?: string | null; title?: string; subtitle?: string | null; actions?: React.ReactNode }
export declare function PageHeader(props: PageHeaderProps): React.ReactElement;
export interface CardProps { title?: string; description?: string; eyebrow?: string; icon?: IconName; actions?: React.ReactNode; variant?: 'default' | 'muted' | 'dashed'; padding?: 'md' | 'sm'; children?: React.ReactNode }
export declare function Card(props: CardProps): React.ReactElement;
export interface DialogProps { title?: string; subtitle?: string; icon?: IconName; size?: 'md' | 'sm'; children?: React.ReactNode; footer?: React.ReactNode | null; confirmLabel?: string; onClose?: () => void; onConfirm?: () => void }
export declare function Dialog(props: DialogProps): React.ReactElement;
export interface TabsProps { items?: (string | { value: string; label: string; icon?: IconName; count?: number; dot?: 'success' | 'warning' | 'danger' | 'primary' })[]; value?: string; defaultValue?: string; onChange?: (v: string) => void; variant?: 'solid' | 'soft'; prefix?: string; fill?: boolean }
export declare function Tabs(props: TabsProps): React.ReactElement;
export interface NavItemProps { label?: string; icon?: IconName; child?: boolean; active?: boolean; expanded?: boolean; badge?: number; onClick?: () => void }
export declare function NavItem(props: NavItemProps): React.ReactElement;
export interface SidebarProps { brand?: string; groups?: { label: string; icon: IconName; items: string[]; open?: boolean }[]; active?: string; footer?: [IconName, string][]; onNavigate?: (page: string) => void }
export declare function Sidebar(props: SidebarProps): React.ReactElement;
export interface TopBarProps { user?: string; actions?: React.ReactNode; children?: React.ReactNode; onToggleSidebar?: () => void }
export declare function TopBar(props: TopBarProps): React.ReactElement;
export interface ToolbarProps { placeholder?: string; filters?: string[]; viewToggle?: boolean; view?: 'grid' | 'list'; onViewChange?: (v: string) => void; actions?: React.ReactNode; framed?: boolean }
export declare function Toolbar(props: ToolbarProps): React.ReactElement;
export interface MenuProps { items?: ({ label: string; icon?: IconName; danger?: boolean; disabled?: boolean; shortcut?: string; onClick?: () => void } | { divider: true })[]; label?: string }
export declare function Menu(props: MenuProps): React.ReactElement;
export interface PaginationProps { page?: number; pages?: number; total?: number; onChange?: (page: number) => void }
export declare function Pagination(props: PaginationProps): React.ReactElement;
export interface StatCardProps { label?: string; value?: string; caption?: string; icon?: IconName | null; trend?: 'up' | 'down'; delta?: string; loading?: boolean; children?: React.ReactNode }
export declare function StatCard(props: StatCardProps): React.ReactElement;
export interface ProgressBarProps { value: number; max?: number; label?: string; valueLabel?: string; tone?: 'success' | 'warning' | 'danger' }
export declare function ProgressBar(props: ProgressBarProps): React.ReactElement;
export interface EmptyStateProps { state?: 'empty' | 'no-results' | 'loading' | 'error' | 'locked' | 'success'; title?: string; description?: string; icon?: IconName; actionLabel?: string; actionIcon?: IconName; onAction?: () => void; variant?: 'dashed' | 'card' | 'plain' }
export declare function EmptyState(props: EmptyStateProps): React.ReactElement;
export interface AlertProps { tone?: 'info' | 'success' | 'warning' | 'danger'; title?: string; children?: React.ReactNode; icon?: IconName; action?: React.ReactNode }
export declare function Alert(props: AlertProps): React.ReactElement;
export interface ToastProps { title?: string; description?: string | null; icon?: IconName; tone?: string; actionLabel?: string | null; onAction?: () => void; onClose?: (() => void) | null }
export declare function Toast(props: ToastProps): React.ReactElement;
export interface DataTableProps { columns?: { key: string; label: string; sort?: boolean; align?: 'end' }[]; rows?: Record<string, any>[]; loading?: boolean; emptyText?: string; pagination?: boolean }
export declare function DataTable(props: DataTableProps): React.ReactElement;
export interface ListItemProps { title?: string; description?: string; avatar?: string; icon?: IconName; image?: string; meta?: React.ReactNode; metaCaption?: string; action?: React.ReactNode; framed?: boolean; children?: React.ReactNode }
export declare function ListItem(props: ListItemProps): React.ReactElement;
export interface ChartProps { type?: 'line' | 'bar' | 'donut'; data?: ([string, number] | number)[]; labels?: string[]; label?: string; emptyText?: string }
export declare function Chart(props: ChartProps): React.ReactElement;
export interface DishCardProps { name?: string; price?: number; image?: string; imageAlt?: string; veg?: 'veg' | 'non-veg' | 'egg'; code?: string; category?: string; description?: string; channels?: string[]; visible?: boolean; inStock?: boolean; onEdit?: () => void; onMore?: () => void }
export declare function DishCard(props: DishCardProps): React.ReactElement;
export interface POSItemTileProps { name?: string; price?: number; image?: string; veg?: 'veg' | 'non-veg' | 'egg'; quantity?: number; soldOut?: boolean; onClick?: () => void }
export declare function POSItemTile(props: POSItemTileProps): React.ReactElement;
export interface OrderLineProps { name?: string; notes?: string; veg?: 'veg' | 'non-veg' | 'egg'; quantity?: number; price?: number; status?: 'open' | 'sent' | 'void'; sentAt?: string; onQuantityChange?: (n: number) => void; onRemove?: () => void }
export declare function OrderLine(props: OrderLineProps): React.ReactElement;
export interface OrderSummaryProps { title?: string; meta?: string; rows?: [string, number][]; total?: number; totalLabel?: string; actionLabel?: string; emptyText?: string; onAction?: () => void; children?: React.ReactNode }
export declare function OrderSummary(props: OrderSummaryProps): React.ReactElement;
export interface OrderCardProps { orderId?: string; channel?: string; status?: 'new' | 'preparing' | 'ready' | 'late' | 'served'; timer?: string; meta?: string | null; items?: string[]; note?: string; total?: number; actions?: React.ReactNode; variant?: 'default' | 'kitchen' }
export declare function OrderCard(props: OrderCardProps): React.ReactElement;
export interface TableCardProps { name?: string; shape?: 'square' | 'round' | 'rect'; seats?: number; status?: 'available' | 'running' | 'bill' | 'reserved' | 'disabled'; guests?: number; time?: string; amount?: number; selected?: boolean; onClick?: () => void }
export declare function TableCard(props: TableCardProps): React.ReactElement;
export declare const iconNames: IconName[];
