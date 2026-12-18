import { useEffect, useState } from "react";
import { Alert, Button, Select, TextField } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import type { InviteLinks, StaffPerson, StaffRole } from "./api";

/** After adding someone or resetting a PIN: share the link on WhatsApp or copy it. */
export const InviteShareDialog = ({ invite, onClose }: { invite: (InviteLinks & { name: string; title: string }) | null; onClose: () => void }) => {
    const [copied, setCopied] = useState(false);
    useEffect(() => setCopied(false), [invite?.inviteUrl]);

    return (
        <RdsModal
            isOpen={invite !== null}
            onClose={onClose}
            title={invite?.title ?? "Invite"}
            subtitle={`${invite?.name ?? ""} sets their own PIN from this link. It works for 7 days.`}
            icon="link"
            size="sm"
            footer={
                <div className="flex w-full justify-end gap-2">
                    <Button variant="secondary" onClick={onClose}>
                        Done
                    </Button>
                    {invite?.whatsappUrl && (
                        <Button icon="arrow-right" onClick={() => window.open(invite.whatsappUrl!, "_blank", "noopener")}>
                            Send on WhatsApp
                        </Button>
                    )}
                </div>
            }
        >
            {invite?.inviteUrl && (
                <div className="flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                        <TextField label="Invite link" value={invite.inviteUrl} readOnly />
                    </div>
                    <Button
                        variant="secondary"
                        icon={copied ? "check" : "file-text"}
                        onClick={() => {
                            void navigator.clipboard.writeText(invite.inviteUrl!).then(() => setCopied(true));
                        }}
                    >
                        {copied ? "Copied" : "Copy"}
                    </Button>
                </div>
            )}
        </RdsModal>
    );
};

/** "Change Ravi Kumar's role". */
export const ChangeRoleDialog = ({
    person,
    roles,
    isOwner,
    saving,
    error,
    onClose,
    onSave,
}: {
    person: StaffPerson | null;
    roles: StaffRole[];
    isOwner: boolean;
    saving: boolean;
    error: string | null;
    onClose: () => void;
    onSave: (roleId: string) => void;
}) => {
    const [roleId, setRoleId] = useState("");
    useEffect(() => setRoleId(person?.role?.id ?? ""), [person]);
    const options = roles.filter((role) => isOwner || role.baseRole !== "manager").map((role) => ({ value: role.id, label: role.name }));

    return (
        <RdsModal
            isOpen={person !== null}
            onClose={onClose}
            title={`Change ${person?.name ?? ""}'s role`}
            icon="user"
            size="sm"
            footer={
                <div className="flex w-full justify-end gap-2">
                    <Button variant="secondary" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button loading={saving} disabled={!roleId || roleId === person?.role?.id} onClick={() => onSave(roleId)}>
                        Change role
                    </Button>
                </div>
            }
        >
            <div className="flex flex-col gap-3">
                <Select label="New role" options={options} value={roleId} onChange={setRoleId} />
                <p className="text-sm text-tertiary">Their permissions and limits follow the new role from their next sign-in.</p>
                {error && <Alert tone="danger" title={error} />}
            </div>
        </RdsModal>
    );
};

/** "Deactivate Ravi Kumar?" */
export const DeactivateDialog = ({ person, saving, error, onClose, onConfirm }: { person: StaffPerson | null; saving: boolean; error: string | null; onClose: () => void; onConfirm: (reason: string) => void }) => {
    const [reason, setReason] = useState("");
    useEffect(() => setReason(""), [person]);

    return (
        <RdsModal
            isOpen={person !== null}
            onClose={onClose}
            title={`Deactivate ${person?.name ?? ""}?`}
            icon="alert-triangle"
            size="sm"
            footer={
                <div className="flex w-full justify-end gap-2">
                    <Button variant="secondary" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button variant="danger" loading={saving} onClick={() => onConfirm(reason.trim())}>
                        Deactivate
                    </Button>
                </div>
            }
        >
            <div className="flex flex-col gap-3">
                <p className="text-md text-secondary">{person?.name} can't log in to the POS or waiter app. Their history stays.</p>
                <TextField label="Reason (optional)" placeholder="e.g. Left the job" value={reason} onChange={(event) => setReason(event.target.value)} />
                {error && <Alert tone="danger" title={error} />}
            </div>
        </RdsModal>
    );
};

/** New role: a name and the role it starts as a copy of. */
export const NewRoleDialog = ({ isOpen, roles, saving, error, onClose, onCreate }: { isOpen: boolean; roles: StaffRole[]; saving: boolean; error: string | null; onClose: () => void; onCreate: (name: string, copyFromRoleId: string) => void }) => {
    const [name, setName] = useState("");
    const [copyFrom, setCopyFrom] = useState("");
    const editable = roles.filter((role) => role.editable);

    useEffect(() => {
        if (!isOpen) return;
        setName("");
        setCopyFrom((editable.find((role) => role.key === "cashier") ?? editable[0])?.id ?? "");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title="New role"
            icon="plus"
            size="sm"
            footer={
                <div className="flex w-full justify-end gap-2">
                    <Button variant="secondary" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button loading={saving} disabled={name.trim().length < 2 || !copyFrom} onClick={() => onCreate(name.trim(), copyFrom)}>
                        Create role
                    </Button>
                </div>
            }
        >
            <div className="flex flex-col gap-4">
                <TextField label="Role name" placeholder="e.g. Captain" value={name} onChange={(event) => setName(event.target.value)} />
                <Select label="Start as a copy of" options={editable.map((role) => ({ value: role.id, label: role.name }))} value={copyFrom} onChange={setCopyFrom} />
                <p className="text-sm text-tertiary">Its permissions and limits start the same. Change them in the table after.</p>
                {error && <Alert tone="danger" title={error} />}
            </div>
        </RdsModal>
    );
};

/** "Allow Cashiers to void items after KOT?" */
export const RiskyPermissionDialog = ({
    request,
    saving,
    onClose,
    onConfirm,
}: {
    request: { roleName: string; people: number; label: string; allowed: boolean } | null;
    saving: boolean;
    onClose: () => void;
    onConfirm: () => void;
}) => {
    const plural = request ? (request.roleName.endsWith("s") ? request.roleName : `${request.roleName}s`) : "";
    const who = request ? `${request.people} ${request.people === 1 ? request.roleName.toLowerCase() : plural.toLowerCase()}` : "";

    return (
        <RdsModal
            isOpen={request !== null}
            onClose={onClose}
            title={request ? `${request.allowed ? "Allow" : "Stop"} ${plural} ${request.allowed ? "to" : "from"} ${request.label.charAt(0).toLowerCase()}${request.label.slice(1)}?` : ""}
            icon="alert-triangle"
            size="sm"
            footer={
                <div className="flex w-full justify-end gap-2">
                    <Button variant="secondary" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button variant={request?.allowed ? "primary" : "danger"} loading={saving} onClick={onConfirm}>
                        {request?.allowed ? "Allow" : "Remove"}
                    </Button>
                </div>
            }
        >
            <p className="text-md text-secondary">
                {request?.allowed
                    ? `This is a risky permission. It applies to ${who} from their next login, and every use is logged.`
                    : `${who.charAt(0).toUpperCase()}${who.slice(1)} will need a manager's PIN for this from their next login.`}
            </p>
        </RdsModal>
    );
};
