import { t } from '../i18n';
import { createContext, useContext, useEffect, useRef, type ReactNode, type MutableRefObject } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { ControlIcon } from './ControlIcon';
const ModuleBackContext = createContext<MutableRefObject<(() => void) | undefined> | null>(null);
export function useModuleBack(onBack?: () => void) {
    const back = useContext(ModuleBackContext);
    useEffect(() => {
        if (!back || !onBack)
            return;
        back.current = onBack;
        return () => { if (back.current === onBack)
            back.current = undefined; };
    }, [back, onBack]);
}
export function ModuleShell({ title, children, onClose, busy = false, className = '' }: {
    title: string;
    children: ReactNode;
    onClose: () => void;
    busy?: boolean;
    className?: string;
}) {
    const ref = useRef<HTMLElement>(null);
    const back = useRef<(() => void) | undefined>(undefined);
    const close = () => { if (!busy)
        onClose(); };
    const returnOneStep = () => { if (!busy)
        (back.current ?? onClose)(); };
    useDialogFocus(true, ref, returnOneStep);
    useEffect(() => {
        const body = ref.current?.querySelector('.module-shell__body');
        body?.scrollTo(0, 0);
    }, [title]);
    return <div className="module-shell-layer">
    <div className="module-shell-backdrop" onClick={close}/>
    <section ref={ref} className={`module-shell ${className}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
      <header className="module-shell__header"><button type="button" className="icon-button module-shell__return" onClick={returnOneStep} disabled={busy} aria-label={t("返回上一级")}>←</button><h2>{title}</h2><button type="button" className="icon-button module-shell__close" disabled={busy} onClick={close} aria-label={t("关闭{p0}", { p0: title })}><ControlIcon name="close"/></button></header>
      <ModuleBackContext.Provider value={back}><div className="module-shell__body">{children}</div></ModuleBackContext.Provider>
    </section>
  </div>;
}
export function SubpageHeader({ title, onBack, children }: {
    title: string;
    onBack: () => void;
    children?: ReactNode;
}) {
    useModuleBack(onBack);
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => { ref.current?.closest('.module-shell__body')?.scrollTo(0, 0); }, [title]);
    return <div ref={ref} className="module-subheading"><button type="button" className="text-button" onClick={onBack}>{t("← 返回")}</button><h3>{title}</h3>{children}</div>;
}
