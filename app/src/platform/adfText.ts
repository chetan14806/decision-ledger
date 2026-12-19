// Flattens a Jira ADF description to plain text (design e1: IssueSnapshot.descriptionText <= 1,500 chars).
// Jira text is only scored and quoted, so this keeps words and drops structure. Never throws.

export const DESCRIPTION_MAX_CHARS = 1500;
const MAX_NODES = 20_000; // a runaway description must not cost CPU
const MAX_DEPTH = 40;

// Block-level nodes end a "line": a space keeps neighbouring words apart.
const BLOCK_TYPES = new Set([
  'paragraph',
  'heading',
  'listItem',
  'bulletList',
  'orderedList',
  'blockquote',
  'codeBlock',
  'panel',
  'tableRow',
  'tableCell',
  'tableHeader',
  'rule',
  'hardBreak',
  'decisionItem',
  'taskItem',
]);

interface Frame {
  node: unknown;
  depth: number;
}

export function adfToText(adf: unknown, maxChars: number = DESCRIPTION_MAX_CHARS): string {
  if (typeof adf === 'string') return collapse(adf, maxChars);
  if (typeof adf !== 'object' || adf === null) return '';

  let out = '';
  let nodes = 0;
  // Explicit stack, children pushed in reverse, so the walk is document order without recursion.
  const stack: Frame[] = [{ node: adf, depth: 0 }];
  while (stack.length > 0 && out.length < maxChars * 2 && nodes < MAX_NODES) {
    const { node, depth } = stack.pop() as Frame;
    nodes++;
    if (typeof node !== 'object' || node === null) continue;
    const n = node as { type?: unknown; text?: unknown; content?: unknown };
    if (n.type === 'text' && typeof n.text === 'string') {
      out += n.text;
      continue;
    }
    if (typeof n.type === 'string' && BLOCK_TYPES.has(n.type)) out += ' ';
    if (Array.isArray(n.content) && depth < MAX_DEPTH) {
      for (let i = n.content.length - 1; i >= 0; i--) stack.push({ node: n.content[i], depth: depth + 1 });
    }
  }
  return collapse(out, maxChars);
}

function collapse(s: string, maxChars: number): string {
  // Control characters become spaces; runs of whitespace become one space.
  const clean = s.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ').trim();
  return clean.length > maxChars ? clean.slice(0, maxChars).trimEnd() : clean;
}
