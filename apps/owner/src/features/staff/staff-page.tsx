import { useState } from "react";
import { Alert, Button, EmptyState, PageHeader, Tabs, TextField, Toast } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import {
    downloadStaffFile,
    errorMessage,
    type InviteLinks,
    type StaffFormBody,
    type StaffLimits,
    type StaffPermission,
    type StaffPerson,
    type StaffRole,
    useStaffActions,
    useStaffActivity,
    useStaffBoard,
    useStaffHours,
} from "./api";
import { rupees } from "./format";
import { ActivityTab, HoursTab } from "./log-tabs";
import { PeopleTab } from "./people-tab";
import { ProfilePanel } from "./profile-panel";
import { RolesTab } from "./roles-tab";
import { ChangeRoleDialog, DeactivateDialog, InviteShareDialog, NewRoleDialog, RiskyPermissionDialog } from "./staff-dialogs";
import { StaffFormDialog } from "./staff-form-dialog";

type PageTab = "people" | "roles" | "activity" | "hours";

/** Adds days to YYYY-MM-DD. */
const addDays = (date: string, days: number) => {
    const value = new Date(`${date}T00:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
};

/**
 * Staff, roles & limits: who's working, what each role can do, and the
 * limits that keep cash safe.
 */
export const StaffPage = () => {
    const [tab, setTab] = useState<PageTab>("people");
    const [branchId, setBranchId] = useState<string | null>(null);
    const [weekStart, setWeekStart] = useState<string | null>(null);
    const board = useStaffBoard(branchId);
    const activity = useStaffActivity();
    const hours = useStaffHours(branchId, weekStart);
    const actions = useStaffActions();

    const [form, setForm] = useState<{ person: StaffPerson | null } | null>(null);
    const [formError, setFormError] = useState<string | null>(null);
    const [profileId, setProfileId] = useState<string | null>(null);
    const [roleFor, setRoleFor] = useState<StaffPerson | null>(null);
    const [deactivateFor, setDeactivateFor] = useState<StaffPerson | null>(null);
    const [invite, setInvite] = useState<(InviteLinks & { name: string; title: string }) | null>(null);
    const [newRoleOpen, setNewRoleOpen] = useState(false);
    const [risky, setRisky] = useState<{ role: StaffRole; permission: StaffPermission; label: string; allowed: boolean } | null>(null);
    const [renameFor, setRenameFor] = useState<StaffRole | null>(null);
    const [renameValue, setRenameValue] = useState("");
    const [deleteFor, setDeleteFor] = useState<StaffRole | null>(null);
    const [dialogError, setDialogError] = useState<string | null>(null);
    const [exporting, setExporting] = useState<"hours" | "log" | null>(null);
    const [toast, setToast] = useState<{ title: string; description?: string; tone?: "danger" } | null>(null);

    const notify = (title: string, description?: string, tone?: "danger") => {
        setToast({ title, description, tone });
        window.setTimeout(() => setToast((current) => (current?.title === title ? null : current)), 4500);
    };
    const fail = (title: string) => (error: unknown) => notify(title, errorMessage(error), "danger");

    const data = board.data;
    const activePeople = data?.people.filter((person) => person.status === "active").length ?? 0;
    const roleName = (roleId: string) => data?.roles.find((role) => role.id === roleId)?.name ?? "staff";

    const submitForm = (body: StaffFormBody) => {
        setFormError(null);
        const person = form?.person;
        if (person) {
            actions.update.mutate(
                { userId: person.userId, ...body },
                {
                    onSuccess: () => {
                        setForm(null);
                        notify("Changes saved", person.name);
                    },
                    onError: (error) => setFormError(errorMessage(error)),
                },
            );
            return;
        }
        actions.create.mutate(body, {
            onSuccess: (result) => {
                setForm(null);
                if (result.inviteUrl) {
                    setInvite({ ...result, name: body.name, title: `Invite ${body.name.split(" ")[0]}` });
                } else {
                    notify(`${body.name} added`, `They sign in with their phone and PIN as ${roleName(body.roleId)}`);
                }
            },
            onError: (error) => setFormError(errorMessage(error)),
        });
    };

    const resetPin = (person: StaffPerson) =>
        actions.resetPin.mutate(person.userId, {
            onSuccess: (links) => {
                setInvite({ ...links, name: person.name, title: person.invitePending ? `New invite for ${person.name.split(" ")[0]}` : `PIN reset for ${person.name}` });
                notify(person.invitePending ? `New invite for ${person.name}` : `PIN reset for ${person.name}`, "They get a WhatsApp link to set a new one");
            },
            onError: fail("PIN not reset"),
        });

    const activate = (person: StaffPerson) =>
        actions.activate.mutate(person.userId, { onSuccess: () => notify(`${person.name} reactivated`, "They can sign in again"), onError: fail("Not reactivated") });

    const togglePermission = (role: StaffRole, permission: StaffPermission, label: string, allowed: boolean, isRisky: boolean) => {
        if (isRisky && role.people > 0) {
            setRisky({ role, permission, label, allowed });
            return;
        }
        actions.setPermission.mutate(
            { roleId: role.id, permission, allowed },
            { onSuccess: () => notify(`${role.name} can ${allowed ? "now" : "no longer"} ${label.charAt(0).toLowerCase()}${label.slice(1)}`), onError: fail("Not saved") },
        );
    };

    const setLimit = (role: StaffRole, key: keyof StaffLimits, value: number | null) => {
        const money = key === "discountLimit" || key === "refundLimit";
        const names: Record<keyof StaffLimits, string> = { discountLimit: "discount limit", refundLimit: "refund limit", voidsPerShift: "voids per shift", drawerOpensPerShift: "drawer opens per shift" };
        actions.setLimits.mutate(
            { roleId: role.id, [key]: value },
            { onSuccess: () => notify(`${role.name} ${names[key]} set to ${value === null ? "no limit" : money ? rupees(value) : value}`), onError: fail("Limit not saved") },
        );
    };

    const exportHours = async () => {
        setExporting("hours");
        try {
            const query = new URLSearchParams({ ...(branchId && { branchId }), ...(weekStart && { weekStart }) });
            await downloadStaffFile(`/staff/hours/export?${query}`, "staff-hours.xlsx");
            notify("Hours exported for payroll", `${hours.data?.staff.length ?? data?.people.length ?? 0} staff · ${weekStart ? "week of " + weekStart : "this week"} · Excel`);
        } catch (error) {
            fail("Export failed")(error);
        } finally {
            setExporting(null);
        }
    };

    const exportLog = async () => {
        setExporting("log");
        try {
            await downloadStaffFile("/staff/activity/export", "staff-activity.csv");
            notify("Activity log exported", "CSV");
        } catch (error) {
            fail("Export failed")(error);
        } finally {
            setExporting(null);
        }
    };

    const moveWeek = (direction: -1 | 1 | 0) => {
        if (direction === 0 || !hours.data) {
            setWeekStart(null);
            return;
        }
        const next = addDays(hours.data.weekStart, direction * 7);
        setWeekStart(next);
    };

    const profilePerson = data?.people.find((person) => person.userId === profileId) ?? null;

    return (
        <div className="flex flex-col gap-6 p-6 lg:p-8">
            <PageHeader
                eyebrow="Operations"
                title="Staff, roles & limits"
                subtitle="Who's working, what each role can do, and the limits that keep cash safe"
                actions={
                    <>
                        <Button variant="secondary" icon="download" loading={exporting === "hours"} onClick={() => void exportHours()}>
                            Export hours
                        </Button>
                        <Button
                            icon="user-plus"
                            disabled={!data}
                            onClick={() => {
                                setFormError(null);
                                setForm({ person: null });
                            }}
                        >
                            Add staff
                        </Button>
                    </>
                }
            />

            <Tabs
                variant="soft"
                value={tab}
                onChange={(value) => setTab(value as PageTab)}
                items={[
                    { value: "people", label: "People", count: data ? activePeople : undefined },
                    { value: "roles", label: "Roles & limits" },
                    { value: "activity", label: "Activity", count: activity.data?.length || undefined },
                    { value: "hours", label: "Hours" },
                ]}
            />

            {board.isError ? (
                <EmptyState state="error" title="Couldn't load staff" description={errorMessage(board.error)} actionLabel="Try again" actionIcon="refresh" onAction={() => void board.refetch()} variant="card" />
            ) : !data ? (
                <EmptyState state="loading" title="Loading staff" variant="plain" />
            ) : tab === "people" ? (
                <PeopleTab
                    board={data}
                    branchId={branchId}
                    onBranchChange={setBranchId}
                    onOpenProfile={(person) => setProfileId(person.userId)}
                    onEdit={(person) => {
                        setFormError(null);
                        setForm({ person });
                    }}
                    onChangeRole={(person) => {
                        setDialogError(null);
                        setRoleFor(person);
                    }}
                    onResetPin={resetPin}
                    onDeactivate={(person) => {
                        setDialogError(null);
                        setDeactivateFor(person);
                    }}
                    onActivate={activate}
                    onAdd={() => setForm({ person: null })}
                />
            ) : tab === "roles" ? (
                <RolesTab
                    roles={data.roles}
                    pending={actions.setPermission.isPending || actions.setLimits.isPending}
                    onToggle={togglePermission}
                    onLimit={setLimit}
                    onNewRole={() => {
                        setDialogError(null);
                        setNewRoleOpen(true);
                    }}
                    onRename={(role) => {
                        setDialogError(null);
                        setRenameValue(role.name);
                        setRenameFor(role);
                    }}
                    onDelete={(role) => {
                        setDialogError(null);
                        setDeleteFor(role);
                    }}
                />
            ) : tab === "activity" ? (
                <ActivityTab entries={activity.data} loading={activity.isLoading} error={activity.error} exporting={exporting === "log"} onExport={() => void exportLog()} />
            ) : (
                <HoursTab hours={hours.data} loading={hours.isLoading} error={hours.error} exporting={exporting === "hours"} isThisWeek={weekStart === null} onExport={() => void exportHours()} onWeek={moveWeek} />
            )}

            {data && (
                <StaffFormDialog
                    isOpen={form !== null}
                    onClose={() => setForm(null)}
                    board={data}
                    person={form?.person ?? null}
                    branchId={branchId}
                    saving={actions.create.isPending || actions.update.isPending}
                    error={formError}
                    onSubmit={submitForm}
                />
            )}

            <ProfilePanel
                userId={profileId}
                onClose={() => setProfileId(null)}
                busy={actions.resetPin.isPending}
                onEdit={() => {
                    if (!profilePerson) return;
                    setProfileId(null);
                    setFormError(null);
                    setForm({ person: profilePerson });
                }}
                onResetPin={() => profilePerson && resetPin(profilePerson)}
                onDeactivate={() => {
                    if (!profilePerson) return;
                    setProfileId(null);
                    setDialogError(null);
                    setDeactivateFor(profilePerson);
                }}
                onActivate={() => profilePerson && activate(profilePerson)}
            />

            <ChangeRoleDialog
                person={roleFor}
                roles={data?.roles ?? []}
                isOwner={data?.isOwner ?? false}
                saving={actions.changeRole.isPending}
                error={dialogError}
                onClose={() => setRoleFor(null)}
                onSave={(roleId) =>
                    roleFor &&
                    actions.changeRole.mutate(
                        { userId: roleFor.userId, roleId },
                        {
                            onSuccess: () => {
                                notify(`${roleFor.name} is now ${roleName(roleId)}`);
                                setRoleFor(null);
                            },
                            onError: (error) => setDialogError(errorMessage(error)),
                        },
                    )
                }
            />

            <DeactivateDialog
                person={deactivateFor}
                saving={actions.deactivate.isPending}
                error={dialogError}
                onClose={() => setDeactivateFor(null)}
                onConfirm={(reason) =>
                    deactivateFor &&
                    actions.deactivate.mutate(
                        { userId: deactivateFor.userId, reason: reason || undefined },
                        {
                            onSuccess: () => {
                                notify(`${deactivateFor.name} deactivated`, "They can't sign in. Their history stays.");
                                setDeactivateFor(null);
                            },
                            onError: (error) => setDialogError(errorMessage(error)),
                        },
                    )
                }
            />

            <InviteShareDialog invite={invite} onClose={() => setInvite(null)} />

            <NewRoleDialog
                isOpen={newRoleOpen}
                roles={data?.roles ?? []}
                saving={actions.createRole.isPending}
                error={dialogError}
                onClose={() => setNewRoleOpen(false)}
                onCreate={(name, copyFromRoleId) =>
                    actions.createRole.mutate(
                        { name, copyFromRoleId },
                        {
                            onSuccess: () => {
                                setNewRoleOpen(false);
                                notify(`Role ${name} created`, `A copy of ${roleName(copyFromRoleId)}. Change its ticks and limits below.`);
                            },
                            onError: (error) => setDialogError(errorMessage(error)),
                        },
                    )
                }
            />

            <RiskyPermissionDialog
                request={risky ? { roleName: risky.role.name, people: risky.role.people, label: risky.label, allowed: risky.allowed } : null}
                saving={actions.setPermission.isPending}
                onClose={() => setRisky(null)}
                onConfirm={() => {
                    if (!risky) return;
                    actions.setPermission.mutate(
                        { roleId: risky.role.id, permission: risky.permission, allowed: risky.allowed },
                        {
                            onSuccess: () => {
                                notify(`${risky.role.name} can ${risky.allowed ? "now" : "no longer"} ${risky.label.charAt(0).toLowerCase()}${risky.label.slice(1)}`);
                                setRisky(null);
                            },
                            onError: (error) => {
                                setRisky(null);
                                fail("Not saved")(error);
                            },
                        },
                    );
                }}
            />

            <RdsModal
                isOpen={renameFor !== null}
                onClose={() => setRenameFor(null)}
                title={`Rename ${renameFor?.name ?? "role"}`}
                icon="edit"
                size="sm"
                footer={
                    <div className="flex w-full justify-end gap-2">
                        <Button variant="secondary" onClick={() => setRenameFor(null)}>
                            Cancel
                        </Button>
                        <Button
                            loading={actions.renameRole.isPending}
                            disabled={renameValue.trim().length < 2}
                            onClick={() =>
                                renameFor &&
                                actions.renameRole.mutate(
                                    { roleId: renameFor.id, name: renameValue.trim() },
                                    { onSuccess: () => setRenameFor(null), onError: (error) => setDialogError(errorMessage(error)) },
                                )
                            }
                        >
                            Save
                        </Button>
                    </div>
                }
            >
                <div className="flex flex-col gap-3">
                    <TextField label="Role name" value={renameValue} onChange={(event) => setRenameValue(event.target.value)} />
                    {dialogError && <Alert tone="danger" title={dialogError} />}
                </div>
            </RdsModal>

            <RdsModal
                isOpen={deleteFor !== null}
                onClose={() => setDeleteFor(null)}
                title={`Delete ${deleteFor?.name ?? "role"}?`}
                icon="trash"
                size="sm"
                footer={
                    <div className="flex w-full justify-end gap-2">
                        <Button variant="secondary" onClick={() => setDeleteFor(null)}>
                            Cancel
                        </Button>
                        <Button
                            variant="danger"
                            loading={actions.deleteRole.isPending}
                            onClick={() =>
                                deleteFor &&
                                actions.deleteRole.mutate(deleteFor.id, {
                                    onSuccess: () => {
                                        notify(`Role ${deleteFor.name} deleted`);
                                        setDeleteFor(null);
                                    },
                                    onError: (error) => setDialogError(errorMessage(error)),
                                })
                            }
                        >
                            Delete role
                        </Button>
                    </div>
                }
            >
                <div className="flex flex-col gap-3">
                    <p className="text-md text-secondary">{deleteFor?.people ? `${deleteFor.people} people have this role. Change their role first.` : "Nobody has this role. It can be deleted."}</p>
                    {dialogError && <Alert tone="danger" title={dialogError} />}
                </div>
            </RdsModal>

            {toast && (
                <div className="fixed right-6 bottom-6 z-50">
                    <Toast title={toast.title} description={toast.description ?? null} icon={toast.tone === "danger" ? "alert-circle" : "check-circle"} tone={toast.tone} actionLabel={null} onClose={() => setToast(null)} />
                </div>
            )}
        </div>
    );
};
