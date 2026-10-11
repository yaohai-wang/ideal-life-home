import { characterImage, useCharacter, type CharacterId } from './character-state';
import './characters.css';

export function PixelCharacter({ character, className = '' }: {
  character?: CharacterId;
  className?: string;
}) {
  const selected = useCharacter();
  return <img
    className={`pixel-character ${className}`.trim()}
    src={characterImage(character ?? selected)}
    alt=""
    aria-hidden="true"
    draggable={false}
    data-character={character ?? selected}
  />;
}
