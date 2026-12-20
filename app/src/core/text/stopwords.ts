// Stop words (design f3): common English plus words that appear in almost every decision
// ("decision", "agreed") or ticket ("jira", "issue"), so they carry no matching signal.
// Tokens shorter than 3 characters are dropped before this list is consulted.

const WORDS = `
about above after again against all also and any are because been before being below between
both but can could did does doing down during each etc few for from further had has have having
her here hers herself him himself his how into its itself just let may might more most must
myself nor not now off once only other ought our ours ourselves out over own per same shall she
should some such than that the their theirs them themselves then there these they this those
through too under until upon very via was were what when where which while who whom why will
with would yet you your yours yourself yourselves

decision decisions decide decided deciding agree agreed agreement team page pages ticket tickets
issue issues jira confluence need needs needed
someone
`;

export const STOP_WORDS: ReadonlySet<string> = new Set(WORDS.split(/\s+/).filter(Boolean));
