import { t } from '../../i18n';
import { useRef, useState } from 'react';
import type { ItemRecord, RoomRecord } from '../../storage/db';
import { saveRoomEdit, inverseRoomEdit, type EditReceipt, type EditSnapshot } from '../../domain/room-edit';
export function useRoomEditSession(room: RoomRecord, items: ItemRecord[], onMessage: (message: string) => void) {
    const latest = useRef<EditSnapshot>({ room, items });
    if (room.revision >= latest.current.room.revision)
        latest.current = { room, items };
    const [history, setHistory] = useState<EditReceipt[]>([]);
    const [busy, setBusy] = useState(false), [error, setError] = useState('');
    const lock = useRef(false);
    async function commit(candidate: EditSnapshot, remember = true) {
        if (lock.current)
            return false;
        lock.current = true;
        setBusy(true);
        setError('');
        try {
            const receipt = await saveRoomEdit({ chapterId: room.chapterId, expectedRevision: candidate.room.revision, candidate });
            latest.current = receipt.after;
            if (remember)
                setHistory(entries => [...entries.slice(-49), receipt]);
            onMessage(t("已保存"));
            return true;
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : t("保存失败，修改尚未生效。"));
            return false;
        }
        finally {
            lock.current = false;
            setBusy(false);
        }
    }
    async function undo() {
        const receipt = history.at(-1);
        if (!receipt)
            return;
        if (latest.current.room.revision !== receipt.after.room.revision) {
            // Earlier receipts receive the revision created by the previous undo below.
            setError(t("房间已在其他页面修改，旧撤销记录已清空。"));
            setHistory([]);
            return;
        }
        if (await commit(inverseRoomEdit(receipt, latest.current), false))
            setHistory(entries => {
                const remaining = entries.slice(0, -1);
                if (remaining.length)
                    remaining[remaining.length - 1] = { ...remaining.at(-1)!, after: { ...remaining.at(-1)!.after, room: { ...remaining.at(-1)!.after.room, revision: latest.current.room.revision } } };
                return remaining;
            });
    }
    return { busy, error, commit, undo, clearHistory: () => setHistory([]), canUndo: Boolean(history.length), current: latest };
}
