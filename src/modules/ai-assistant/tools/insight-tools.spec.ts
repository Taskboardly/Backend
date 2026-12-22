import { parseHistoryDelta } from './insight-tools';

describe('parseHistoryDelta', () => {
  it('reads short fields as [before, after] and long text as edited', () => {
    const delta = JSON.stringify({
      status: ['In Progress', 'Done'],
      priority: [2, 3],
      description: ['@@ -1,3 +1,4 @@\n abc\n+d\n', 0, 2],
      assignee: ['Lan'],
    });

    expect(parseHistoryDelta(delta)).toEqual([
      { field: 'status', from: 'In Progress', to: 'Done' },
      { field: 'priority', from: 2, to: 3 },
      { field: 'description', edited: true },
      { field: 'assignee', from: null, to: 'Lan' },
    ]);
  });

  it('ignores content that is not a jsondiffpatch object', () => {
    expect(parseHistoryDelta('not json')).toEqual([]);
    expect(parseHistoryDelta('[1,2]')).toEqual([]);
    expect(parseHistoryDelta(JSON.stringify({ _t: 'a' }))).toEqual([]);
  });
});
