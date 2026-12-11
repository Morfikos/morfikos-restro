# @morfikos/design-system

The **Restaurant Design System** for the Morfikos apps: design tokens, 41 React components, 46 icons and the rules for building screens. It's calm and minimal, with one purple accent on warm neutrals.

- **See every component:** `pnpm --filter @morfikos/design-system dev` → http://localhost:5180 (has a light/dark switch).
- **Design rules:** [docs/guidelines.md](docs/guidelines.md). Read this first.
- **One component's purpose and props:** `docs/components/<Name>.md`, with more detail in `docs/api/components/<Name>.md`.

## Use it in an app

1. Add the dependency to the app's `package.json`, then run `pnpm install`:
   ```json
   "@morfikos/design-system": "workspace:*"
   ```
2. Import the styles once, in the app's global CSS or `main.tsx`:
   ```css
   @import "tailwindcss";
   @import "@morfikos/design-system/styles.css";   /* tokens + component styles */
   @import "@morfikos/design-system/tailwind.css"; /* optional: bg-rds-surface, text-rds-ink … */
   ```
3. Load the **Inter** font (the system falls back to system-ui without it).
4. Use the components:
   ```tsx
   import { Button, PageHeader, StatCard } from "@morfikos/design-system";

   <PageHeader
       eyebrow="Floor & table management"
       title="Tables"
       actions={<Button icon="plus" onClick={addTable}>Add table</Button>}
   />
   ```

