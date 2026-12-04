/** Recompute the paired scores without retaining provider text or credentials. */
export function readEvaluation(record) {
  const invalid = () => { throw new Error('Invalid evaluation recording.'); };
  if (
    record?.version !== 1 || !['fixture', 'anthropic', 'openai'].includes(record.provenance) ||
    !/^[a-z\d_.-]{1,100}\/[a-z\d_.-]{1,100}$/i.test(record.repository) ||
    !/^[a-f\d]{40}$/.test(record.commit) ||
    typeof record.model !== 'string' || !/^[a-z\d_.-]{1,80}$/i.test(record.model) ||
    typeof record.recordedAt !== 'string' || !Number.isFinite(Date.parse(record.recordedAt)) ||
    !Number.isSafeInteger(record.seed) || record.trainingRepeats !== 3 || record.heldOutRepeats !== 1 ||
    !Array.isArray(record.heldOut) || record.heldOut.length !== 20
  ) invalid();

  const score = (counts) => {
    const { matched, expected, answered } = counts ?? {};
    if (
      ![matched, expected, answered].every(Number.isSafeInteger) ||
      expected < 1 || answered < 0 || matched < 0 || matched > Math.min(expected, answered)
    ) invalid();
    return (2 * matched) / (expected + answered);
  };
  const ids = new Set();
  const heldOut = record.heldOut.map((row) => {
    if (typeof row?.id !== 'string' || !/^[a-z\d_.:-]{1,100}$/i.test(row.id) ||
        ids.has(row.id) || row.baseline?.expected !== row.steered?.expected) invalid();
    ids.add(row.id);
    return { id: row.id, baseline: score(row.baseline), steered: score(row.steered) };
  });
  const average = (condition) => heldOut.reduce((sum, row) => sum + row[condition], 0) / heldOut.length;
  const { provenance, repository, commit, model, recordedAt, seed } = record;
  return {
    provenance, repository, commit, model, recordedAt, seed, heldOut,
    withoutSteering: average('baseline'), withSteering: average('steered'),
  };
}
