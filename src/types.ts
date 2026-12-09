export type BlockKind = 'task' | 'note';

export interface OutlineBlock {
  id: string;
  content: string;
  kind: BlockKind; // Only top-level blocks use 'task' checkbox; nested blocks are always 'note'
  done: boolean;
  collapsed?: boolean;
  children: OutlineBlock[];
}

export interface JournalDay {
  date: string; // YYYY-MM-DD
  blocks: OutlineBlock[];
}
