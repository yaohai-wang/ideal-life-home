import { t } from '../../i18n';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { ItemRecord } from "../../storage/db";
import { catalogById } from "../../config/catalog";
import type { RoomControls } from "./RoomWorld";
interface DragFeedback {
    itemId: string;
    catalogId: string;
    name: string;
    x: number;
    y: number;
    inside: boolean;
    valid: boolean;
    reason?: string;
}
/** Pointer events keep inventory dragging the same on mouse, pen and touch. */
export function useFurnitureDrag(options: {
    controls: RefObject<RoomControls | null>;
    enabled: boolean;
    floor: number;
    disabled: boolean;
    onSelect: (id: string) => void;
    onMessage: (message: string) => void;
}) {
    const latest = useRef(options);
    latest.current = options;
    const [drag, setDrag] = useState<DragFeedback | null>(null);
    const pending = useRef<{
        item: ItemRecord;
        pointerId: number;
        x: number;
        y: number;
        started: boolean;
        node: HTMLButtonElement;
    } | null>(null);
    const suppressedClick = useRef<{
        id: string;
        until: number;
    } | null>(null);
    const cancelRef = useRef<() => void>(() => { });
    useEffect(() => {
        function release() {
            const current = pending.current;
            pending.current = null;
            if (current?.node.hasPointerCapture(current.pointerId))
                current.node.releasePointerCapture(current.pointerId);
            setDrag(null);
        }
        function cancel() {
            const current = pending.current;
            if (current?.started) {
                latest.current.controls.current?.finishPlacement(false);
                suppressedClick.current = { id: current.item.id, until: performance.now() + 500 };
            }
            release();
        }
        cancelRef.current = cancel;
        function move(event: PointerEvent) {
            const current = pending.current;
            if (!current || event.pointerId !== current.pointerId)
                return;
            if (!latest.current.enabled || latest.current.disabled) {
                cancel();
                return;
            }
            if (!current.started && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 6)
                return;
            event.preventDefault();
            current.started = true;
            const def = catalogById.get(current.item.catalogId)!;
            const result = latest.current.controls.current?.previewPlacement(current.item.id, event.clientX, event.clientY);
            setDrag({ itemId: current.item.id, catalogId: current.item.catalogId, name: def.name,
                x: event.clientX, y: event.clientY, inside: result?.inside ?? false, valid: result?.valid ?? false, reason: result?.reason });
        }
        function end(event: PointerEvent) {
            const current = pending.current;
            if (!current || event.pointerId !== current.pointerId)
                return;
            if (!latest.current.enabled || latest.current.disabled) {
                cancel();
                return;
            }
            if (current.started) {
                event.preventDefault();
                event.stopPropagation();
                const controls = latest.current.controls.current;
                const result = controls?.previewPlacement(current.item.id, event.clientX, event.clientY);
                controls?.finishPlacement(true);
                latest.current.onSelect(current.item.id);
                if (!result?.valid)
                    latest.current.onMessage(result?.reason || t("没有放入房间，家具保留在原处。再拖一次就好。"));
                suppressedClick.current = { id: current.item.id, until: performance.now() + 500 };
            }
            release();
        }
        function interrupted(event: PointerEvent) {
            if (event.pointerId === pending.current?.pointerId)
                cancel();
        }
        function key(event: KeyboardEvent) {
            if (event.key === "Escape" && pending.current) {
                event.preventDefault();
                event.stopImmediatePropagation();
                cancel();
            }
        }
        function visibility() { if (document.hidden)
            cancel(); }
        window.addEventListener("pointermove", move, { passive: false });
        window.addEventListener("pointerup", end, true);
        window.addEventListener("pointercancel", interrupted, true);
        window.addEventListener("lostpointercapture", interrupted, true);
        window.addEventListener("keydown", key, true);
        window.addEventListener("blur", cancel);
        window.addEventListener("resize", cancel);
        document.addEventListener("visibilitychange", visibility);
        return () => {
            cancel();
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", end, true);
            window.removeEventListener("pointercancel", interrupted, true);
            window.removeEventListener("lostpointercapture", interrupted, true);
            window.removeEventListener("keydown", key, true);
            window.removeEventListener("blur", cancel);
            window.removeEventListener("resize", cancel);
            document.removeEventListener("visibilitychange", visibility);
        };
    }, []);
    useEffect(() => { cancelRef.current(); }, [options.enabled, options.floor]);
    function start(event: ReactPointerEvent<HTMLButtonElement>, item: ItemRecord) {
        if (!options.enabled || options.disabled || event.button !== 0 || !event.isPrimary || !options.controls.current)
            return;
        const def = catalogById.get(item.catalogId);
        if (!def || def.category === "wallpaper" || def.category === "floor")
            return;
        cancelRef.current();
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        pending.current = { item, pointerId: event.pointerId, x: event.clientX, y: event.clientY, started: false, node: event.currentTarget };
    }
    function consumeClick(itemId: string) {
        const suppressed = suppressedClick.current;
        suppressedClick.current = null;
        return suppressed?.id === itemId && performance.now() < suppressed.until;
    }
    return { drag, start, consumeClick };
}
