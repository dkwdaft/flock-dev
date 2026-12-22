import { expect } from 'chai';
import { PIE_COUNT_ROWS, PIE_DEFAULT_COLOURS, PIE_PALETTE } from '../api/piegeometry.js';
import { PICTOGRAM_NONE } from '../api/pictogramgeometry.js';
import { MAX_DATA_LENGTH } from '../config.js';
import {
  BAR_LENGTH,
  barColumnDefaults,
  barLayout,
  barRows,
  MAX_BARS,
  tickStep,
} from '../api/bargeometry.js';
import { axisGeometry } from '../api/axisgeometry.js';

const votes = {
  columns: ['Pet', 'Votes', 'Colour'],
  rows: [
    ['Cat', 3, '#ff0000'],
    ['Dog', '2', 'blue'],
    ['Cat', 1, '#00ff00'],
    ['', 4, '#000000'],
    ['Fish', 0, '#111111'],
    ['Bird', -2, '#222222'],
    ['Hamster', 'lots', '#333333'],
  ],
};

const rows = (...values) => values.map((value, i) => ({ label: `row${i}`, value }));

function near(actual, expected) {
  const want = expected.flat();
  expect(actual.flat()).to.have.length(want.length);
  actual.flat().forEach((value, i) => expect(value).to.be.closeTo(want[i], 1e-9));
}
const length = (bar) => bar.fraction;

