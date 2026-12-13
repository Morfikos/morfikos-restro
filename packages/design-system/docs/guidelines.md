# Restaurant Design System

Calm, minimal screens for restaurant and cafe teams: POS, tables, menu, kitchen and back office. One purple accent on warm neutrals, lots of whitespace, and no decoration that doesn't help someone finish a task.

## Principles

- **One accent.** `primary` (purple) marks the single most important action and the current selection. Nothing else on the screen is purple.
- **Neutrals do the work.** Pages sit on `bg` (warm off-white). Content sits in white `surface` cards with a hairline `border`. Use `surface-muted` for quiet fills.
- **Colour means status, and only small.** Green, amber and red appear as dots, short text, icons and soft badges, never as large fills or coloured card borders.
- **Every screen has an empty state.** Design the "no data yet" version first: say what will appear and give the one action that fills it.

## Colour

| Token | Use it for |
| --- | --- |
| `bg` | The page behind everything |
| `surface` | Cards, inputs, dialogs, sidebar |
| `surface-muted` | Tab tracks, hover rows, photo placeholders, skeletons |
| `border` / `border-strong` | Card hairlines / input and checkbox outlines |
| `ink` / `ink-muted` / `ink-subtle` | Titles / descriptions and meta / placeholders and field icons |
| `primary` | Primary button, selected tab, toggle on, checked box |
| `primary-soft` / `primary-text` | Active nav item, selected option, icon tiles / eyebrows, links, purple icons |

### Status colours

There are only three, plus grey. Always pair the colour with a word.

| Colour | Means | Restaurant examples |
| --- | --- | --- |
| `success` (green) | Good, done, free | Available table, in stock, paid, ready, active coupon |
| `warning` (amber) | Needs attention soon | Bill ready, preparing, due soon, low stock, scheduled |
| `danger` (red) | Problem, stop | Late, failed, out of stock, sold out, void, delete |
| grey (`neutral` tone) | Nothing to act on | Reserved, expired, served, disabled |

Purple (`primary` tone) is used for "in progress, ours" states such as a running table or a new order.

Each status has a `-soft` background for badges and banners. Charts use purple shades only (`chart-1` to `chart-3`), so data never looks like a warning.

Both themes are defined. Dark mode suits dim dining rooms and kitchen screens.

## Type

Inter throughout:

- `eyebrow`: uppercase, spaced and in `primary-text`, above every page title ("FLOOR & TABLE MANAGEMENT").
- `page-title`: one per page.
- `title`: card, dialog and empty-state titles.
- `heading`: item names and row titles.
- `body`: subtitles and copy, usually `ink-muted`.
- `small`: buttons, tabs, labels and table text.
- `caption`: help text.
- `stat`: big numbers, with tabular numerals.

Use sentence case everywhere except the eyebrow.

## Space and shape

Spacing comes from one scale: 4, 8, 12, 16, 24, 32, 48 (`space-1` … `space-12`).

- **Page:** `space-8` padding, `space-6` between sections, `space-8` between the page header and content.
- **Cards:** `space-6` padding (`space-4` when compact), `space-4` between cards, `space-3` between a card title and its content.
- **Fields:** label → field `space-2`, `space-4` between fields, `space-4` padding inside. Inputs are 48px tall.
- **Buttons:** 36 / 44 / 52px tall, with `space-2` between buttons.
- **Rows** (settings, list items, order lines, table cells): `space-3` × `space-4`.

Corners:

- `radius-md` (12px): buttons, inputs, tab tracks.
- `radius-lg` (16px): cards and menus.
- `radius-xl` (20px): dialogs.
- `radius-pill`: badges, chips, toggles and avatars.

Shadows are barely there: `shadow-sm` on cards, `shadow-md` on popovers and toasts, `shadow-lg` on dialogs.

Focus is a 2px `primary-text` outline. Focused inputs get a purple border with a `primary-soft` halo.

## Components

There are 41 components. Several do more than one job, so you rarely need a new one.

- **Basics:** `Button` (primary, secondary, ghost, danger; also icon-only), `Badge` (status, channels, counts, removable filters), `VegMark`, `Avatar`, `IconTile`, `Icon`.
- **Inputs:** `TextField` (icons, prefix/suffix, textarea), `Select`, `Checkbox`, `Toggle`, `SettingRow`, `OptionCard`, `ChipSelect`, `QuantityStepper`, `NumericKeypad`, `DateRangePicker`, `FileUpload`.
- **Layout:** `PageHeader`, `Card`, `Dialog`, `Tabs` (view switch and status filter), `NavItem`, `Sidebar`, `TopBar`, `Toolbar`, `Menu`, `Pagination`.
- **Data:** `StatCard`, `ProgressBar`, `EmptyState`, `Alert`, `Toast`, `DataTable`, `ListItem`, `Chart`.
- **Restaurant:** `DishCard`, `POSItemTile`, `OrderLine`, `OrderSummary`, `OrderCard` (live and kitchen), `TableCard`.

### Building a page

Every page is built the same way:

1. `PageHeader`: eyebrow, title, subtitle, and actions on the right (secondary buttons first, one primary last).
2. `Tabs`, if the page has views.
3. A row of `StatCard`s, if numbers matter.
4. A `Toolbar`.
5. The content: a grid of cards, or a `DataTable`.

### No data and with data

- **Stat cards** show zeros with a caption that explains them ("₹ 0", "0 settled bills"). Don't hide them.
- **Lists and grids** show an `EmptyState` (dashed) with one action ("Add dish", "Add first staff member").
- **Tables** keep their headers and show "No results found." in one calm line.
- **Charts** show a dashed placeholder with a sentence, never an empty axis.
- **Bills** show a hint and a disabled action until the first item is added.
- **While loading,** show skeletons in place, or a spinner and one line for whole panels.

## Imagery

Dish photos fill the top of `DishCard` and `POSItemTile` and are cropped to fit. Without a photo, show the quiet "No photo uploaded" placeholder. The `Food` asset group holds placeholder illustrations for mockups only.

## Iconography

Use the 46 line icons through `Icon` (24px grid, 2px stroke, `currentColor`). Icons are `ink-subtle` in fields, `primary-text` in secondary buttons and tiles, and `ink-muted` in navigation. Use one icon per control and no emoji. The Icons asset group has the same icons as SVG files (`#16151f`) for use in `<img>`.
