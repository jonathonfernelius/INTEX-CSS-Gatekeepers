// Public totals for "Impact in the field" on Our work, summed from
// approved field reports only. `art` is the key the sentence uses.
const metrics = [
  { pillar: 'Education', type: 'Books provided', label: 'Books', detail: 'books given to students', art: 'books' },
  { pillar: 'Education', type: 'Uniforms provided', label: 'Uniforms', detail: 'school uniforms given', art: 'uniforms' },
  { pillar: 'Clean water & safe homes', type: 'Stations checked', label: 'Water stations', detail: 'checks on community water stations', art: 'water' },
];

const formatNumber = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });

async function getFieldImpact(db) {
  const outcomes = metrics.map(({ pillar, type }) => [pillar, type]);
  const rows = await db('Entry as e')
    .join('EntryMetric as m', 'm.EntryID', 'e.EntryID')
    .where('e.Status', 'Approved')
    .whereIn(['e.Pillar', 'm.MetricType'], [
      ...outcomes,
      ['Education', 'Staff hours'],
      ['Clean water & safe homes', 'Staff hours'],
    ])
    .select('m.MetricType as type')
    .sum({ total: 'm.MetricNum' })
    .groupBy('m.MetricType')
    .timeout(2500);

  const totals = new Map(rows.map(({ type, total }) => [type, Number(total)]));
  const show = (n) => (n == null ? null : formatNumber.format(n));
  return {
    metrics: metrics.map(({ type, label, detail, art }) => ({
      label, detail, art,
      value: show(totals.get(type)),
      count: totals.has(type) ? Math.round(totals.get(type)) : null,
    })),
    staffHours: show(totals.get('Staff hours')),
  };
}

module.exports = { getFieldImpact };
