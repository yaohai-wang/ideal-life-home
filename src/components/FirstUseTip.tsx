import { t } from '../i18n';
import type { ReactNode } from "react";
import { ControlIcon } from "./ControlIcon";
export function FirstUseTip({ name, onDismiss, children }: {
    name: string;
    onDismiss: () => void;
    children: ReactNode;
}) {
    return <aside className="first-use-tip" aria-label={name}>
    <div>{children}</div>
    <button type="button" className="icon-button" aria-label={t("不再显示{p0}", { p0: name })} title={t("知道了")} onClick={onDismiss}><ControlIcon name="close"/></button>
  </aside>;
}
export const pointsHelp = "与目标有关的事，按重要度和投入给分，每项最多 50 点。吃饭 +3、睡眠 +4、自我照顾 +3；日常照顾每天最多 10 点，全部记录每天最多 160 点。同一天的同一件事只算一次。";
export const pricesHelp = "搬家礼有 300 点。床 100、书桌 70、椅子 35、灯 45、绿植 20，共 270 点。基础家具价格固定，其他家具随长期目标的重要度调整。";
