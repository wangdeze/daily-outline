import { describe, expect, it } from 'vitest';
import { createBlock } from './markdown';
import {
  indentBlock,
  moveBlockVertical,
  outdentBlock,
} from './tree';

describe('outline tree operations', () => {
  it('strips checkbox when indenting below top level and restores on outdent to top', () => {
    const a = createBlock({ id: 'a', content: 'Task A', kind: 'task', done: false });
    const b = createBlock({ id: 'b', content: 'Task B', kind: 'task', done: true });

    const indented = indentBlock([a, b], 'b');
    expect(indented).toHaveLength(1);
    expect(indented[0].children[0].kind).toBe('note');
    expect(indented[0].children[0].done).toBe(false);

    const outdented = outdentBlock(indented, 'b');
    expect(outdented.map((x) => x.id)).toEqual(['a', 'b']);
    expect(outdented[1].kind).toBe('task');
    expect(outdented[1].done).toBe(false);
  });

  it('keeps sub-nested blocks as notes when outdenting from depth 2 to depth 1', () => {
    const root = createBlock({
      id: 'r',
      content: 'Root',
      kind: 'task',
      children: [
        createBlock({
          id: 'c1',
          content: 'Child 1',
          kind: 'note',
          children: [createBlock({ id: 'g1', content: 'Grandchild', kind: 'note' })],
        }),
      ],
    });

    const outdented = outdentBlock([root], 'g1');
    expect(outdented[0].children.map((x) => x.id)).toEqual(['c1', 'g1']);
    expect(outdented[0].children[1].kind).toBe('note');
  });

  it('moves sibling blocks up and down', () => {
    const list = [
      createBlock({ id: '1', content: 'One' }),
      createBlock({ id: '2', content: 'Two' }),
    ];
    expect(moveBlockVertical(list, '2', 'up').map((x) => x.id)).toEqual(['2', '1']);
    expect(moveBlockVertical(list, '1', 'down').map((x) => x.id)).toEqual(['2', '1']);
  });
});
