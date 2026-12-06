import type { DesignNote } from '@boxwright/engine';

export type { DesignNote };

/** Adds notes of a given level to a list: `say.warning('…')`. */
export const noteAdder = (notes: DesignNote[]) => ({
  error: (message: string) => void notes.push({ level: 'error', message }),
  warning: (message: string) => void notes.push({ level: 'warning', message }),
  info: (message: string) => void notes.push({ level: 'info', message }),
});
