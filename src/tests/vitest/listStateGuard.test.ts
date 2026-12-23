/**
 * A list says «empty» only after the server answered (full review, package 9): a new list shows its empty text through
 * `ListState` / `ListStateRow`. The bare ones of before are counted per file in `scripts/empty-list-states-baseline.json`.
 */
import { describe, expect, it } from 'vitest';
import { countsByFile, emptyListTextsOfSource, grownFiles, readEmptyListBaseline, repositoryEmptyListTexts } from '../../../scripts/empty-list-states';

const PROBE = `
export const Probe = ({ rows, read }: { rows: string[]; read: ReadState }) => {
  if (rows.length === 0) return <p>چیزی ثبت نشده است</p>;
  return (
    <div>
      {rows.length === 0 ? <p>ردیفی نیست</p> : rows.map(r => <i key={r}>{r}</i>)}
      {rows.length > 0 ? rows.map(r => <i key={r}>{r}</i>) : <p>ردیفی نیست</p>}
      {rows.length === 0 && <p>ردیفی نیست</p>}
      <p>{rows.length === 0 ? 'ردیفی نیست' : rows.join()}</p>
      {rows.length <= 0 && <p>ردیفی نیست</p>}
      {errorCount === 0 && <p>خطایی نیست</p>}
      <input placeholder={rows.length === 0 ? 'ردیفی نیست' : 'جست‌وجو'} />
      {rows.length === 0 && <ReadGate read={read}><p>ردیفی نیست</p></ReadGate>}
      {rows.length === 0 ? <ListState read={read} empty="ردیفی نیست" /> : null}
      {rows.length === 0 && <ListState read={read} empty={<p>ردیفی نیست</p>} />}
      {rows.length === 0 ? <ListStateRow colSpan={3} read={read} empty="ردیفی نیست" /> : null}
    </div>
  );
};
`;

describe('list states of the screens', () => {
  it('the scanner finds a bare empty text and accepts one behind ListState', () => {
    expect(emptyListTextsOfSource(PROBE, 'src/components/Probe.tsx').map(site => site.line)).toEqual([3, 6, 7, 8, 9, 10]);
  });

  it('no file has more bare empty texts than its baseline, and a file that has fewer lowers it', () => {
    const counts = countsByFile(repositoryEmptyListTexts());
    const baseline = readEmptyListBaseline();
    expect(grownFiles(counts, baseline), 'show the empty text of a list through ListState / ListStateRow').toEqual([]);
    expect(counts, 'run: npx tsx scripts/empty-list-states.ts --update').toEqual(baseline);
  }, 60_000);
});