export function runBarGeometryTests() {
  describe('api/bargeometry @bargeometry', function () {
    it('picks the first column for labels and a number column for amounts', function () {
      expect(
        barColumnDefaults([
          { name: 'Pet' },
          { name: 'Votes', type: 'number' },
          { name: 'Shade', type: 'color' },
        ])
      ).to.deep.equal({
        LABELS: 'Pet',
        SIZES: 'Votes',
        COLOURS: 'Shade',
        MATERIAL: PICTOGRAM_NONE,
      });
      expect(barColumnDefaults([{ name: 'Pet', type: 'text' }])).to.deep.equal({
        LABELS: 'Pet',
        SIZES: PIE_COUNT_ROWS,
        COLOURS: PIE_DEFAULT_COLOURS,
        MATERIAL: PICTOGRAM_NONE,
      });
    });

    it('adds up repeated labels and keeps zero and negative amounts', function () {
      const found = barRows(votes, { labels: 'Pet', sizes: 'Votes' });
      expect(found.map((row) => [row.label, row.value])).to.deep.equal([
        ['Cat', 4],
        ['Dog', 2],
        ['Fish', 0],
        ['Bird', -2],
      ]);
      expect(found.map((row) => row.colour)).to.deep.equal(PIE_PALETTE.slice(0, 4));
      expect(found.every((row) => !('emoji' in row))).to.equal(true);
    });

    it('takes negative amounts off repeated labels', function () {
      const table = {
        columns: ['Pet', 'Votes'],
        rows: [
          ['Cat', 10],
          ['Cat', -3],
        ],
      };
      expect(barRows(table, { labels: 'Pet', sizes: 'Votes' })[0].value).to.equal(7);
    });

    it('draws up to the most bars allowed', function () {
      const table = {
        columns: ['Week', 'Rain'],
        rows: Array.from({ length: MAX_BARS + 5 }, (_, i) => [`W${i}`, 1]),
      };
      expect(barRows(table, { labels: 'Week', sizes: 'Rain' })).to.have.length(MAX_BARS);
    });

    it('counts rows and reads colours from a column', function () {
      const found = barRows(votes, { labels: 'Pet', sizes: PIE_COUNT_ROWS, colours: 'Colour' });
      expect(found.map((row) => [row.label, row.value, row.colour])).to.deep.equal([
        ['Cat', 2, '#ff0000'],
        ['Dog', 1, 'blue'],
        ['Fish', 1, '#111111'],
        ['Bird', 1, '#222222'],
        ['Hamster', 1, '#333333'],
      ]);
    });

    it('leaves bars white when colours are set to none', function () {
      const found = barRows(votes, { labels: 'Pet', sizes: 'Votes', colours: PICTOGRAM_NONE });
      expect(found.every((row) => row.colour === null)).to.equal(true);
    });

    it('chooses round steps for the scale', function () {
      expect(tickStep(3)).to.equal(1);
      expect(tickStep(2)).to.equal(0.5);
      expect(tickStep(2, true)).to.equal(1);
      expect(tickStep(11)).to.equal(2.5);
      expect(tickStep(11, true)).to.equal(5);
      expect(tickStep(100)).to.equal(20);
      expect(tickStep(1.2)).to.equal(0.25);
      expect(tickStep(0)).to.equal(1);
      expect(tickStep(Number.MIN_VALUE)).to.equal(Number.MIN_VALUE);
    });

    it('keeps bars and numbers finite for the tiniest amounts', function () {
      const layout = barLayout(rows(Number.MIN_VALUE));
      expect(layout.per).to.be.greaterThan(0);
      expect(layout.icons.every((bar) => Number.isFinite(bar.fraction))).to.equal(true);
      expect(layout.numbers.length).to.be.lessThan(10);
    });

    it('keeps bars and numbers finite for the largest amounts', function () {
      const most = Number.MAX_VALUE;
      for (const values of [[most, -most], [1e308, -1e308], [1.7e308], [-most]]) {
        for (const layout of ['STACK', 'ROW']) {
          for (const size of [0.1, 1]) {
            const made = barLayout(rows(...values), { layout, size });
            const places = [...made.icons, ...made.labels, ...made.numbers].flatMap((part) =>
              Object.values(part).filter((value) => typeof value === 'number')
            );
            expect(made.icons).to.have.length(values.length);
            expect(made.numbers.length).to.be.within(2, 12);
            expect(
              [...places, made.per, made.width, ...made.axes.lines.flat()].every(Number.isFinite)
            ).to.equal(true);
          }
        }
      }
      expect(barLayout(rows(1e308, -1e308)).icons.map(length)).to.deep.equal([2.5, 2.5]);
      const table = {
        columns: ['Pet', 'Votes'],
        rows: [
          ['Cat', 1e308],
          ['Cat', 1e308],
        ],
      };
      expect(barRows(table, { labels: 'Pet', sizes: 'Votes' })[0].value).to.equal(most);
    });

    it('fits the longest bar to the chart length in auto scale', function () {
      const layout = barLayout(rows(3, 1.5, 0), { size: 2 });
      expect(layout.icons.map(length)).to.deep.equal([BAR_LENGTH, BAR_LENGTH / 2]);
      expect(layout.icons.every((bar) => bar.cut === 'y' && bar.bottom === 0)).to.equal(true);
      expect(layout.labels).to.have.length(3);
      expect(layout.labels.every((label) => label.side === 'below')).to.equal(true);
      expect(layout.width).to.be.closeTo(2 * 1.3 * 2 + 2, 1e-9);
      expect(layout.start).to.be.closeTo(-layout.width / 2, 1e-9);
    });

    it('makes one world unit worth the given amount with a fixed scale', function () {
      const layout = barLayout(rows(3, 1.5), { scale: 0.5 });
      expect(layout.per).to.equal(0.5);
      expect(layout.icons.map(length)).to.deep.equal([6, 3]);
    });

    it('uses auto scale when a fixed scale would make a bar too long to draw', function () {
      const auto = barLayout(rows(3, 1.5));
      expect(barLayout(rows(3, 1.5), { scale: 1e-300 }).per).to.equal(auto.per);
      expect(barLayout(rows(1e308), { scale: 1e-10 }).per).to.equal(barLayout(rows(1e308)).per);
      expect(barLayout(rows(3), { scale: 3 / MAX_DATA_LENGTH }).per).to.equal(3 / MAX_DATA_LENGTH);
    });

    it('numbers the scale from zero up past the longest bar', function () {
      const stack = barLayout(rows(7, 2), { scale: 1 });
      expect(stack.numbers.map((n) => n.value)).to.deep.equal([0, 2, 4, 6, 8]);
      expect(stack.numbers.map((n) => n.y)).to.deep.equal([0, 2, 4, 6, 8]);
      expect(stack.numbers.every((n) => n.side === 'left' && n.room === 2)).to.equal(true);
      expect(barLayout(rows(7, 2), { numbers: false }).numbers).to.deep.equal([]);
    });

    it('lays bars sideways in a row with the scale along the top', function () {
      const layout = barLayout(rows(4, 2), { layout: 'ROW', scale: 1 });
      expect(layout.icons.map((bar) => [bar.cut, bar.bottom, bar.fraction])).to.deep.equal([
        ['x', 1.3, 4],
        ['x', 0, 2],
      ]);
      expect(layout.labels.map((label) => label.side)).to.deep.equal(['left', 'left']);
      expect(layout.numbers.every((n) => n.side === 'above' && n.y === 2.3)).to.equal(true);
      expect(layout.width).to.equal(4);
    });

    it('draws axes up the numbers edge and along the base in a stack', function () {
      const { axes } = barLayout(rows(7, 2), { scale: 1 });
      near(axes.lines, [
        [-1.15, 0, -1.15, 8],
        [-1.15, 0, 1.15, 0],
      ]);
      expect(axes.value).to.include({ side: 'above', align: 'end', clear: true, y: 8 });
      expect(axes.value.x).to.be.closeTo(-1.15, 1e-9);
      expect(axes.category).to.include({ side: 'below', flat: true, clear: true, x: 0, y: 0 });
    });

    it('draws axes along the top and down the bar starts in a row', function () {
      const { axes } = barLayout(rows(4, 2), { layout: 'ROW', scale: 1 });
      near(axes.lines, [
        [-2, 2.3, 2, 2.3],
        [-2, 0, -2, 2.3],
      ]);
      expect(axes.value).to.include({ side: 'above', clear: true });
      expect(axes.category).to.include({ side: 'below', flat: true, align: 'end' });
    });

    it('runs the value axis to the longest bar when the numbers are off', function () {
      near(barLayout(rows(7, 2), { scale: 1, numbers: false }).axes.lines[0], [-1.15, 0, -1.15, 7]);
    });

    it('hangs negative bars below the base in a stack', function () {
      const layout = barLayout(rows(4, -3), { scale: 1 });
      expect(layout.icons.map((bar) => [bar.bottom, bar.fraction])).to.deep.equal([
        [0, 4],
        [-3, 3],
      ]);
      expect(layout.numbers.map((n) => n.value)).to.deep.equal([-4, -2, 0, 2, 4]);
      expect(layout.labels.every((label) => label.y === -4)).to.equal(true);
      near(layout.axes.lines, [
        [-1.15, -4, -1.15, 4],
        [-1.15, 0, 1.15, 0],
      ]);
      expect(layout.axes.category.y).to.equal(-4);
    });

    it('draws negative bars left of the base in a row', function () {
      const layout = barLayout(rows(4, -2), { layout: 'ROW', scale: 1 });
      near(
        layout.icons.map((bar) => [bar.left, bar.fraction]),
        [
          [-1, 4],
          [-3, 2],
        ]
      );
      expect(layout.width).to.equal(6);
      expect(layout.labels.every((label) => label.x === -3)).to.equal(true);
      near(layout.axes.lines, [
        [-3, 2.3, 3, 2.3],
        [-1, 0, -1, 2.3],
      ]);
    });

    it('fits all bars from lowest to highest in auto scale, also when all are negative', function () {
      const both = barLayout(rows(6, -4));
      expect(both.icons.map(length)).to.deep.equal([3, 2]);
      const below = barLayout(rows(-5, -10));
      expect(below.icons.map(length)).to.deep.equal([2.5, 5]);
      expect(below.numbers[0].value).to.equal(-10);
      expect(below.numbers.at(-1).value).to.equal(0);
    });

    it('leaves the axes out when asked', function () {
      expect(barLayout(rows(7, 2), { axes: false }).axes).to.equal(null);
    });

    it('builds a thin box for each axis line', function () {
      const geometry = axisGeometry(
        [
          [0, 0, 0, 2],
          [0, 0, 3, 0],
        ],
        { thickness: 0.2, z: -1 }
      );
      expect(geometry.positions).to.have.length(48 * 3);
      expect(geometry.indices).to.have.length(72);
      const xs = geometry.positions.filter((_, i) => i % 3 === 0);
      const ys = geometry.positions.filter((_, i) => i % 3 === 1);
      const zs = geometry.positions.filter((_, i) => i % 3 === 2);
      near([Math.min(...xs), Math.max(...xs)], [-0.1, 3.1]);
      near([Math.min(...ys), Math.max(...ys)], [-0.1, 2.1]);
      near([Math.min(...zs), Math.max(...zs)], [-1.1, -0.9]);
    });
  });
}
