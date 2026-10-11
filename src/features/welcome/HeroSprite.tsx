import { characterImage, useCharacter } from '../characters/character-state';

export function HeroSprite({ x, y, width, height, frame = 0, onError }: {
  x: number; y: number; width: number; height: number; frame?: number; onError?: () => void;
}) {
  const character = useCharacter();
  return <svg x={x - width / 2} y={y - height} width={width} height={height} viewBox="280 0 700 1254" overflow="hidden" data-sprite="gardener" data-character={character} data-sprite-frame={frame} aria-hidden="true">
    <image href={characterImage(character)} width={1254} height={1254} style={{ imageRendering: 'pixelated' }} onError={onError} />
  </svg>;
}
