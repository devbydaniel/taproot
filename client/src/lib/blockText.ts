import { parseTask, plainText, type Block } from '@taproot/shared';
import { useStore } from '../store';

/** A referenced block's text as a reference shows it: without its task marker. */
export function referencedText(block: Block): string {
  return parseTask(block.text)?.rest ?? block.text;
}

/** The loaded text of a referenced block, for plainText; undefined when not loaded. */
export function resolveBlockText(id: string): string | undefined {
  const block = useStore.getState().blocks[id];
  return block && referencedText(block);
}

/** Block text as plain text, ((block references)) resolved from the store. */
export function blockPlainText(text: string): string {
  return plainText(text, resolveBlockText);
}
