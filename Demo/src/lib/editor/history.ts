import { Undora } from "undora";

const HISTORY_CAPACITY = 100;

export class EditorHistory<T> {
  private readonly history = new Undora<T>({ capacity: HISTORY_CAPACITY, clone: (value) => structuredClone(value) });

  constructor(initial: T) {
    this.reset(initial);
  }

  get canUndo(): boolean {
    return this.history.canUndo();
  }

  get canRedo(): boolean {
    return this.history.canRedo();
  }

  push(value: T): void {
    this.history.pushState(value, { silent: true });
  }

  private current(): T {
    const value = this.history.getCurrent();
    if (value === undefined) throw new Error("Document history must retain its initial state");
    return structuredClone(value);
  }

  undo(): T {
    this.history.undo();
    return this.current();
  }

  redo(): T {
    this.history.redo();
    return this.current();
  }

  reset(value: T): void {
    this.history.clear();
    this.push(value);
  }
}
