import { useMemo, useRef, useState } from 'react';
import { createLivingWallApartmentLayout } from '../../config/furnished-apartment';
import type { EditSnapshot } from '../../domain/room-edit';
import { t } from '../../i18n';
import { ControlIcon } from '../../components/ControlIcon';
import { RoomWorld, type RoomControls } from './RoomWorld';
import './showroom.css';

/** A fresh, in-memory visit. Nothing in this scene belongs to the player's save. */
export function Showroom({ quality, reducedMotion, onExit }: {
  quality: 'auto' | 'high' | 'standard';
  reducedMotion: boolean;
  onExit: () => void;
}) {
  const layout = useMemo(createLivingWallApartmentLayout, []);
  const [snapshot, setSnapshot] = useState<EditSnapshot>(() => {
    const scope = { datasetId: 'showroom', chapterId: 'showroom' };
    return {
      room: { ...layout.room, ...scope, id: 'showroom', revision: 0, updatedAt: '' },
      items: layout.furniture.map(({ key, ...item }) => ({
        ...item, ...scope, id: `showroom-${key}`, state: 'placed', acquiredAt: '', purchaseOperationId: `showroom-${key}`,
      })),
    };
  });
  const controls = useRef<RoomControls | null>(null);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<'room' | 'first-person'>('room');
  const [notice, setNotice] = useState('');
  const spawn = useMemo(() => ({ x: layout.spawn.x - layout.room.width / 2, z: layout.spawn.y - layout.room.height / 2 }), [layout]);

  return <div className="home-game home-refined showroom" data-ready={ready}>
    <header className="showroom-header">
      <div><span className="showroom-eyebrow">{t('参观样板间')}</span><h1>{t('理想公寓')}</h1></div>
      <button className="button" onClick={onExit}>{t('返回我的房间')}</button>
    </header>
    <div className="showroom-intro"><span>{t('三室 · 两厅 · 双卫')}</span><span>{t('自由参观，寻找布置灵感')}</span></div>
    <main className="showroom-scene" aria-label={t('样板间三维导览')}>
      <RoomWorld room={snapshot.room} items={snapshot.items} activeFloor={1} editing={false}
        onSelect={() => {}} onPlace={() => {}} onFloorChange={() => {}}
        onStation={() => setNotice(t('这里是样板展示，返回我的房间即可使用生活功能。'))}
        controlsRef={controls} onReady={() => setReady(true)} movementEnabled={ready}
        quality={quality} reducedMotion={reducedMotion} planView initialPlayerPosition={spawn}
        onCameraModeChange={next => setMode(next === 'first-person' ? 'first-person' : 'room')}
        onEdit={async candidate => { setSnapshot(candidate); }}/>
      {!ready && <p className="showroom-loading" role="status">{t('正在打开样板间…')}</p>}
      <div className="room-walk-pad" role="group" aria-label={t('小人移动方向')}>
        {(['up', 'left', 'down', 'right'] as const).map(direction => <button key={direction}
          className={`icon-button walk-${direction}`} disabled={!ready}
          aria-label={t('向{p0}移动', { p0: ({ up: t('上'), left: t('左'), down: t('下'), right: t('右') })[direction] })}
          onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); controls.current?.walk(direction, true); }}
          onPointerUp={() => controls.current?.walk(direction, false)} onPointerCancel={() => controls.current?.walk(direction, false)}
          onLostPointerCapture={() => controls.current?.walk(direction, false)}><ControlIcon name={direction}/></button>)}
      </div>
      {notice && <div className="showroom-notice" role="status"><span>{notice}</span><button className="icon-button" aria-label={t('关闭提示')} onClick={() => setNotice('')}><ControlIcon name="close"/></button></div>}
    </main>
    <footer className="showroom-footer">
      <div className="showroom-controls" role="group" aria-label={t('样板间视角')}>
        <button className="button" aria-pressed={mode === 'room'} disabled={!ready} onClick={() => controls.current?.setCameraMode?.('room')}>{t('全景观看')}</button>
        <button className="button" aria-pressed={mode === 'first-person'} disabled={!ready} onClick={() => controls.current?.setCameraMode?.('first-person')}>{t('第一视角')}</button>
        <button className="button" disabled={!ready} onClick={() => controls.current?.reset()}>{t('重置视角')}</button>
      </div>
      <p>{mode === 'room' ? t('拖动旋转 · 滚轮或双指缩放') : t('拖动环顾 · WASD / 方向按钮走动 · Esc 返回全景')}</p>
    </footer>
  </div>;
}