**Dark mode:** set `data-theme="dark"` (or the `.dark-mode` class the apps' ThemeProvider uses) on `<html>`. Every token, and every component, switches.

## How the existing apps follow it (Untitled UI bridge)

The owner, staff and guest apps are built with Untitled UI. Their `globals.css` imports, after Untitled UI's `theme.css`:

```css
@import "@morfikos/design-system/styles.css";
@import "@morfikos/design-system/tailwind.css";
@import "@morfikos/design-system/untitled-bridge.css";
```

[untitled-bridge.css](src/styles/untitled-bridge.css) points Untitled UI's variables at the design tokens:

| Untitled UI variable | Points at |
|---|---|
| `bg-primary` | `surface` |
| `bg-secondary` | `bg` |
| `bg-tertiary` | `surface-muted` |
| `text-primary` / `text-tertiary` / `text-placeholder` | `ink` / `ink-muted` / `ink-subtle` |
| `border-secondary` / `border-primary` | `border` / `border-strong` |
| `brand-*` scale, `bg-brand-solid` | shades of `primary` |
| success / warning / error | `success` / `warning` / `danger` and their `-soft` versions |
| corners | `rounded-lg` 12px, `rounded-xl` 16px, `rounded-2xl` 20px |
| shadows | the design system's three soft shadows |

So every existing screen follows the tokens without changing component code. To change the look of all apps, edit `tokens.css`, not individual screens.

The design system's radius and shadow variables are named `--rds-radius-*` and `--rds-shadow-*` (not `--radius-*` / `--shadow-*` as in the original export), because Tailwind already uses those names with different values.

## How it works

```
tokens.css      → colours, spacing, radius, shadows, type as CSS variables (light + dark)
components.css  → .rds-* classes that use only those variables
components.js   → 41 React components that render .rds-* classes
tailwind.css    → the same tokens as Tailwind utilities, for your own markup
```

1. **Tokens are the single source of truth.** No component hard-codes a colour or size; they all use `var(--primary)`, `var(--space-4)` and so on. Change a token in `tokens.css` and every screen follows. Dark mode is just a second set of values.
2. **Components are plain React** (`React.createElement`, no extra libraries). Their CSS classes are prefixed `rds-`, so they don't clash with Untitled UI or Tailwind.
3. **Tailwind utilities are prefixed too** (`bg-rds-surface`, `text-rds-ink-muted`, `rounded-rds-lg`, `shadow-rds-sm`, `text-rds-page-title`). That's because Untitled UI already uses names like `bg-primary` with a different meaning. Spacing needs no mapping: Tailwind's `p-4`, `gap-6` and similar already equal `space-4` (16px), `space-6` (24px) and so on.

## The rules in short

- **One accent.** Only the most important action or the current selection is purple (`primary`).
- **Neutrals do the work.** Page on `bg` (warm off-white), content in white `surface` cards with a hairline `border`.
- **Status colour stays small:** green = good/free/paid, amber = needs attention, red = problem, grey = nothing to do. Use it only in dots, badges and short text, always paired with a word.
- **Every page has the same shape:** `PageHeader` → `Tabs` → a row of `StatCard`s → `Toolbar` → cards or a `DataTable`.
- **Design the empty state first.** Use `EmptyState` with one action; stat cards show zeros with a caption instead of hiding.

## Components (41)

| Group | Components |
|---|---|
| Basics | Button, Badge, VegMark, Avatar, IconTile, Icon |
| Inputs | TextField, Select, Checkbox, Toggle, SettingRow, OptionCard, ChipSelect, QuantityStepper, NumericKeypad, DateRangePicker, FileUpload |
| Layout | PageHeader, Card, Dialog, Tabs, NavItem, Sidebar, TopBar, Toolbar, Menu, Pagination |
| Data | StatCard, ProgressBar, EmptyState, Alert, Toast, DataTable, ListItem, Chart |
| Restaurant | DishCard, POSItemTile, OrderLine, OrderSummary, OrderCard, TableCard |

Icons: `<Icon name="receipt" />`. The list of names is exported as `iconNames`; the SVG files are at `@morfikos/design-system/icons/<name>.svg`.

## Things to know before building real screens

These components came from a design tool, so some behave like mock-ups:

- **Demo defaults.** Props you leave out get sample content (e.g., `Avatar` shows "Aarav Mehta", `Select` shows "Dine-in / Takeaway / Delivery", `DataTable` and `Chart` show sample rows). Always pass real data.
- **`Dialog` is only the panel.** It has no backdrop, portal or focus trap. Wrap it in your own overlay (or a React Aria `Modal`) when you use it as a popup.
- **Some components are display-only.** For example, `Sidebar` takes item names as strings and calls `onNavigate(name)`, and `Toolbar` filters are labels without callbacks. Wire routing and filtering around them, or extend them.
- **`Button` and `TextField` pass every other prop** (`onClick`, `onChange`, `disabled`, `name`…) to the native element. Other components accept only the props in `src/components.d.ts`.

## Files

| Path | What it is |
|---|---|
| `src/components.js` | The components: the design tool's `bundle.js`, converted to an ES module (code unchanged) |
| `src/components.d.ts` | Their TypeScript props |
| `src/styles/tokens.css` | Design tokens (light + dark) |
| `src/styles/components.css` | Component styles (`.rds-*`) |
| `src/styles/index.css` | tokens + components; what apps import as `styles.css` |
| `src/styles/base.css` | Optional `body`/box-sizing defaults for an app built only with this system |
| `src/styles/tailwind.css` | Tailwind v4 theme for the tokens |
| `src/styles/untitled-bridge.css` | Maps Untitled UI's variables to the tokens (used by the apps) |
| `src/tokens.json` | Tokens with descriptions, as data |
| `assets/icons`, `assets/food` | SVG icons, and placeholder dish illustrations (mock-ups only) |
| `docs/` | Guidelines and per-component docs from the design tool |
| `preview/` | The component gallery |

**Updating from a new export:**
1. Replace `src/styles/tokens.css` and `components.css` (drop the export's global `*`, `body` and `button` rules from `components.css`).
2. Rename `--radius-*` → `--rds-radius-*` and `--shadow-sm/md/lg` → `--rds-shadow-*`.
3. Change `[data-theme="dark"]` to `[data-theme="dark"], .dark-mode`.
4. Re-convert `bundle.js` the same way: remove the IIFE wrapper, `import * as React from "react"` instead of `window.React`, and `export { … }` instead of `window.RestaurantDS = …`.
