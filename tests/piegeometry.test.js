import { expect } from 'chai';
import { DEFAULT_COLOURS, EMPTY_COLOUR, CHART_PALETTE } from '../api/chartcolours.js';
import { COUNT_ROWS } from '../api/chartrows.js';
import {
  labelAnchor,
  MAX_PIE_SLICES,
  percentText,
  pieColumnDefaults,
  pieGeometry,
  pieSlices,
} from '../api/piegeometry.js';

const fruit = {
  columns: ['Fruit', 'Count', 'Colour'],
  rows: [
    ['Apple', 5, '#ff0000'],
    ['Banana', '3', 'yellow'],
    ['Apple', 2, '#00ff00'],
    ['', 4, '#000000'],
    ['Cherry', 0, '#111111'],
    ['Date', -1, '#222222'],
    ['Fig', 'lots', '#333333'],
    ['Grape', 2, 'not a colour'],
  ],
};

export function runPieGeometryTests(flock) {
  describe('api/piegeometry @piegeometry', function () {
    describe('pieSlices', function () {
      it('adds up repeated labels in the order they first appear', function () {
        const slices = pieSlices(fruit, { labels: 'Fruit', sizes: 'Count' });
        expect(slices.map((s) => [s.label, s.value])).to.deep.equal([
          ['Apple', 7],
          ['Banana', 3],
          ['Grape', 2],
        ]);
      });

      it('skips blank labels and sizes that are zero, negative or not numbers', function () {
        const labels = pieSlices(fruit, { labels: 'Fruit', sizes: 'Count' }).map((s) => s.label);
        expect(labels).to.not.include.members(['', 'Cherry', 'Date', 'Fig']);
      });

      it('counts rows for each label', function () {
        const slices = pieSlices(fruit, { labels: 'Fruit', sizes: COUNT_ROWS });
        expect(slices.map((s) => [s.label, s.value])).to.deep.equal([
          ['Apple', 2],
          ['Banana', 1],
          ['Cherry', 1],
          ['Date', 1],
          ['Fig', 1],
          ['Grape', 1],
        ]);
      });

      it('fills the whole circle in order', function () {
        const slices = pieSlices(fruit, { labels: 'Fruit', sizes: 'Count' });
        expect(slices[0].start).to.equal(0);
        expect(slices.at(-1).end).to.equal(1);
        slices.slice(1).forEach((s, i) => expect(s.start).to.equal(slices[i].end));
        expect(slices[0].fraction).to.be.closeTo(7 / 12, 1e-9);
      });

      it('finds columns ignoring case and gives nothing for a missing column', function () {
        expect(pieSlices(fruit, { labels: 'fruit', sizes: 'COUNT' })).to.have.length(3);
        expect(pieSlices(fruit, { labels: 'Nope', sizes: 'Count' })).to.deep.equal([]);
        expect(pieSlices(fruit, { labels: 'Fruit', sizes: 'Nope' })).to.deep.equal([]);
        expect(pieSlices(null, { labels: 'Fruit', sizes: 'Count' })).to.deep.equal([]);
      });

      it('uses the default colours unless a colour column is chosen', function () {
        const plain = pieSlices(fruit, { labels: 'Fruit', sizes: 'Count' });
        expect(plain.map((s) => s.colour)).to.deep.equal(CHART_PALETTE.slice(0, 3));
        const coloured = pieSlices(fruit, { labels: 'Fruit', sizes: 'Count', colours: 'Colour' });
        expect(coloured.map((s) => s.colour)).to.deep.equal([
          '#ff0000',
          'yellow',
          CHART_PALETTE[2],
        ]);
      });

      it('never gives the last slice the same default colour as the first', function () {
        const rows = Array.from({ length: CHART_PALETTE.length + 1 }, (_, i) => [`L${i}`, 1]);
        const slices = pieSlices({ columns: ['L', 'N'], rows }, { labels: 'L', sizes: 'N' });
        expect(slices.at(-1).colour).to.not.equal(slices[0].colour);
      });

      describe('more labels than slices', function () {
        const sliced = (...rows) =>
          pieSlices({ columns: ['L', 'N'], rows }, { labels: 'L', sizes: 'N' });
        const values = (slices) => slices.map((s) => [s.label, s.value]);
        const counts = [1, 9, 8, 2, 7, 6, 5, 4, 3].map((n) => [`L${n}`, n]);

        it('shows every label when they just fit', function () {
          const slices = sliced(...counts.slice(0, MAX_PIE_SLICES));
          expect(slices).to.have.length(MAX_PIE_SLICES);
          expect(slices.some((s) => s.other)).to.equal(false);
          expect(new Set(slices.slice(0, -1).map((s) => s.colour)).size).to.equal(7);
        });

        it('keeps the largest in table order and adds up the rest in a grey last slice', function () {
          const slices = sliced(...counts);
          expect(values(slices)).to.deep.equal([
            ['L9', 9],
            ['L8', 8],
            ['L7', 7],
            ['L6', 6],
            ['L5', 5],
            ['L4', 4],
            ['L3', 3],
            ['Other', 3],
          ]);
          expect(slices.at(-1).colour).to.equal(EMPTY_COLOUR);
          expect(slices[0].fraction).to.be.closeTo(9 / 45, 1e-9);
          expect(slices.at(-1).fraction).to.be.closeTo(3 / 45, 1e-9);
        });

        it('counts later rows of a label before choosing the largest', function () {
          const slices = sliced(...counts, ['L1', 20]);
          expect(values(slices)[0]).to.deep.equal(['L1', 21]);
          expect(values(slices).at(-1)).to.deep.equal(['Other', 5]);
        });

        it('adds a label already called other to the last slice', function () {
          const slices = sliced(['other', 50], ...counts);
          expect(values(slices).at(-1)).to.deep.equal(['Other', 53]);
          expect(slices).to.have.length(MAX_PIE_SLICES);
        });
      });
    });

    describe('pieColumnDefaults', function () {
      it('picks the first column for labels and the first number column for sizes', function () {
        expect(
          pieColumnDefaults([
            { name: 'Pet', type: 'text' },
            { name: 'Colour', type: 'color' },
            { name: 'Votes', type: 'number' },
          ])
        ).to.deep.equal({ LABELS: 'Pet', SIZES: 'Votes', COLOURS: DEFAULT_COLOURS });
      });

      it('counts rows when typed columns have no numbers', function () {
        expect(pieColumnDefaults([{ name: 'Fruit', type: 'category' }]).SIZES).to.equal(COUNT_ROWS);
      });

      it('uses an untyped column for sizes when only some columns have types', function () {
        expect(
          pieColumnDefaults([
            { name: 'Pet', type: 'text' },
            { name: 'Count', type: null },
            { name: 'Colour', type: 'color' },
          ]).SIZES
        ).to.equal('Count');
      });

      it('uses the second column when columns have no types', function () {
        expect(pieColumnDefaults([{ name: 'A' }, { name: 'B' }]).SIZES).to.equal('B');
        expect(pieColumnDefaults([{ name: 'A' }]).SIZES).to.equal(COUNT_ROWS);
      });
    });

    describe('percentText', function () {
      it('rounds to whole percents and shows tiny slices as under 1%', function () {
        expect(percentText(0.426)).to.equal('43%');
        expect(percentText(0.001)).to.equal('<1%');
        expect(percentText(1)).to.equal('100%');
      });
    });

    describe('pieGeometry', function () {
      const slices = pieSlices(fruit, { labels: 'Fruit', sizes: 'Count' });

      it('faces every triangle the way its normals point', function () {
        const { positions, normals, indices } = pieGeometry(slices, { radius: 2, thickness: 0.5 });
        const computed = [];
        flock.BABYLON.VertexData.ComputeNormals(positions, indices, computed);
        for (let i = 0; i < normals.length; i += 3) {
          const dot =
            normals[i] * computed[i] +
            normals[i + 1] * computed[i + 1] +
            normals[i + 2] * computed[i + 2];
          expect(dot, `vertex ${i / 3}`).to.be.greaterThan(0.5);
        }
      });

      it('stands upright, facing -z, within the radius and thickness', function () {
        const { positions } = pieGeometry(slices, { radius: 2, thickness: 0.5 });
        let maxRadius = 0;
        for (let i = 0; i < positions.length; i += 3) {
          maxRadius = Math.max(maxRadius, Math.hypot(positions[i], positions[i + 1]));
          expect(Math.abs(positions[i + 2])).to.be.at.most(0.25 + 1e-9);
        }
        expect(maxRadius).to.be.closeTo(2, 1e-9);
      });

      it('starts the first slice at 12 o’clock and goes clockwise', function () {
        const [x, y] = labelAnchor({ start: 0, end: 0.25 }, { radius: 1 });
        expect(x).to.be.greaterThan(0);
        expect(y).to.be.greaterThan(0);
      });

      it('labels each vertex with its slice', function () {
        const { sliceIndex, positions } = pieGeometry(slices);
        expect(sliceIndex).to.have.length(positions.length / 3);
        expect(new Set(sliceIndex)).to.deep.equal(new Set([0, 1, 2]));
      });

      it('builds a whole disc when there are no slices', function () {
        const { sliceIndex, indices } = pieGeometry([]);
        expect(new Set(sliceIndex)).to.deep.equal(new Set([0]));
        expect(indices.length).to.be.greaterThan(0);
        expect(EMPTY_COLOUR).to.match(/^#[0-9a-f]{6}$/);
      });
    });
  });
}
