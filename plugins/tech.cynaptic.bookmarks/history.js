/**
 * Undo and redo for a tab, while it's open: the tree's changes (tree.js), newest last. Each
 * change keeps its folders' entries from before and after it, so undoing one puts the "before"
 * lists back (`tree.restore(change, 'before')`) and redoing it the "after" ones. The history
 * isn't saved: it starts empty each time the tab's page loads. Tested in test/history.test.mjs.
 */
import { patchEntries } from './tree.js';

export class History {
  #undo = [];
  #redo = [];
  #limit;

  /** A history keeping the last `limit` changes. */
  constructor(limit = 200) {
    this.#limit = limit;
  }

  get canUndo() {
    return this.#undo.length > 0;
  }

  get canRedo() {
    return this.#redo.length > 0;
  }

  /** Records a change just made (nothing for null); what was undone can't be redone after it. */
  record(change) {
    if (!change) return;
    this.#undo.push(change);
    if (this.#undo.length > this.#limit) this.#undo.shift();
    this.#redo = [];
  }

  /** The change to undo, moved to the redo list, or null. The caller restores it in the tree. */
  takeUndo() {
    const change = this.#undo.pop() ?? null;
    if (change) this.#redo.push(change);
    return change;
  }

  /** The change to redo, moved back to the undo list, or null. */
  takeRedo() {
    const change = this.#redo.pop() ?? null;
    if (change) this.#undo.push(change);
    return change;
  }

  /**
   * Applies `patch` (an entry → the entry, or a new one) to every list the history keeps, as the
   * tree's `patch` does to the tree: a title that arrived after its bookmark was added is there
   * when the add is undone and redone.
   */
  patch(patch) {
    for (const change of [...this.#undo, ...this.#redo]) {
      for (const sides of change.folders.values()) {
        sides.before = patchEntries(sides.before, patch);
        sides.after = patchEntries(sides.after, patch);
      }
    }
  }

  /** Forgets everything: the set changed under the tab (another tab changed it). */
  clear() {
    this.#undo = [];
    this.#redo = [];
  }
}
