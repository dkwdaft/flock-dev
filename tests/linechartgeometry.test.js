import { expect } from 'chai';
import { PIE_COUNT_ROWS } from '../api/piegeometry.js';
import { PICTOGRAM_NONE, ROW_STEP } from '../api/pictogramgeometry.js';
import { MAX_DATA_LENGTH } from '../config.js';
import {
  lineChartColumnDefaults,
  lineChartLayout,
  lineChartRows,
} from '../api/linechartgeometry.js';

const weather = {
  columns: ['Month', 'Temp'],
  rows: [
    ['Jan', -2],
    ['Feb', '3'],
    ['Jan', 1],
    ['', 4],
    ['Mar', 0],
    ['Apr', 'warm'],
    ['May', 8],
  ],
};

const rows = (...values) => values.map((value, i) => ({ label: `row${i}`, value }));

function near(actual, expected) {
  const want = expected.flat();
  expect(actual.flat()).to.have.length(want.length);
  actual.flat().forEach((value, i) => expect(value).to.be.closeTo(want[i], 1e-9));
}

export function runLineChartGeometryTests() {
  describe('api/linechartgeometry @linechartgeometry', function () {
    it('picks the first column for labels and a number column for amounts', function () {
      expect(
        lineChartColumnDefaults([{ name: 'Month' }, { name: 'Temp', type: 'number' }])
      ).to.deep.equal({ LABELS: 'Month', SIZES: 'Temp' });
      expect(lineChartColumnDefaults([{ name: 'Month', type: 'text' }])).to.deep.equal({
        LABELS: 'Month',
        SIZES: PIE_COUNT_ROWS,
      });
    });

    it('keeps table order, negatives and zeros, and adds up repeated labels', function () {
      const found = lineChartRows(weather, { labels: 'Month', sizes: 'Temp' });
      expect(found.map((row) => [row.label, row.value])).to.deep.equal([
        ['Jan', -1],
        ['Feb', 3],
        ['Mar', 0],
        ['May', 8],
      ]);
    });

    it('makes a point for every row when there are no labels', function () {
      const found = lineChartRows(weather, { labels: PICTOGRAM_NONE, sizes: 'Temp' });
      expect(found.map((row) => [row.label, row.value])).to.deep.equal([
        ['1', -2],
        ['2', 3],
        ['3', 1],
        ['4', 4],
        ['5', 0],
        ['7', 8],
      ]);
    });

    it('counts rows', function () {
      const found = lineChartRows(weather, { labels: 'Month', sizes: PIE_COUNT_ROWS });
      expect(found.map((row) => row.value)).to.deep.equal([2, 1, 1, 1, 1]);
    });

    it('finds nothing without a label or amount column', function () {
      expect(lineChartRows(weather, { labels: 'Day', sizes: 'Temp' })).to.deep.equal([]);
      expect(lineChartRows(weather, { labels: 'Month', sizes: 'Rain' })).to.deep.equal([]);
    });

    it('spaces points like bars and fits the highest to the chart height', function () {
      const layout = lineChartLayout(rows(1, 4, 2));
      expect(layout.points.map(([x]) => x)).to.deep.equal([-ROW_STEP, 0, ROW_STEP]);
      expect(layout.points.map(([, y]) => y)).to.deep.equal([1.25, 5, 2.5]);
      expect(layout.bottom).to.equal(0);
      expect(layout.top).to.equal(5);
      expect(layout.width).to.be.closeTo(2 * ROW_STEP + 1, 1e-9);
    });

    it('goes below the base for negative amounts', function () {
      const layout = lineChartLayout(rows(-5, 5), { scale: 1 });
      expect(layout.bottom).to.equal(-5);
      expect(layout.top).to.equal(5);
      expect(layout.numbers.map((n) => n.value)).to.deep.equal([-6, -4, -2, 0, 2, 4, 6]);
      expect(layout.labels.every((label) => label.y === -6)).to.equal(true);
      expect(layout.axes.category.y).to.equal(-6);
    });

    it('keeps points and numbers finite for the largest amounts', function () {
      const layout = lineChartLayout(rows(1e308, -1e308));
      expect(layout.points.map(([, y]) => y)).to.deep.equal([2.5, -2.5]);
      expect(layout.numbers.length).to.be.within(2, 12);
      expect(layout.numbers.every((n) => Number.isFinite(n.y))).to.equal(true);
    });

    it('labels every point up to a year of weeks, then evenly spaced ones', function () {
      const labelled = (count) =>
        lineChartLayout(rows(...Array(count).fill(1))).labels.map((label) => label.row);
      expect(labelled(52)).to.have.length(52);
      expect(labelled(61).slice(0, 3)).to.deep.equal([0, 2, 4]);
      expect(labelled(365).slice(0, 3)).to.deep.equal([0, 10, 20]);
      expect(labelled(1000)).to.have.length(50);
      const layout = lineChartLayout(rows(...Array(200).fill(1)));
      layout.labels.forEach(({ row, x }) => expect(x).to.equal(layout.points[row][0]));
    });

    it('uses a fixed scale, falling back to auto when it would be too long', function () {
      expect(lineChartLayout(rows(2, 6), { scale: 2 }).top).to.equal(3);
      expect(lineChartLayout(rows(0, MAX_DATA_LENGTH * 2), { scale: 1 }).top).to.equal(5);
    });

    it('draws a short flat line for one or no amounts', function () {
      expect(lineChartLayout(rows(3)).points).to.deep.equal([
        [-0.5, 5, 0],
        [0.5, 5, 0],
      ]);
      const empty = lineChartLayout([]);
      expect(empty.points).to.deep.equal([
        [-0.5, 0, 0],
        [0.5, 0, 0],
      ]);
      expect(empty.numbers).to.deep.equal([]);
    });

    it('leaves the numbers out when asked', function () {
      expect(lineChartLayout(rows(1, 2), { numbers: false }).numbers).to.deep.equal([]);
    });

    it('draws a value axis over every number and a base line at zero', function () {
      const { axes } = lineChartLayout(rows(3, 6, -4), { scale: 2 });
      near(axes.lines, [
        [-1.8, -2, -1.8, 3],
        [-1.8, 0, 1.8, 0],
      ]);
      expect(axes.value).to.include({ side: 'above', align: 'end', clear: true, y: 3 });
      expect(axes.category).to.include({ side: 'below', flat: true, clear: true, y: -2 });
      expect(axes.category.x).to.be.closeTo(0, 1e-9);
    });

    it('keeps only the base line when there is nothing to chart', function () {
      near(lineChartLayout([]).axes.lines, [[-0.5, 0, 0.5, 0]]);
    });

    it('leaves the axes out when asked', function () {
      expect(lineChartLayout(rows(1, 2), { axes: false }).axes).to.equal(null);
    });
  });
}
