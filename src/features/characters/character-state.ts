import { useSyncExternalStore } from 'react';

export type CharacterId = 'male' | 'female';

// Account loading and preference saving own persistence. Keeping the active
// selection in memory prevents one account's choice leaking into another.
let selectedCharacter: CharacterId = 'male';
const listeners = new Set<() => void>();

export function getCharacter(): CharacterId { return selectedCharacter; }

export function setCharacter(character: CharacterId) {
  if ((character !== 'male' && character !== 'female') || character === selectedCharacter) return;
  selectedCharacter = character;
  listeners.forEach(listener => listener());
}

export function subscribeCharacter(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useCharacter(): CharacterId {
  return useSyncExternalStore(subscribeCharacter, getCharacter, () => 'male');
}

export function characterImage(character: CharacterId): string {
  return `/characters/pixel-${character}.png`;
}
