import { useEffect, useState } from "react";
import { Alert, Button, EmptyState, TextField } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import { ApiError } from "@/lib/api";
import { cx } from "@/utils/cx";
import { saveStockPhoto, searchStockPhotos, type StockPhoto } from "./api";

interface StockPhotoDialogProps {
    isOpen: boolean;
    onClose: () => void;
    /** Starting search, e.g. the dish name. */
    initialQuery: string;
    /** Called with the stored photo's URL. */
    onPicked: (url: string) => void;
}

/**
 * Searches free stock photos (CC0 / public domain from Openverse, free to
 * use with no credit) and saves the picked one as a dish photo.
 */
export const StockPhotoDialog = ({ isOpen, onClose, initialQuery, onPicked }: StockPhotoDialogProps) => {
    const [query, setQuery] = useState(initialQuery);
    const [photos, setPhotos] = useState<StockPhoto[] | null>(null);
    const [searching, setSearching] = useState(false);
    const [saving, setSaving] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const search = async (text: string) => {
        if (text.trim().length < 2) return;
        setSearching(true);
        setError(null);
        try {
            setPhotos((await searchStockPhotos(text.trim())).photos);
        } catch (caught) {
            setError(caught instanceof ApiError ? caught.message : "Couldn't search photos. Try again.");
        } finally {
            setSearching(false);
        }
    };

    useEffect(() => {
        if (isOpen) {
            setQuery(initialQuery);
            setPhotos(null);
            setError(null);
            if (initialQuery.trim().length >= 2) void search(initialQuery);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    const pick = async (photo: StockPhoto) => {
        setSaving(photo.id);
        setError(null);
        try {
            onPicked(await saveStockPhoto(photo.id));
            onClose();
        } catch (caught) {
            setError(caught instanceof ApiError ? caught.message : "Couldn't save that photo. Pick another one.");
        } finally {
            setSaving(null);
        }
    };

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title="Free stock photos"
            subtitle="HD food photos, free to use (public domain)"
            icon="search"
            className="w-full max-w-[760px] [&_.rds-dialog]:max-w-none!"
            footer={[
                <Button key="close" variant="secondary" onClick={onClose}>
                    Close
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-4">
                <form
                    className="flex items-end gap-2"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void search(query);
                    }}
                >
                    <div className="flex-1">
                        <TextField icon="search" aria-label="Search photos" placeholder="e.g. cappuccino" value={query} onChange={(event) => setQuery(event.target.value)} />
                    </div>
                    <Button type="submit" loading={searching}>
                        Search
                    </Button>
                </form>

                {error && <Alert tone="danger" title={error} />}

                {searching && !photos ? (
                    <EmptyState state="loading" title="Searching photos" variant="plain" />
                ) : photos && photos.length === 0 ? (
                    <EmptyState state="no-results" title="No photos found" description="Try a simpler word, like the main ingredient." variant="plain" />
                ) : photos ? (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        {photos.map((photo) => (
                            <button
                                key={photo.id}
                                type="button"
                                disabled={saving !== null}
                                onClick={() => void pick(photo)}
                                className={cx(
                                    "group relative aspect-square overflow-hidden rounded-lg border border-secondary bg-secondary outline-focus-ring transition duration-100 ease-linear hover:border-brand focus-visible:outline-2 disabled:cursor-not-allowed",
                                    saving === photo.id && "opacity-60",
                                )}
                                title={`${photo.title}${photo.creator ? ` · ${photo.creator}` : ""}`}
                            >
                                <img src={photo.thumbnail} alt={photo.title} loading="lazy" className="size-full object-cover" />
                                <span className="absolute inset-x-0 bottom-0 truncate bg-primary/85 px-2 py-1 text-left text-xs text-secondary opacity-0 transition duration-100 ease-linear group-hover:opacity-100">
                                    {saving === photo.id ? "Saving…" : photo.title}
                                </span>
                            </button>
                        ))}
                    </div>
                ) : null}
            </div>
        </RdsModal>
    );
};
