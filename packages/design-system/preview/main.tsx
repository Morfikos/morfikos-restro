import { StrictMode, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import * as DS from "../src/index";
import "../src/styles/base.css";
import "../src/styles/index.css";

/** One labelled demo in the gallery. */
function Demo({ name, wide, children }: { name: string; wide?: boolean; children: ReactNode }) {
    return (
        <section
            style={{
                gridColumn: wide ? "1 / -1" : undefined,
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
                minWidth: 0,
            }}
        >
            <span className="rds-demo-label">{name}</span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-3)", alignItems: "flex-start" }}>{children}</div>
        </section>
    );
}

/** A group of demos, e.g. "Inputs". */
function Group({ title, children }: { title: string; children: ReactNode }) {
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
            <h2 className="rds-t-title" style={{ margin: 0 }}>
                {title}
            </h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "var(--space-6)" }}>{children}</div>
        </div>
    );
}

function Gallery() {
    const [theme, setTheme] = useState("light");
    const [qty, setQty] = useState(2);
    const [toggle, setToggle] = useState(true);
    const [page, setPage] = useState(1);
    const [nav, setNav] = useState("Menu & dishes");

    const changeTheme = (value: string) => {
        setTheme(value);
        document.documentElement.dataset.theme = value;
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-12)", padding: "var(--space-8)", maxWidth: 1400, margin: "0 auto" }}>
            <DS.PageHeader
                eyebrow="Morfikos"
                title="Restaurant Design System"
                subtitle={`All 41 components, rendered from @morfikos/design-system. ${DS.iconNames.length} icons.`}
                actions={<DS.Tabs items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} value={theme} onChange={changeTheme} />}
            />

            <Group title="Basics">
                <Demo name="Button">
                    <DS.Button icon="plus">Add dish</DS.Button>
                    <DS.Button variant="secondary" icon="refresh">Refresh</DS.Button>
                    <DS.Button variant="ghost">Cancel</DS.Button>
                    <DS.Button variant="danger" icon="trash">Delete</DS.Button>
                    <DS.Button loading>Saving</DS.Button>
                    <DS.Button disabled>Disabled</DS.Button>
                    <DS.Button variant="secondary" icon="more-vertical" label="More" />
                </Demo>
                <Demo name="Badge">
                    <DS.Badge tone="success" dot>Available</DS.Badge>
                    <DS.Badge tone="warning" dot>Preparing</DS.Badge>
                    <DS.Badge tone="danger" dot>Late</DS.Badge>
                    <DS.Badge tone="primary">Running</DS.Badge>
                    <DS.Badge>Reserved</DS.Badge>
                    <DS.Badge tone="primary" count={3}>New</DS.Badge>
                </Demo>
                <Demo name="VegMark">
                    <DS.VegMark type="veg" />
                    <DS.VegMark type="non-veg" />
                    <DS.VegMark type="egg" />
                </Demo>
                <Demo name="Avatar">
                    <DS.Avatar name="Aarav Mehta" size="sm" />
                    <DS.Avatar name="Priya Shah" />
                    <DS.Avatar name="Ravi Kumar" size="lg" variant="soft" />
                </Demo>
                <Demo name="IconTile">
                    <DS.IconTile icon="receipt" />
                    <DS.IconTile icon="check-circle" tone="success" />
                    <DS.IconTile icon="alert-triangle" tone="warning" />
                    <DS.IconTile icon="alert-circle" tone="danger" size="lg" />
                </Demo>
                <Demo name={`Icon (${DS.iconNames.length})`} wide>
                    {DS.iconNames.map((name) => (
                        <span key={name} title={name} style={{ color: "var(--ink-muted)" }}>
                            <DS.Icon name={name} label={name} />
                        </span>
                    ))}
                </Demo>
            </Group>

            <Group title="Inputs">
                <Demo name="TextField">
                    <DS.TextField label="Dish name" placeholder="e.g. Paneer tikka" required />
                    <DS.TextField label="Price" prefix="₹" placeholder="0.00" />
                    <DS.TextField label="Search" icon="search" placeholder="Search dishes" error="Nothing matches this search" />
                </Demo>
                <Demo name="Select">
                    <DS.Select label="Order type" defaultValue="Dine-in" />
                </Demo>
                <Demo name="Checkbox">
                    <DS.Checkbox label="Send KOT automatically" description="Print as soon as an order is placed" defaultChecked />
                    <DS.Checkbox label="Indeterminate" indeterminate />
                </Demo>
                <Demo name="Toggle">
                    <DS.Toggle label="Accept online orders" checked={toggle} onChange={setToggle} />
                </Demo>
                <Demo name="SettingRow">
                    <DS.SettingRow title="Service charge" description="Add 5% to dine-in bills" icon="percent" defaultChecked />
                </Demo>
                <Demo name="OptionCard">
                    <DS.OptionCard label="Half" price={180} selected />
                    <DS.OptionCard label="Full" price={320} />
                </Demo>
                <Demo name="ChipSelect">
                    <DS.ChipSelect label="Spice level" items={["Mild", "Medium", "Hot"]} defaultValue="Medium" />
                </Demo>
                <Demo name="QuantityStepper">
                    <DS.QuantityStepper value={qty} onChange={setQty} min={0} />
                </Demo>
                <Demo name="NumericKeypad">
                    <DS.NumericKeypad />
                </Demo>
                <Demo name="DateRangePicker">
                    <DS.DateRangePicker />
                </Demo>
                <Demo name="FileUpload">
                    <DS.FileUpload />
                </Demo>
            </Group>

            <Group title="Layout">
                <Demo name="PageHeader" wide>
                    <DS.PageHeader
                        eyebrow="Floor & table management"
                        title="Tables"
                        subtitle="See every table's status at a glance."
                        actions={<DS.Button icon="plus">Add table</DS.Button>}
                    />
                </Demo>
                <Demo name="Card">
                    <DS.Card title="Today" description="Sales so far">
                        <span className="rds-t-body">₹ 24,580</span>
                    </DS.Card>
                    <DS.Card variant="dashed" title="Dashed card" />
                </Demo>
                <Demo name="Dialog (panel only)">
                    <DS.Dialog title="Add new dish" subtitle="It appears on the menu right away.">
                        <DS.TextField label="Dish name" placeholder="e.g. Masala dosa" />
                    </DS.Dialog>
                </Demo>
                <Demo name="Tabs">
                    <DS.Tabs items={["All", "Dine-in", "Takeaway", "Delivery"]} defaultValue="All" />
                    <DS.Tabs variant="soft" items={[{ value: "new", label: "New", count: 4 }, { value: "ready", label: "Ready", dot: "success" }]} defaultValue="new" />
                </Demo>
                <Demo name="NavItem">
                    <DS.NavItem label="Dashboard" icon="layout" active />
                    <DS.NavItem label="Orders" icon="receipt" badge={3} />
                </Demo>
                <Demo name="Sidebar">
                    <DS.Sidebar brand="Morfikos" active={nav} onNavigate={setNav} />
                </Demo>
                <Demo name="TopBar" wide>
                    <DS.TopBar user="Priya Shah" />
                </Demo>
                <Demo name="Toolbar" wide>
                    <DS.Toolbar placeholder="Search dishes" filters={["Category", "Status"]} viewToggle />
                </Demo>
                <Demo name="Menu">
                    <DS.Menu />
                </Demo>
                <Demo name="Pagination">
                    <DS.Pagination page={page} pages={8} total={152} onChange={setPage} />
                </Demo>
            </Group>

            <Group title="Data">
                <Demo name="StatCard">
                    <DS.StatCard label="Net sales" value="₹ 24,580" caption="vs yesterday" trend="up" delta="12%" icon="receipt" />
                    <DS.StatCard label="Bills" value="0" caption="0 settled bills" icon="file-text" />
                    <DS.StatCard label="Loading" loading />
                </Demo>
                <Demo name="ProgressBar">
                    <div style={{ width: 280 }}>
                        <DS.ProgressBar value={62} label="Paneer stock" />
                    </div>
                    <div style={{ width: 280 }}>
                        <DS.ProgressBar value={12} label="Milk" tone="danger" valueLabel="1.2 L left" />
                    </div>
                </Demo>
                <Demo name="EmptyState">
                    <DS.EmptyState title="No dishes yet" description="Add your first dish to start taking orders." actionLabel="Add dish" actionIcon="plus" />
                </Demo>
                <Demo name="Alert">
                    <DS.Alert tone="warning" title="Low stock">Paneer is below the reorder level.</DS.Alert>
                    <DS.Alert tone="danger" title="Printer offline">KOTs are queued until it reconnects.</DS.Alert>
                </Demo>
                <Demo name="Toast">
                    <DS.Toast />
                </Demo>
                <Demo name="DataTable" wide>
                    <DS.DataTable />
                </Demo>
                <Demo name="ListItem">
                    <DS.ListItem title="Priya Shah" description="Manager · Talwandi" avatar="Priya Shah" meta="Active" />
                </Demo>
                <Demo name="Chart">
                    <div style={{ width: 340 }}>
                        <DS.Chart type="bar" />
                    </div>
                    <div style={{ width: 340 }}>
                        <DS.Chart type="donut" />
                    </div>
                    <div style={{ width: 340 }}>
                        <DS.Chart type="line" data={[]} emptyText="Sales will appear after your first bill." />
                    </div>
                </Demo>
            </Group>

            <Group title="Restaurant">
                <Demo name="DishCard">
                    <div style={{ width: 300 }}>
                        <DS.DishCard name="Paneer wrap" price={180} veg="veg" category="Wraps" image="/food/paneer-wrap.svg" />
                    </div>
                    <div style={{ width: 300 }}>
                        <DS.DishCard name="Chicken biryani" price={320} veg="non-veg" category="Mains" inStock={false} />
                    </div>
                </Demo>
                <Demo name="POSItemTile">
                    <div style={{ width: 170 }}>
                        <DS.POSItemTile name="Masala chai" price={40} image="/food/masala-chai.svg" quantity={2} />
                    </div>
                    <div style={{ width: 170 }}>
                        <DS.POSItemTile name="Veg burger" price={120} image="/food/veg-burger.svg" soldOut />
                    </div>
                </Demo>
                <Demo name="OrderLine">
                    <div style={{ width: 360 }}>
                        <DS.OrderLine name="Paneer tikka" notes="Less spicy" quantity={qty} onQuantityChange={setQty} price={260} />
                        <DS.OrderLine name="Masala chai" quantity={1} price={40} status="sent" sentAt="2 min ago" />
                    </div>
                </Demo>
                <Demo name="OrderSummary">
                    <div style={{ width: 360 }}>
                        <DS.OrderSummary />
                    </div>
                </Demo>
                <Demo name="OrderCard">
                    <div style={{ width: 300 }}>
                        <DS.OrderCard status="new" />
                    </div>
                    <div style={{ width: 300 }}>
                        <DS.OrderCard status="late" variant="kitchen" />
                    </div>
                </Demo>
                <Demo name="TableCard">
                    <DS.TableCard name="T1" status="available" seats={4} />
                    <DS.TableCard name="T2" status="running" shape="round" />
                    <DS.TableCard name="T3" status="bill" />
                    <DS.TableCard name="T4" status="reserved" shape="rect" seats={6} />
                </Demo>
            </Group>
        </div>
    );
}

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <Gallery />
    </StrictMode>,
);
