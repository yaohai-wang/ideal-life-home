import { t } from '../../i18n';
import { useEffect, useState } from "react";
import type { InteriorWall } from "../../storage/db";
import { doorOffsetBounds } from "../../room/house-layout";
export function WallDoorEditor({ wall, busy, onSave }: {
    wall: InteriorWall;
    busy: boolean;
    onSave: (doorOffset: number | undefined, doorWidth?: number) => Promise<boolean>;
}) {
    const length = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
    const offset = wall.doorOffset ?? length / 2;
    const [width, setWidth] = useState(wall.doorWidth ?? 1);
    const [draft, setDraft] = useState(String(offset));
    const [error, setError] = useState("");
    const bounds = doorOffsetBounds({ ...wall, doorWidth: width });
    useEffect(() => { setDraft(String(offset)); setWidth(wall.doorWidth ?? 1); setError(""); }, [wall.id, offset, wall.doorWidth]);
    return <form className="house-door-editor" onSubmit={(event) => {
            event.preventDefault();
            const value = Number(draft);
            const centered = value === length / 2;
            if (!centered && Math.abs(value * 10 - Math.round(value * 10)) > 1e-7) {
                setError(t("请按 0.1 米调整，或点击居中。"));
                return;
            }
            setError("");
            void onSave(centered ? undefined : value, width);
        }}>
    <label>{t("门洞宽度 · m")}<input aria-label={t("门洞宽度（米）")} type="number" required min=".6" max={Math.min(3, length - .5)} step=".1" value={width} disabled={busy} onChange={event => setWidth(Number(event.target.value))}/></label>
    <label>{t("门洞中心位置 · m")}<input aria-label={t("门洞中心位置（米）")} type="number" required min={bounds.min} max={bounds.max} step="any" value={draft} disabled={busy} onChange={(event) => { setDraft(event.target.value); setError(""); }}/></label>
    <p>{t("从这面墙的{p0}量起，门宽 {p1} 米。可按 0.1 米微调，也可在平面图上拖动门洞。", { p0: wall.y1 === wall.y2 ? t("左端") : t("上端"), p1: width })}</p>
    <div className="house-wall-actions"><button type="submit" disabled={busy}>{t("保存门洞位置")}</button><button type="button" disabled={busy} onClick={() => { void onSave(undefined, width).then((saved) => { if (saved) {
        setDraft(String(length / 2));
        setError("");
    } }); }}>{t("居中")}</button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}
