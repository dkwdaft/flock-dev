import { expect } from 'chai';
import * as Blockly from 'blockly';
import { compileFlockProject } from './utils/flockCompilerTestUtils.js';
import { defineTableBlocks } from '../blocks/tables.js';
import {
  PIE_COUNT_ROWS,
  PIE_DEFAULT_COLOURS,
  PIE_EMPTY_COLOUR,
  PIE_PALETTE,
} from '../api/piegeometry.js';
import { PICTOGRAM_NONE } from '../api/pictogramgeometry.js';
import { clusterParts, createLabel, disposeLabel } from '../api/dataLabels.js';
import {
  blockTable,
  columnTypeFor,
  insertStartColumn,
  renameStartColumn,
  setStartCell,
  setStartColumnType,
  startColumns,
  startData,
  startRows,
} from '../blocks/tableData.js';
import { installTableLiveSync } from '../ui/tableLiveSync.js';
import { liveTable, resetTables, tableKey } from '../api/tables.js';

const number = (NUM) => ({ shadow: { type: 'math_number', fields: { NUM } } });

const project = (...stack) => ({
  blocks: {
    languageVersion: 0,
    blocks: [
      {
        type: 'start',
        inputs: {
          DO: { block: stack.reduceRight((next, b) => ({ ...b, next: { block: next } })) },
        },
      },
    ],
  },
});

export function runChartsTests(flock) {
  describe('Pie charts @charts', function () {
    this.timeout(20000);
    let made;

    const settle = () => new Promise((resolve) => setTimeout(resolve, 250));
    const labels = (mesh) => mesh.getChildMeshes(false).filter((child) => child.metadata?.pieLabel);
    const twin = (mesh) => document.querySelector(`[data-flock-twin="pie:${mesh.uniqueId}"]`);
    const firstColour = (mesh) => {
      const data = mesh.getVerticesData(flock.BABYLON.VertexBuffer.ColorKind);
      return [data[0], data[1], data[2]].map((v) => Math.round(v * 255));
    };
    const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const pie = (options) => {
      const name = flock.createPieChart(`pie${made.length}`, {
        table: 'Votes',
        labels: 'Pet',
        sizes: 'Count',
        ...options,
      });
      const mesh = flock.scene.getMeshByName(name);
      made.push(mesh);
      return mesh;
    };

    beforeEach(function () {
      made = [];
      flock.tables = new Map();
      flock.createTable('Votes', ['Pet', 'Count', 'Colour'], [], { Colour: { type: 'color' } });
      flock.addTableRow('Votes', ['Cat', 3, '#ff0000']);
      flock.addTableRow('Votes', ['Dog', 1, '#0000ff']);
    });

    afterEach(function () {
      for (const mesh of made) if (!mesh.isDisposed()) flock.disposeMesh(mesh);
    });

    it('builds one mesh with a label for each slice', function () {
      const mesh = pie();
      expect(flock.isPieChart(mesh)).to.equal(true);
      expect(labels(mesh)).to.have.length(2);
      expect(firstColour(mesh)).to.deep.equal(rgb(PIE_PALETTE[0]));
    });

    it('stands on its base at the given position', function () {
      const mesh = pie({ radius: 1, position: [0, 0, 0] });
      mesh.computeWorldMatrix(true);
      mesh.refreshBoundingInfo();
      const box = mesh.getBoundingInfo().boundingBox;
      expect(box.minimumWorld.y).to.be.closeTo(0, 1e-6);
      expect(box.maximumWorld.y).to.be.closeTo(2, 1e-6);
    });

    it('colours slices from a colour column', function () {
      const mesh = pie({ colours: 'Colour' });
      expect(firstColour(mesh)).to.deep.equal([255, 0, 0]);
    });

    it('keeps label textures small for long slice names but reads the full name out', function () {
      const name = 'W'.repeat(1000);
      flock.addTableRow('Votes', [name, 2, '#00ff00']);
      const mesh = pie();
      const widths = labels(mesh).map((plane) => plane.material.diffuseTexture.getSize().width);
      expect(Math.max(...widths)).to.be.below(1024);
      const cells = [...twin(mesh).querySelectorAll('tbody td')].map((td) => td.textContent);
      expect(cells).to.include(name);
    });

    it('splits text into the same characters as the browser when it cannot do it itself', function () {
      const samples = ['a👩‍🚀b', '👨‍👩‍👧‍👦', '🇬🇧🇫🇷', '👍🏽', '1️⃣', 'é', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', '❤️x', '🧑🏽‍🚀'];
      const browser = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      for (const sample of samples) {
        const parts = (found) => Array.from(found, ({ segment }) => segment);
        expect(parts(clusterParts(sample)), sample).to.deep.equal(parts(browser.segment(sample)));
      }
      const long = `${'a'.repeat(29)}👩‍🚀 and more`;
      const kept = clusterParts(long).slice(0, 30);
      expect(kept.map(({ segment }) => segment).join('')).to.equal(`${'a'.repeat(29)}👩‍🚀`);
    });

    it('keeps a label texture within the size phones allow, whatever the text', function () {
      const label = createLabel('longLabel', { text: 'W'.repeat(5000) });
      try {
        expect(label.texture.getSize().width).to.be.at.most(2048);
        expect(label.layout.text.endsWith('…')).to.equal(true);
      } finally {
        disposeLabel(label);
      }
    });

    it('lists label, size and percent in the screen reader table', function () {
      const mesh = pie();
      const rows = [...twin(mesh).querySelectorAll('tbody tr')].map((row) =>
        [...row.querySelectorAll('td')].map((cell) => cell.textContent)
      );
      expect(rows).to.deep.equal([
        ['Cat', '3', '75%'],
        ['Dog', '1', '25%'],
      ]);
    });

    it('groups the smallest slices as Other, which stays grey for a short colour list', async function () {
      flock.createTable('Pets', ['Pet', 'Count'], []);
      for (let n = 9; n > 0; n--) flock.addTableRow('Pets', [`Pet${n}`, n]);
      const mesh = pie({ table: 'Pets' });
      const last = () => {
        const data = mesh.getVerticesData(flock.BABYLON.VertexBuffer.ColorKind);
        return [...data.slice(-4, -1)].map((v) => Math.round(v * 255));
      };
      const cells = [...twin(mesh).querySelectorAll('tbody tr:last-child td')];
      expect(labels(mesh)).to.have.length(8);
      expect(cells.map((cell) => cell.textContent)).to.deep.equal(['Other', '3', '7%']);
      flock.changeColorMesh(mesh, ['#ff0000', '#00ff00']);
      expect(firstColour(mesh)).to.deep.equal([255, 0, 0]);
      expect(last()).to.deep.equal(rgb(PIE_EMPTY_COLOUR));
      flock.deleteTableRow('Pets', 9);
      await settle();
      expect(twin(mesh).textContent).to.not.include('Other');
    });

    it('renames its slices when text labels become checkboxes', async function () {
      flock.createTable('Done', ['Done', 'Count'], [['true', 2]]);
      const mesh = pie({ table: 'Done', labels: 'Done' });
      const name = () => twin(mesh).querySelector('tbody td').textContent;
      expect(name()).to.equal('true');
      flock.createTable('Done', ['Done', 'Count'], [[true, 2]], { Done: { type: 'checkbox' } });
      await settle();
      expect(name()).to.equal('ticked');
    });

    it('repaints when an ordinary Other slice becomes the grouped one', async function () {
      flock.createTable('Pets', ['Pet', 'Count', 'Colour'], [], { Colour: { type: 'color' } });
      for (let n = 1; n <= 7; n++) flock.addTableRow('Pets', [`Pet${n}`, 10, '#0000ff']);
      flock.addTableRow('Pets', ['Other', 1, PIE_EMPTY_COLOUR]);
      flock.addTableRow('Pets', ['Other', 2, PIE_EMPTY_COLOUR]);
      const mesh = pie({ table: 'Pets', colours: 'Colour' });
      const last = () => {
        const data = mesh.getVerticesData(flock.BABYLON.VertexBuffer.ColorKind);
        return [...data.slice(-4, -1)].map((v) => Math.round(v * 255));
      };
      flock.changeColorMesh(mesh, ['#ff0000', '#00ff00']);
      expect(last()).to.deep.equal([0, 255, 0]);
      flock.setTableValue('Pets', 9, 'Pet', 'X');
      await settle();
      expect(last()).to.deep.equal(rgb(PIE_EMPTY_COLOUR));
    });

    it('rounds added-up amounts in the screen reader table', function () {
      flock.createTable('Sums', ['Pet', 'Count'], []);
      flock.addTableRow('Sums', ['Cat', 0.1]);
      flock.addTableRow('Sums', ['Cat', 0.2]);
      const cells = [...twin(pie({ table: 'Sums' })).querySelectorAll('tbody td')];
      expect(cells.map((cell) => cell.textContent)).to.deep.equal(['Cat', '0.3', '100%']);
    });

    it('names checkbox slices ticked and not ticked', function () {
      flock.createTable(
        'Votes',
        ['Pet', 'Done'],
        [
          ['Cat', true],
          ['Dog', false],
          ['Owl', 'yes'],
        ],
        { Done: { type: 'checkbox' } }
      );
      const mesh = pie({ labels: 'Done', sizes: PIE_COUNT_ROWS });
      const rows = [...twin(mesh).querySelectorAll('tbody tr')].map((row) =>
        [...row.querySelectorAll('td')].map((cell) => cell.textContent)
      );
      expect(rows).to.deep.equal([
        ['ticked', '2', '67%'],
        ['not ticked', '1', '33%'],
      ]);
      expect(labels(mesh)).to.have.length(2);
    });

    it('follows the table when rows change', async function () {
      const mesh = pie({ sizes: PIE_COUNT_ROWS });
      flock.addTableRow('Votes', ['Fish', 2, '#00ff00']);
      await settle();
      expect(labels(mesh)).to.have.length(3);
    });

    it('keeps colours set by code when the table changes', async function () {
      const mesh = pie();
      flock.changeColorMesh(mesh, ['#00ff00', '#0000ff']);
      expect(firstColour(mesh)).to.deep.equal([0, 255, 0]);
      flock.addTableRow('Votes', ['Fish', 2, '#ffffff']);
      await settle();
      expect(labels(mesh)).to.have.length(3);
      expect(firstColour(mesh)).to.deep.equal([0, 255, 0]);
      expect(labels(mesh).every((label) => label.material?.diffuseTexture)).to.equal(true);
    });

    it('reads colour lists written as text', function () {
      const mesh = pie();
      flock.changeColorMesh(mesh, "['#00ff00', '#0000ff']");
      expect(firstColour(mesh)).to.deep.equal([0, 255, 0]);
    });

    it('clears an earlier tint when slice colours are set', function () {
      const mesh = pie();
      mesh.material.diffuseColor = flock.BABYLON.Color3.Red();
      flock.changeColorMesh(mesh, '#00ff00');
      expect(mesh.material.diffuseColor.asArray()).to.deep.equal([1, 1, 1]);
    });

    it('keeps following the live table after the shape is rebuilt', async function () {
      const mesh = pie();
      expect(labels(mesh)).to.have.length(2);
      flock.setPieChartShape(mesh, { radius: 3 });
      flock.addTableRow('Votes', ['Fish', 2, '#00ff00']);
      await settle();
      expect(labels(mesh)).to.have.length(3);
    });

    it('hides when switched to a missing table and shows when switched back', function () {
      const mesh = pie();
      flock.setPieChartShape(mesh, { table: 'Missing' });
      expect(flock._isShown(mesh)).to.equal(false);
      flock.setPieChartShape(mesh, { table: 'Votes' });
      expect(flock._isShown(mesh)).to.equal(true);
    });

    it('shows an empty disc with no labels when nothing can be drawn', function () {
      const mesh = pie({ labels: 'Missing' });
      expect(labels(mesh)).to.have.length(0);
      expect(mesh.getTotalVertices()).to.be.greaterThan(0);
    });

    it('draws labels pixel for pixel on screen and hides them when the chart is far away', async function () {
      const camera = flock.scene.activeCamera;
      if (!camera) this.skip();
      const nextFrames = () =>
        new Promise((resolve) => {
          let left = 10;
          const observer = flock.scene.onAfterRenderObservable.add(() => {
            if (--left > 0) return;
            flock.scene.onAfterRenderObservable.remove(observer);
            resolve();
          });
          setTimeout(resolve, 1000);
        });
      const mesh = pie();
      mesh.rotationQuaternion = flock.BABYLON.Quaternion.RotationAxis(
        flock.BABYLON.Axis.Y,
        Math.PI / 3
      );
      const { Matrix, Vector3 } = flock.BABYLON;
      const engine = flock.scene.getEngine();
      const forward = camera.getForwardRay().direction;
      const onScreen = (label) => {
        const viewport = camera.viewport.toGlobal(
          engine.getRenderWidth(),
          engine.getRenderHeight()
        );
        const transform = camera.getTransformationMatrix();
        const corners = label
          .getBoundingInfo()
          .boundingBox.vectorsWorld.map((v) =>
            Vector3.Project(v, Matrix.IdentityReadOnly, transform, viewport)
          );
        const span = (axis) =>
          Math.max(...corners.map((c) => c[axis])) - Math.min(...corners.map((c) => c[axis]));
        return { width: span('x'), height: span('y') };
      };
      const placeAt = async (distance) => {
        mesh.position.copyFrom(camera.globalPosition.add(forward.scale(distance)));
        mesh.computeWorldMatrix(true);
        await nextFrames();
      };
      for (const distance of [5, 15, 35]) {
        await placeAt(distance);
        for (const label of labels(mesh)) {
          label.computeWorldMatrix(true);
          const texture = label.material.diffuseTexture.getSize();
          const { width, height } = onScreen(label);
          expect(label.isVisible).to.equal(true);
          expect(width).to.be.closeTo(texture.width, 0.5);
          expect(height).to.be.closeTo(texture.height, 0.5);
        }
      }
      await placeAt(60);
      expect(labels(mesh).every((label) => !label.isVisible)).to.equal(true);
    });

    it('brings a slice’s label in front when the slice is clicked', async function () {
      const camera = flock.scene.activeCamera;
      if (!camera) this.skip();
      const { Matrix, PickingInfo, Vector3 } = flock.BABYLON;
      const engine = flock.scene.getEngine();
      const project = (point) =>
        Vector3.Project(
          point,
          Matrix.IdentityReadOnly,
          camera.getTransformationMatrix(),
          camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight())
        );
      const screenHeight = (label) => {
        const ys = label
          .getBoundingInfo()
          .boundingBox.vectorsWorld.map((corner) => project(corner).y);
        return Math.max(...ys) - Math.min(...ys);
      };
      const mesh = pie();
      const forward = camera.getForwardRay().direction;
      mesh.position.copyFrom(camera.globalPosition.add(forward.scale(8)));
      await settle();
      const dog = labels(mesh).find((label) => label.name.endsWith('_label1'));
      const cat = labels(mesh).find((label) => label.name.endsWith('_label0'));
      const distance = (label) =>
        Vector3.Distance(camera.globalPosition, label.getAbsolutePosition());
      const before = {
        dog: distance(dog),
        cat: distance(cat),
        spot: project(dog.getAbsolutePosition()),
      };
      const pick = new PickingInfo();
      pick.hit = true;
      pick.pickedMesh = mesh;
      pick.faceId = mesh.getIndices().length / 3 - 1;
      flock.scene.simulatePointerUp(pick);
      await settle();
      expect(distance(dog)).to.be.below(before.dog * 0.99);
      expect(distance(cat)).to.be.closeTo(before.cat, 1e-3);
      const spot = project(dog.getAbsolutePosition());
      expect(spot.x).to.be.closeTo(before.spot.x, 0.05);
      expect(spot.y).to.be.closeTo(before.spot.y, 0.05);
      dog.computeWorldMatrix(true);
      expect(screenHeight(dog)).to.be.closeTo(dog.material.diffuseTexture.getSize().height, 0.1);
    });

    it('keeps its labels when a value is set to what it already is', async function () {
      const mesh = pie();
      const before = labels(mesh);
      flock.setTableValue('Votes', 1, 'Count', 3);
      await settle();
      expect(labels(mesh)).to.deep.equal(before);
      expect(before.every((label) => !label.isDisposed())).to.equal(true);
    });

    it('sizes new labels correctly before the next frame', async function () {
      const camera = flock.scene.activeCamera;
      if (!camera) this.skip();
      const mesh = pie({ position: [6, 1, 4] });
      await settle();
      const view = new flock.BABYLON.Vector3();
      const onScreen = () =>
        labels(mesh).map((label) => {
          label.computeWorldMatrix(true);
          flock.BABYLON.Vector3.TransformCoordinatesToRef(
            label.getAbsolutePosition(),
            camera.getViewMatrix(),
            view
          );
          return label.scaling.y / view.z;
        });
      const settled = onScreen();
      flock.addTableRow('Votes', ['Fish', 2, '#00ff00']);
      flock.setPieChartShape(mesh, {});
      flock.setPieChartShape(mesh, { radius: 2.0001 });
      const fresh = onScreen();
      fresh.forEach((size) => expect(size / settled[0]).to.be.closeTo(1, 0.02));
    });

    describe('memory', function () {
      const counts = () => ({
        meshes: flock.scene.meshes.length,
        nodes: flock.scene.transformNodes.length,
        materials: flock.scene.materials.length,
        textures: flock.scene.textures.length,
        geometries: flock.scene.geometries.length,
      });

      it('frees label materials and textures when the data changes', async function () {
        const mesh = pie();
        const before = counts();
        for (let i = 0; i < 30; i++) {
          flock.setPieChartShape(mesh, { radius: 2 + (i % 3) });
        }
        expect(counts()).to.deep.equal(before);
      });

      for (const [how, dispose] of [
        ['disposeMesh', (mesh) => flock.disposeMesh(mesh)],
        ['mesh.dispose', (mesh) => mesh.dispose()],
      ]) {
        it(`frees everything after ${how}`, function () {
          const before = counts();
          const mesh = pie();
          flock.changeColorMesh(mesh, ['#00ff00', '#0000ff']);
          dispose(mesh);
          expect(counts()).to.deep.equal(before);
        });
      }
    });

    it('removes its labels and screen reader table when disposed', function () {
      const mesh = pie();
      const id = `pie:${mesh.uniqueId}`;
      const parts = labels(mesh);
      flock.disposeMesh(mesh);
      expect(parts.every((label) => label.isDisposed())).to.equal(true);
      expect(document.querySelector(`[data-flock-twin="${id}"]`)).to.equal(null);
    });

    describe('grid edits', function () {
      let grid;
      const rows = () => liveTable(grid).rows;
      const columns = ['Pet', 'Count', 'Colour'];

      const withGrid = async (test) => {
        if (!Blockly.Blocks.table_create) defineTableBlocks();
        flock.tables = new Map();
        const workspace = new Blockly.Workspace();
        const stop = installTableLiveSync(workspace);
        try {
          const creator = Blockly.serialization.blocks.append(
            {
              type: 'table_create',
              fields: { VAR: { name: 'Votes', type: 'Table' } },
              extraState: {
                columns,
                rows: [
                  ['Cat', 3, '#ff0000'],
                  ['Dog', 1, '#0000ff'],
                ],
              },
            },
            workspace
          );
          grid = tableKey('Votes', creator.id);
          await settle();
          workspace.clearUndo();
          await test(workspace, creator);
        } finally {
          stop();
          workspace.dispose();
        }
      };
      const twinCells = (mesh) =>
        [...twin(mesh).querySelectorAll('tbody td')].map((td) => td.textContent);

      it('updates a pie when a cell is edited in the grid', async function () {
        await withGrid(async (workspace, creator) => {
          const mesh = pie({ table: grid });
          setStartCell(creator, 1, 0, 'Fish');
          await settle();
          expect(rows()[1][0]).to.equal('Fish');
          expect(twinCells(mesh)).to.include('Fish');
        });
      });

      it('restores the live table and pie when a grid edit is undone and redone', async function () {
        await withGrid(async (workspace, creator) => {
          const mesh = pie({ table: grid });
          setStartCell(creator, 1, 0, 'Fish');
          await settle();
          workspace.undo(false);
          await settle();
          expect(startData(creator).rows[1][0]).to.equal('Dog');
          expect(rows()[1][0]).to.equal('Dog');
          expect(twinCells(mesh)).to.include('Dog');
          workspace.undo(true);
          await settle();
          expect(rows()[1][0]).to.equal('Fish');
          expect(twinCells(mesh)).to.include('Fish');
        });
      });

      it('applies the last of several queued edits to the same cell', async function () {
        await withGrid(async (workspace, creator) => {
          setStartCell(creator, 1, 0, 'Fo');
          setStartCell(creator, 1, 0, 'Fox');
          await settle();
          expect(rows()[1][0]).to.equal('Fox');
        });
      });

      it('stores rows added by code in the block without an undo step', async function () {
        await withGrid(async (workspace, creator) => {
          flock.addTableRow(grid, ['Fish', 2, '#00ff00']);
          await settle();
          expect(startData(creator).rows).to.deep.equal([
            ['Cat', 3, '#ff0000'],
            ['Dog', 1, '#0000ff'],
            ['Fish', 2, '#00ff00'],
          ]);
          expect(workspace.getUndoStack()).to.have.length(0);
          expect(startRows(creator)).to.have.length(3);
        });
      });

      it('stores values set and columns added by code', async function () {
        await withGrid(async (workspace, creator) => {
          flock.setTableValue(grid, 1, 'Count', 7);
          flock.addTableColumn(grid, 'Note', ['purrs', 'barks']);
          await settle();
          const data = startData(creator);
          expect(data.columns).to.deep.equal(['Pet', 'Count', 'Colour', 'Note']);
          expect(data.rows[0]).to.deep.equal(['Cat', 7, '#ff0000', 'purrs']);
        });
      });

      it('stores the type of a column added by code, so the next run keeps it', async function () {
        await withGrid(async (workspace, creator) => {
          const percent = { type: 'number', format: 'percent' };
          flock.addTableColumn(grid, 'Share', [75, 25], percent);
          await settle();
          expect(columnTypeFor(creator, 'Share')).to.deep.equal({ name: 'Share', ...percent });
          resetTables();
          await settle();
          const share = () => liveTable(grid).specs.at(-1);
          expect(share()).to.deep.equal({ name: 'Share', ...percent });
          expect(columnTypeFor(creator, 'Share')).to.deep.equal({ name: 'Share', ...percent });
          flock.addTableColumn(grid, 'Share', undefined, percent);
          expect(share()).to.deep.equal({ name: 'Share', ...percent });
        });
      });

      it('drops the stored type of a column deleted by code', async function () {
        await withGrid(async (workspace, creator) => {
          setStartColumnType(creator, 2, 'color');
          await settle();
          expect(Object.keys(startData(creator).types)).to.include('Colour');
          flock.deleteTableColumn(grid, 'Colour');
          await settle();
          expect(startColumns(creator)).to.not.include('Colour');
          expect(Object.keys(startData(creator).types)).to.not.include('Colour');
        });
      });

      it('keeps stored data when the tables are reset for a new run', async function () {
        await withGrid(async (workspace, creator) => {
          flock.addTableRow(grid, ['Fish', 2, '#00ff00']);
          await settle();
          resetTables();
          await settle();
          expect(rows()).to.have.length(3);
          expect(startData(creator).rows).to.have.length(3);
        });
      });

      it('makes the live table when a table block is added', async function () {
        flock.tables = new Map();
        await withGrid(async () => {
          expect(rows()).to.deep.equal([
            ['Cat', 3, '#ff0000'],
            ['Dog', 1, '#0000ff'],
          ]);
        });
      });

      it('removes the table and hides its views when the block is deleted, until undo', async function () {
        await withGrid(async (workspace, creator) => {
          const mesh = pie({ table: grid });
          const board = flock.scene.getMeshByName(
            flock.createBoard('votesBoard', { table: grid, position: [0, 0, 0] })
          );
          made.push(board);
          creator.dispose();
          for (let i = 0; i < 20 && (flock._isShown(mesh) || flock._isShown(board)); i++) {
            await settle();
          }
          expect(liveTable(grid)).to.equal(null);
          expect(flock._isShown(mesh)).to.equal(false);
          expect(flock._isShown(board)).to.equal(false);
          workspace.undo(false);
          await settle();
          expect(rows()).to.have.length(2);
          expect(flock._isShown(mesh)).to.equal(true);
          expect(flock._isShown(board)).to.equal(true);
        });
      });

      it('makes a missing table again on the next workspace change', async function () {
        await withGrid(async (workspace, creator) => {
          flock.tables = new Map();
          creator.moveBy(10, 0);
          await settle();
          expect(rows()).to.have.length(2);
        });
      });

      it('makes saved tables before any code runs', async function () {
        await withGrid(async () => {
          resetTables();
          expect(rows()).to.have.length(2);
        });
      });

      it('copies a table without saving the copy, and removes it with its block', async function () {
        await withGrid(async (workspace, creator) => {
          const copy = Blockly.serialization.blocks.append(
            {
              type: 'table_from',
              fields: { VAR: { name: 'Prepared', type: 'Table' }, SOURCE: { name: 'Votes' } },
            },
            workspace
          );
          await settle();
          const prepared = flock.copyTable('Prepared', grid, tableKey('Prepared', copy.id));
          flock.addTableRow(prepared, ['Fish', 2, '#00ff00']);
          await settle();
          expect(liveTable(prepared).rows).to.have.length(3);
          expect(rows()).to.have.length(2);
          expect(startData(creator).rows).to.have.length(2);
          copy.dispose();
          await settle();
          expect(liveTable(prepared)).to.equal(null);
          expect(rows()).to.have.length(2);
        });
      });

      it('removes the table when the block is disabled', async function () {
        await withGrid(async (workspace, creator) => {
          creator.setDisabledReason(true, 'test');
          await settle();
          expect(liveTable(grid)).to.equal(null);
          expect(startData(creator).rows).to.have.length(2);
        });
      });

      it('moves the table and its views when the variable is renamed', async function () {
        await withGrid(async (workspace, creator) => {
          const mesh = pie({ table: grid });
          workspace.renameVariableById(creator.getFieldValue('VAR'), 'Pets');
          await settle();
          const renamed = tableKey('Pets', creator.id);
          expect(liveTable(renamed).rows).to.have.length(2);
          expect(liveTable(renamed).name).to.equal('Pets');
          expect(flock._isShown(mesh)).to.equal(true);
          flock.addTableRow(renamed, ['Fish', 2, '#00ff00']);
          await settle();
          expect(labels(mesh)).to.have.length(3);
        });
      });

      it('changes the live table when a column is added or renamed in the grid', async function () {
        await withGrid(async (workspace, creator) => {
          insertStartColumn(creator, 3);
          renameStartColumn(creator, 0, 'Animal');
          await settle();
          const table = liveTable(grid);
          expect(table.columns).to.deep.equal(['Animal', 'Count', 'Colour', 'Column 4']);
          expect(table.rows[0]).to.deep.equal(['Cat', 3, '#ff0000', '']);
        });
      });

      it('keeps columns added by code in the block', async function () {
        await withGrid(async (workspace, creator) => {
          flock.addTableColumn(grid, 'Note', ['purrs', 'barks']);
          await settle();
          expect(startColumns(creator)).to.deep.equal(['Pet', 'Count', 'Colour', 'Note']);
          flock.tables = new Map();
          creator.moveBy(10, 0);
          await settle();
          expect(rows()[1]).to.deep.equal(['Dog', 1, '#0000ff', 'barks']);
        });
      });

      it('keeps the old key working after the variable is renamed', async function () {
        await withGrid(async (workspace, creator) => {
          const key = tableKey('Votes', creator.id);
          workspace.renameVariableById(creator.getFieldValue('VAR'), 'Pets');
          await settle();
          flock.addTableRow(key, ['Fish', 2, '#00ff00']);
          expect(liveTable(key)).to.equal(blockTable(creator));
          expect(liveTable(tableKey('Pets', creator.id)).rows).to.have.length(3);
        });
      });

      it('keeps a prepared copy when its variable is renamed', async function () {
        await withGrid(async (workspace) => {
          const copy = Blockly.serialization.blocks.append(
            {
              type: 'table_from',
              fields: { VAR: { name: 'Prepared', type: 'Table' }, SOURCE: { name: 'Votes' } },
            },
            workspace
          );
          await settle();
          const prepared = flock.copyTable('Prepared', grid, tableKey('Prepared', copy.id));
          flock.addTableRow(prepared, ['Fish', 2, '#00ff00']);
          workspace.renameVariableById(copy.getFieldValue('VAR'), 'Ready');
          await settle();
          const ready = liveTable(tableKey('Ready', copy.id));
          expect(ready.rows).to.have.length(3);
          expect(ready.name).to.equal('Ready');
          expect(liveTable(prepared)).to.equal(ready);
        });
      });

      it('shares one table between the block and the running project', async function () {
        await withGrid(async (workspace, creator) => {
          expect(liveTable(grid)).to.equal(blockTable(creator));
        });
      });

      it('drops the grid undo steps for a table when code changes it', async function () {
        await withGrid(async (workspace, creator) => {
          setStartCell(creator, 1, 0, 'Fish');
          await settle();
          expect(workspace.getUndoStack()).to.not.have.length(0);
          flock.addTableRow(grid, ['Cow', 2, '#00ff00']);
          await settle();
          expect(workspace.getUndoStack()).to.have.length(0);
          workspace.undo(false);
          await settle();
          expect(rows().map((row) => row[0])).to.deep.equal(['Cat', 'Fish', 'Cow']);
        });
      });

      it('drops the whole undo step a grid edit was part of when code changes the table', async function () {
        await withGrid(async (workspace, creator) => {
          Blockly.Events.setGroup(true);
          setStartCell(creator, 1, 0, 'Fish');
          creator.moveBy(5, 0);
          Blockly.Events.setGroup(false);
          await settle();
          flock.addTableRow(grid, ['Cow', 2, '#00ff00']);
          await settle();
          expect(workspace.getUndoStack()).to.have.length(0);
        });
      });

      it('finds the table when a block that ran before a rename runs again', async function () {
        await withGrid(async (workspace, creator) => {
          const key = tableKey('Votes', creator.id);
          workspace.renameVariableById(creator.getFieldValue('VAR'), 'Pets');
          await settle();
          const reported = [];
          const report = flock.reportBlockError;
          flock.reportBlockError = (error) => reported.push(error.key);
          try {
            expect(flock.useTable('Votes', key)).to.equal(tableKey('Pets', creator.id));
          } finally {
            flock.reportBlockError = report;
          }
          expect(reported).to.deep.equal([]);
          expect(liveTable(tableKey('Pets', creator.id))).to.equal(blockTable(creator));
        });
      });

      it('keeps the changed data when the table block runs again', async function () {
        await withGrid(async (workspace, creator) => {
          flock.addTableRow(grid, ['Fish', 2, '#00ff00']);
          const key = tableKey('Votes', creator.id);
          expect(flock.useTable('Votes', key)).to.equal(key);
          expect(rows()).to.have.length(3);
        });
      });

      it('keeps views on the table they were made with when the variable switches', async function () {
        await withGrid(async (workspace, creator) => {
          const other = Blockly.serialization.blocks.append(
            {
              type: 'table_create',
              fields: { VAR: { name: 'Votes', type: 'Table' } },
              extraState: { columns, rows: [['Owl', 5, '#ffffff']] },
            },
            workspace
          );
          await settle();
          const first = pie({ table: grid });
          const switched = flock.useTable('Votes', tableKey('Votes', other.id));
          const second = pie({ table: switched });
          await settle();
          expect(labels(first)).to.have.length(2);
          expect(labels(second)).to.have.length(1);
          flock.addTableRow(switched, ['Bat', 1, '#000000']);
          await settle();
          expect(labels(first)).to.have.length(2);
          expect(labels(second)).to.have.length(2);
          expect(startData(creator).rows).to.have.length(2);
        });
      });
    });

    describe('block', function () {
      before(function () {
        if (!Blockly.Blocks.create_pie_chart) defineTableBlocks();
      });

      it('generates a pie chart for the table and columns in the block', function () {
        const code = compileFlockProject(
          project({
            type: 'create_pie_chart',
            fields: {
              ID_VAR: { name: 'pie' },
              TABLE: { name: 'Votes' },
              LABELS: 'Pet',
              SIZES: PIE_COUNT_ROWS,
              COLOURS: 'Colour',
            },
            inputs: {
              RADIUS: number(3),
              THICKNESS: number(0.5),
              X: number(1),
              Y: number(2),
              Z: number(3),
            },
          })
        );
        expect(code).to.match(
          /pie = createPieChart\("pie__[^"]+", \{ table: Votes, labels: "Pet", sizes: "__count_rows__", colours: "Colour", radius: 3, thickness: 0\.5, position: \[1, 2, 3\]/
        );
        expect(() => flock.prepareUserCode(code)).not.to.throw();
      });
    });
  });

  describe('Pictograms @charts', function () {
    this.timeout(20000);
    let made;

    const settle = () => new Promise((resolve) => setTimeout(resolve, 250));
    const labels = (mesh) =>
      mesh
        .getChildMeshes(false)
        .filter((child) => child.metadata?.pictogramLabel && /_label\d+$/.test(child.name));
    const numbers = (mesh) =>
      mesh
        .getChildMeshes(false)
        .filter((child) => child.metadata?.pictogramLabel && /_number\d+$/.test(child.name));
    const twinRows = (mesh) =>
      [...document.querySelectorAll(`[data-flock-twin="pictogram:${mesh.uniqueId}"] tbody tr`)].map(
        (row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent)
      );
    const emojiTexts = (mesh) =>
      mesh.material.subMaterials.map((m) => m.metadata?.textParams?.text).filter(Boolean);
    const width = (mesh) => {
      mesh.computeWorldMatrix(true);
      mesh.refreshBoundingInfo();
      const box = mesh.getBoundingInfo().boundingBox;
      return box.maximumWorld.x - box.minimumWorld.x;
    };
    const pictogram = (options) => {
      const name = flock.createPictogram(`pictogram${made.length}`, {
        table: 'Travel',
        labels: 'Way',
        sizes: 'Children',
        emoji: 'Icon',
        colours: PICTOGRAM_NONE,
        ...options,
      });
      const mesh = flock.scene.getMeshByName(name);
      made.push(mesh);
      return mesh;
    };

    beforeEach(function () {
      made = [];
      flock.tables = new Map();
      flock.createTable('Travel', ['Way', 'Icon', 'Children'], [], { Icon: { type: 'emoji' } });
      flock.addTableRow('Travel', ['Walk', '\u{1F6B6}', 3]);
      flock.addTableRow('Travel', ['Bus', '\u{1F68C}', 1.5]);
    });

    afterEach(function () {
      for (const mesh of made) if (!mesh.isDisposed()) flock.disposeMesh(mesh);
    });

    it('builds one mesh with a label and an emoji for each row', function () {
      const mesh = pictogram();
      expect(flock.isPictogram(mesh)).to.equal(true);
      expect(flock.isPieChart(mesh)).to.equal(false);
      expect(labels(mesh)).to.have.length(2);
      expect(numbers(mesh)).to.have.length(3);
      expect(emojiTexts(mesh)).to.deep.equal(['\u{1F6B6}', '\u{1F68C}']);
      expect(twinRows(mesh)).to.deep.equal([
        ['Walk', '3'],
        ['Bus', '1.5'],
      ]);
    });

    it('stands on its base centred on the given position', function () {
      const mesh = pictogram({ position: [0, 0, 0] });
      mesh.computeWorldMatrix(true);
      mesh.refreshBoundingInfo();
      const box = mesh.getBoundingInfo().boundingBox;
      expect(box.minimumWorld.y).to.be.closeTo(0, 1e-6);
      expect(box.minimumWorld.x + box.maximumWorld.x).to.be.closeTo(0, 1e-6);
    });

    it('grows when the table changes', async function () {
      const mesh = pictogram();
      const before = width(mesh);
      flock.addTableRow('Travel', ['Walk', '\u{1F6B6}', 4]);
      flock.addTableRow('Travel', ['Car', '\u{1F697}', 1]);
      await settle();
      expect(width(mesh)).to.be.greaterThan(before);
      expect(labels(mesh)).to.have.length(3);
      expect(numbers(mesh)).to.have.length(7);
    });

    it('refits its body when icons move but its outline stays the same', async function () {
      const mesh = pictogram({ layout: 'STACK' });
      flock.addTableRow('Travel', ['Car', '\u{1F697}', 1]);
      await settle();
      flock.ensureBody(mesh);
      const before = mesh.physics.shape;
      const outline = width(mesh);
      flock.setTableValue('Travel', 3, 'Children', 3);
      await settle();
      expect(width(mesh)).to.be.closeTo(outline, 1e-6);
      expect(mesh.physics.shape).to.not.equal(before);
    });

    it('renames its rows when text labels become checkboxes', async function () {
      flock.createTable('Done', ['Done', 'Count'], [['true', 2]]);
      const mesh = pictogram({ table: 'Done', labels: 'Done', sizes: 'Count' });
      expect(twinRows(mesh)[0][0]).to.equal('true');
      flock.createTable('Done', ['Done', 'Count'], [[true, 2]], { Done: { type: 'checkbox' } });
      await settle();
      expect(twinRows(mesh)[0][0]).to.equal('ticked');
    });

    it('numbers small icon amounts exactly', function () {
      const mesh = pictogram({ each: 0.125 });
      const texts = numbers(mesh).map((plane) => plane.metadata.text);
      expect(texts.slice(0, 3)).to.deep.equal(['0.125', '0.25', '0.375']);
      expect(texts[8]).to.equal('1.125');
    });

    it('shows a scale along the top of rows, or up the edge of a stack', function () {
      const row = pictogram({ position: [0, 0, 0] });
      row.computeWorldMatrix(true);
      row.refreshBoundingInfo();
      const top = row.getBoundingInfo().boundingBox.maximum.y;
      const across = numbers(row).map((plane) => plane.parent.position);
      expect(across).to.have.length(3);
      expect(across.every((at) => at.y > top)).to.equal(true);
      expect(across[2].x).to.be.greaterThan(across[0].x);

      const stack = pictogram({ layout: 'STACK', position: [0, 0, 0] });
      stack.computeWorldMatrix(true);
      stack.refreshBoundingInfo();
      const left = stack.getBoundingInfo().boundingBox.minimum.x;
      const scale = numbers(stack).map((plane) => plane.parent.position);
      expect(scale).to.have.length(3);
      expect(scale.every((at) => at.x < left)).to.equal(true);
      expect(scale[2].y).to.be.greaterThan(scale[0].y);
      expect(numbers(stack).every((plane) => plane.rotation.z === 0)).to.equal(true);
      expect(labels(stack).every((plane) => plane.rotation.z > 0)).to.equal(true);
    });

    it('adds a key when each icon is not worth one', function () {
      const key = (mesh) => mesh.getChildMeshes(false).filter((child) => /_key$/.test(child.name));
      expect(key(pictogram())).to.have.length(0);
      const mesh = pictogram({ each: 2 });
      expect(key(mesh)).to.have.length(1);
      const white = mesh.material.subMaterials.at(-1);
      expect((white.diffuseColor ?? white.albedoColor).toHexString().toLowerCase()).to.equal(
        '#ffffff'
      );
    });

    it('leaves the numbers out when asked', function () {
      const mesh = pictogram({ numbers: false });
      expect(labels(mesh)).to.have.length(2);
      expect(numbers(mesh)).to.have.length(0);
    });

    it('puts emoji on white icons when no colour is chosen', function () {
      const mesh = pictogram();
      const bodies = mesh.material.subMaterials.filter((m) => !m.metadata?.textParams);
      expect(bodies).to.have.length(2);
      for (const m of bodies) {
        expect((m.diffuseColor ?? m.albedoColor).toHexString().toLowerCase()).to.equal('#ffffff');
      }
    });

    it('stacks icons upwards with the labels below the columns', function () {
      const mesh = pictogram({ layout: 'STACK', position: [0, 0, 0] });
      mesh.computeWorldMatrix(true);
      mesh.refreshBoundingInfo();
      const box = mesh.getBoundingInfo().boundingBox;
      expect(box.maximumWorld.y - box.minimumWorld.y).to.be.closeTo(3.4, 1e-6);
      expect(box.minimumWorld.x + box.maximumWorld.x).to.be.closeTo(0, 1e-6);
      const heights = labels(mesh).map((label) => label.parent.position.y);
      expect(Math.max(...heights)).to.be.lessThan(0);
    });

    it('paints cubes or discs from colours with no emoji', function () {
      for (const shape of ['cube', 'disc']) {
        const mesh = pictogram({ emoji: PICTOGRAM_NONE, colours: PIE_DEFAULT_COLOURS, shape });
        expect(emojiTexts(mesh)).to.deep.equal([]);
        const colours = mesh.material.subMaterials.map((m) =>
          (m.diffuseColor ?? m.albedoColor).toHexString().toLowerCase()
        );
        expect(colours).to.deep.equal(PIE_PALETTE.slice(0, 2));
      }
    });

    it('keeps colours set by code when the table changes', async function () {
      const mesh = pictogram();
      flock.changeColorMesh(mesh, '#00ff00');
      const green = () =>
        mesh.material.subMaterials.filter(
          (m) => (m.diffuseColor ?? m.albedoColor)?.toHexString().toLowerCase() === '#00ff00'
        ).length;
      expect(green()).to.equal(2);
      flock.addTableRow('Travel', ['Car', '\u{1F697}', 1]);
      await settle();
      expect(green()).to.equal(3);
      expect(emojiTexts(mesh)).to.have.length(3);
    });

    it('frees its emoji materials when disposed', function () {
      const mesh = pictogram();
      const emoji = mesh.material.subMaterials.filter((m) => m.metadata?.textParams);
      flock.disposeMesh(mesh);
      expect(emoji.every((m) => !flock.scene.materials.includes(m))).to.equal(true);
    });

    it('generates a pictogram for the table and columns in the block', function () {
      if (!Blockly.Blocks.create_pictogram) defineTableBlocks();
      const code = compileFlockProject(
        project({
          type: 'create_pictogram',
          fields: {
            ID_VAR: { name: 'pictogram' },
            TABLE: { name: 'Travel' },
            LABELS: 'Way',
            SIZES: 'Children',
            SHAPE: 'disc',
            LAYOUT: 'STACK',
            NUMBERS: 'FALSE',
            EMOJI: 'Icon',
            COLOURS: PICTOGRAM_NONE,
            MATERIAL: PICTOGRAM_NONE,
          },
          inputs: { EACH: number(2), SIZE: number(1.5), X: number(1), Y: number(2), Z: number(3) },
        })
      );
      expect(code).to.match(
        /pictogram = createPictogram\("pictogram__[^"]+", \{ table: Travel, labels: "Way", sizes: "Children", each: 2, shape: "disc", layout: "STACK", numbers: false, emoji: "Icon", colours: "__none__", material: "__none__", size: 1\.5, position: \[1, 2, 3\]/
      );
      expect(() => flock.prepareUserCode(code)).not.to.throw();
    });
  });

  describe('Bar charts @charts', function () {
    this.timeout(20000);
    let made;

    const settle = () => new Promise((resolve) => setTimeout(resolve, 250));
    const parts = (mesh, kind) =>
      mesh
        .getChildMeshes(false)
        .filter((child) => child.metadata?.barLabel && new RegExp(`_${kind}\\d+$`).test(child.name));
    const twinRows = (mesh) =>
      [...document.querySelectorAll(`[data-flock-twin="bar:${mesh.uniqueId}"] tbody tr`)].map(
        (row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent)
      );
    const box = (mesh) => {
      mesh.computeWorldMatrix(true);
      mesh.refreshBoundingInfo();
      return mesh.getBoundingInfo().boundingBox;
    };
    const axes = (mesh) => mesh.getChildMeshes(false).filter((child) => child.metadata?.chartAxes);
    const titles = (mesh) =>
      mesh
        .getChildMeshes(false)
        .filter((child) => /_(value|category)Title$/.test(child.name))
        .map((child) => child.name.replace(/.*_/, ''));
    const valueTitle = (mesh) =>
      mesh.getChildMeshes(false).find((child) => /_valueTitle$/.test(child.name))?.metadata.text;
    const bar = (options) => {
      const name = flock.createBarChart(`bar${made.length}`, {
        table: 'Votes',
        labels: 'Pet',
        sizes: 'Count',
        position: [0, 0, 0],
        ...options,
      });
      const mesh = flock.scene.getMeshByName(name);
      made.push(mesh);
      return mesh;
    };

    beforeEach(function () {
      made = [];
      flock.tables = new Map();
      flock.createTable('Votes', ['Pet', 'Count'], []);
      flock.addTableRow('Votes', ['Cat', 3]);
      flock.addTableRow('Votes', ['Dog', 1.5]);
    });

    afterEach(function () {
      for (const mesh of made) if (!mesh.isDisposed()) flock.disposeMesh(mesh);
    });

    it('builds one mesh with a bar, a label and a scale', function () {
      const mesh = bar();
      expect(flock.isBarChart(mesh)).to.equal(true);
      expect(flock.isPictogram(mesh)).to.equal(false);
      expect(parts(mesh, 'label')).to.have.length(2);
      expect(parts(mesh, 'number')).to.have.length(4);
      expect(mesh.material.subMaterials).to.have.length(2);
      expect(twinRows(mesh)).to.deep.equal([
        ['Cat', '3'],
        ['Dog', '1.5'],
      ]);
    });

    it('stands upright on its base, centred on the given position', function () {
      const bounds = box(bar());
      expect(bounds.minimumWorld.y).to.be.closeTo(0, 1e-6);
      expect(bounds.maximumWorld.y).to.be.closeTo(5, 1e-6);
      expect(bounds.minimumWorld.x + bounds.maximumWorld.x).to.be.closeTo(0, 1e-6);
    });

    it('draws negative amounts below the base and lists them', async function () {
      const mesh = bar({ scale: 1 });
      expect(box(mesh).minimumWorld.y).to.be.closeTo(0, 1e-6);
      flock.addTableRow('Votes', ['Fish', -2]);
      await settle();
      expect(box(mesh).minimumWorld.y).to.be.closeTo(-2, 1e-6);
      expect(box(mesh).maximumWorld.y).to.be.closeTo(3, 1e-6);
      expect(twinRows(mesh).at(-1)).to.deep.equal(['Fish', '-2']);

      const fresh = bar({ scale: 1 });
      expect(box(fresh).minimumWorld.y).to.be.closeTo(0, 1e-6);
      expect(box(fresh).maximumWorld.y).to.be.closeTo(5, 1e-6);
    });

    it('draws a chart whose amounts are all negative', function () {
      flock.createTable('Cold', ['Day', 'Temp'], []);
      flock.addTableRow('Cold', ['Mon', -3]);
      const mesh = bar({ table: 'Cold', labels: 'Day', sizes: 'Temp' });
      expect(parts(mesh, 'label')).to.have.length(1);
      expect(box(mesh).minimum.y).to.be.closeTo(-5, 1e-6);
      expect(box(mesh).maximum.y).to.be.closeTo(0, 1e-6);
      expect(twinRows(mesh)).to.deep.equal([['Mon', '-3']]);
    });

    it('uses a fixed scale so charts can be compared', function () {
      expect(box(bar({ scale: 0.5 })).maximumWorld.y).to.be.closeTo(6, 1e-6);
    });

    it('lies sideways in a row with the scale above', function () {
      const mesh = bar({ layout: 'ROW' });
      const bounds = box(mesh);
      expect(bounds.maximumWorld.x - bounds.minimumWorld.x).to.be.closeTo(5, 1e-6);
      const top = bounds.maximum.y;
      expect(parts(mesh, 'number').every((plane) => plane.parent.position.y > top)).to.equal(true);
    });

    it('grows when the table changes', async function () {
      const mesh = bar();
      flock.addTableRow('Votes', ['Fish', 6]);
      await settle();
      expect(parts(mesh, 'label')).to.have.length(3);
      expect(box(mesh).maximumWorld.y).to.be.closeTo(5, 1e-6);
      expect(twinRows(mesh).map((row) => row[0])).to.deep.equal(['Cat', 'Dog', 'Fish']);
    });

    it('leaves the numbers out when asked', function () {
      expect(parts(bar({ numbers: false }), 'number')).to.have.length(0);
    });

    it('refits its body when a bar grows but its outline stays the same', async function () {
      const mesh = bar();
      flock.ensureBody(mesh);
      const before = mesh.physics.shape;
      const top = box(mesh).maximumWorld.y;
      flock.setTableValue('Votes', 2, 'Count', 3);
      await settle();
      expect(box(mesh).maximumWorld.y).to.be.closeTo(top, 1e-6);
      expect(mesh.physics.shape).to.not.equal(before);
    });

    it('keeps its body when only a label changes', async function () {
      const mesh = bar();
      flock.ensureBody(mesh);
      const before = mesh.physics.shape;
      flock.setTableValue('Votes', 2, 'Pet', 'Fish');
      await settle();
      expect(twinRows(mesh)[1][0]).to.equal('Fish');
      expect(mesh.physics.shape).to.equal(before);
    });

    it('numbers small amounts without rounding them to 0', function () {
      flock.createTable('Small', ['Pet', 'Count'], []);
      flock.addTableRow('Small', ['Ant', 0.01]);
      flock.addTableRow('Small', ['Flea', 0.0025]);
      const mesh = bar({ table: 'Small' });
      const texts = parts(mesh, 'number').map((plane) => plane.metadata.text);
      expect(texts).to.deep.equal(['0', '0.002', '0.004', '0.006', '0.008', '0.01']);
      expect(twinRows(mesh)).to.deep.equal([
        ['Ant', '0.01'],
        ['Flea', '0.0025'],
      ]);
    });

    it('paints default colours, or keeps colours set by code', async function () {
      const mesh = bar();
      const colours = () =>
        mesh.material.subMaterials.map((m) =>
          (m.diffuseColor ?? m.albedoColor).toHexString().toLowerCase()
        );
      expect(colours()).to.deep.equal(PIE_PALETTE.slice(0, 2));
      flock.changeColorMesh(mesh, '#00ff00');
      flock.addTableRow('Votes', ['Fish', 2]);
      await settle();
      expect(colours()).to.deep.equal(['#00ff00', '#00ff00', '#00ff00']);
    });

    it('updates its table of values when only zero amounts change', async function () {
      flock.createTable('Zeros', ['Pet', 'Count'], []);
      flock.addTableRow('Zeros', ['Fish', 0]);
      const mesh = bar({ table: 'Zeros' });
      expect(twinRows(mesh)).to.deep.equal([['Fish', '0']]);
      flock.addTableRow('Zeros', ['Cat', 0]);
      await settle();
      expect(twinRows(mesh)).to.deep.equal([
        ['Fish', '0'],
        ['Cat', '0'],
      ]);
    });

    it('draws axes with titles that are not picked or recoloured', async function () {
      const mesh = bar();
      const [axis] = axes(mesh);
      expect(axes(mesh)).to.have.length(1);
      expect(axis.isPickable).to.equal(false);
      expect(axis.getTotalVertices()).to.equal(48);
      expect(titles(mesh)).to.deep.equal(['valueTitle', 'categoryTitle']);
      const grey = axis.material.emissiveColor.toHexString();
      await flock.changeColor(mesh.name, { color: '#00ff00' });
      expect(axis.material.emissiveColor.toHexString()).to.equal(grey);
      expect(box(mesh).minimumWorld.y).to.be.closeTo(0, 1e-6);
    });

    it('titles the value axis with a percent sign or currency symbol', function () {
      flock.createTable('Shop', ['Item', 'Price', 'Share'], [['Pen', 2, 50]], {
        Price: { type: 'money', currency: 'GBP' },
        Share: { type: 'number', format: 'percent' },
      });
      expect(valueTitle(bar({ table: 'Shop', labels: 'Item', sizes: 'Price' }))).to.equal(
        'Price (£)'
      );
      expect(valueTitle(bar({ table: 'Shop', labels: 'Item', sizes: 'Share' }))).to.equal(
        'Share (%)'
      );
      expect(valueTitle(bar({ sizes: PIE_COUNT_ROWS, amountTitle: 'UNIT' }))).to.equal('Count');
    });

    it('leaves the axes out when asked, and removes them with the chart', function () {
      expect(axes(bar({ axes: false }))).to.have.length(0);
      expect(titles(made[0])).to.have.length(0);
      const mesh = bar();
      const [axis] = axes(mesh);
      const material = axis.material;
      flock.disposeMesh(mesh);
      expect(axis.isDisposed()).to.equal(true);
      expect(flock.scene.materials).not.to.include(material);
    });

    it('shows one white block when there is nothing to chart', function () {
      const mesh = bar({ labels: 'Missing' });
      const bounds = box(mesh);
      expect(bounds.maximumWorld.y - bounds.minimumWorld.y).to.be.closeTo(1, 1e-6);
      expect(parts(mesh, 'label')).to.have.length(0);
      expect(axes(mesh)).to.have.length(0);
    });

    it('generates a bar chart for the table and columns in the block', function () {
      if (!Blockly.Blocks.create_bar_chart) defineTableBlocks();
      const fields = {
        ID_VAR: { name: 'bar' },
        TABLE: { name: 'Votes' },
        LABELS: 'Pet',
        SIZES: 'Count',
        COLOURS: PIE_DEFAULT_COLOURS,
        MATERIAL: PICTOGRAM_NONE,
        LAYOUT: 'ROW',
        NUMBERS: 'FALSE',
        AXES: 'FALSE',
      };
      const inputs = { SCALE: number(2), SIZE: number(1.5), X: number(1), Y: number(2), Z: number(3) };
      const auto = compileFlockProject(
        project({ type: 'create_bar_chart', fields: { ...fields, SCALE_MODE: 'AUTO' }, inputs })
      );
      expect(auto).to.match(
        /bar = createBarChart\("bar__[^"]+", \{ table: Votes, labels: "Pet", sizes: "Count", colours: "__default__", material: "__none__", layout: "ROW", numbers: false, axes: false, labelsTitle: "BOTH", amountTitle: "BOTH", size: 1\.5, position: \[1, 2, 3\]/
      );
      const fixed = compileFlockProject(
        project({ type: 'create_bar_chart', fields: { ...fields, SCALE_MODE: 'UNIT' }, inputs })
      );
      expect(fixed).to.match(/layout: "ROW", scale: 2, numbers: false/);
      expect(() => flock.prepareUserCode(fixed)).not.to.throw();
    });
  });

  describe('Chart axes on blocks @charts', function () {
    it('starts with axes off, also for charts saved before they had axes', function () {
      if (!Blockly.Blocks.create_line_chart) defineTableBlocks();
      const workspace = new Blockly.Workspace();
      const axesOf = (state) =>
        Blockly.serialization.blocks.append(state, workspace).getFieldValue('AXES');
      try {
        for (const type of ['create_bar_chart', 'create_line_chart']) {
          expect(workspace.newBlock(type).getFieldValue('AXES')).to.equal('FALSE');
          expect(axesOf({ type, fields: { NUMBERS: true } })).to.equal('FALSE');
          expect(axesOf({ type, fields: { AXES: true } })).to.equal('TRUE');
        }
      } finally {
        workspace.dispose();
      }
    });
  });

  describe('Chart titles @charts', function () {
    this.timeout(20000);
    let made;

    const kinds = {
      createPieChart: { twin: 'pie', set: 'setPieChartShape' },
      createPictogram: { twin: 'pictogram', set: 'setPictogramShape' },
      createBarChart: { twin: 'bar', set: 'setBarChartShape' },
      createLineChart: { twin: 'line', set: 'setLineChartShape' },
    };
    const make = (create, options) => {
      const name = flock[create](`titled${made.length}`, {
        table: 'Votes',
        labels: 'Pet',
        sizes: 'Count',
        position: [0, 0, 0],
        ...options,
      });
      const mesh = flock.scene.getMeshByName(name);
      made.push(mesh);
      return mesh;
    };
    const planes = (mesh) =>
      mesh
        .getChildMeshes(false)
        .filter((part) => part.metadata?.isTextPlane && part.parent !== mesh);
    const titleOf = (mesh) => planes(mesh).find((part) => /_title$/.test(part.name));
    const caption = (create, mesh) =>
      document.querySelector(`[data-flock-twin="${kinds[create].twin}:${mesh.uniqueId}"] caption`)
        ?.textContent;
    const bottom = (part) => part.parent.position.y - part.scaling.y / 2;
    const top = (part) => part.parent.position.y + part.scaling.y / 2;

    beforeEach(function () {
      made = [];
      flock.tables = new Map();
      flock.createTable(
        'Votes',
        ['Pet', 'Count'],
        [
          ['Cat', 3],
          ['Dog', 2],
        ]
      );
    });

    afterEach(function () {
      for (const mesh of made) if (!mesh.isDisposed()) flock.disposeMesh(mesh);
    });

    for (const create of Object.keys(kinds)) {
      it(`${create} puts its title above everything else, and has none by default`, function () {
        expect(titleOf(make(create))).to.equal(undefined);
        const mesh = make(create, { title: 'Our pets' });
        flock.scene.render();
        const title = titleOf(mesh);
        expect(title.metadata.text).to.equal('Our pets');
        expect(caption(create, mesh)).to.equal('Our pets');
        expect(title.parent.position.x).to.be.closeTo(0, 1e-6);
        const others = planes(mesh).filter((part) => part !== title);
        expect(others).not.to.have.length(0);
        const inTheWay = others.filter((part) => !/_valueTitle$/.test(part.name));
        expect(bottom(title)).to.be.above(Math.max(...inTheWay.map(top)));
        expect(bottom(title)).to.be.above(mesh.getBoundingInfo().boundingBox.maximum.y);

        flock[kinds[create].set](mesh, { title: 'All pets' });
        expect(titleOf(mesh).metadata.text).to.equal('All pets');
        flock[kinds[create].set](mesh, { title: ' ' });
        expect(titleOf(mesh)).to.equal(undefined);
        expect(caption(create, mesh)).to.equal('Votes');
      });
    }

    it('moves along to clear the amount title, and above it only when much too wide', function () {
      const mesh = make('createBarChart', { title: 'P' });
      const sides = () => {
        flock.scene.render();
        const title = titleOf(mesh);
        const amount = planes(mesh).find((part) => /_valueTitle$/.test(part.name));
        return {
          left: title.parent.position.x - title.scaling.x / 2,
          amountRight: amount.parent.position.x + amount.scaling.x / 2,
          above: bottom(title) >= top(amount),
        };
      };
      let nudged = 0;
      let raised = 0;
      for (let length = 1; length <= 40; length++) {
        flock.setBarChartShape(mesh, { title: 'P'.repeat(length) });
        const { left, amountRight, above } = sides();
        if (above) raised++;
        else expect(left).to.be.above(amountRight);
        if (!above && titleOf(mesh).parent.position.x > 1e-6) nudged++;
      }
      expect(nudged).to.be.above(0);
      expect(raised).to.be.above(0);
    });

    it('goes above the amount title when bars lie in a row', function () {
      const mesh = make('createBarChart', { title: 'Our pets', layout: 'ROW' });
      flock.scene.render();
      const amount = planes(mesh).find((part) => /_valueTitle$/.test(part.name));
      expect(bottom(titleOf(mesh))).to.be.above(top(amount));
    });

    it('keeps its title when there is nothing to chart, and fits a long one in view', function () {
      const mesh = make('createBarChart', { labels: 'Missing', title: 'W'.repeat(80) });
      flock.scene.render();
      const title = titleOf(mesh);
      expect(title.metadata.text).to.equal(`${'W'.repeat(60)}…`);
      const camera = flock.scene.activeCamera;
      const engine = flock.scene.getEngine();
      const depth = flock.BABYLON.Vector3.TransformCoordinates(
        title.getAbsolutePosition(),
        camera.getViewMatrix()
      ).z;
      const view = 2 * depth * Math.tan(camera.fov / 2) * engine.getAspectRatio(camera);
      expect(title.scaling.x).to.be.at.most(view);
    });
  });

  describe('Chart redraws @charts', function () {
    this.timeout(20000);
    let made;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 250));
    const planes = (mesh) =>
      new Map(
        mesh
          .getChildMeshes(false)
          .filter((child) => !child.metadata?.chartAxes)
          .map((child) => [child.name.slice(mesh.name.length + 1), child])
      );
    const pixels = (plane) => {
      const texture = plane.material.diffuseTexture;
      const { width, height } = texture.getSize();
      return texture.getContext().getImageData(0, 0, width, height).data.join();
    };
    const create = (api, options = {}) => {
      const name = flock[api](`redraw${made.length}`, {
        table: 'Votes',
        labels: 'Pet',
        sizes: 'Count',
        title: 'Pets',
        position: [0, 0, 0],
        ...options,
      });
      const mesh = flock.scene.getMeshByName(name);
      made.push(mesh);
      return mesh;
    };

    beforeEach(function () {
      made = [];
      flock.tables = new Map();
      flock.createTable('Votes', ['Pet', 'Count', 'Colour'], [], { Colour: { type: 'color' } });
      flock.addTableRow('Votes', ['Cat', 3, '#010203']);
      flock.addTableRow('Votes', ['Dog', 2, '#010204']);
    });

    afterEach(function () {
      for (const mesh of made) if (!mesh.isDisposed()) flock.disposeMesh(mesh);
    });

    for (const api of ['createPieChart', 'createPictogram', 'createBarChart', 'createLineChart']) {
      it(`${api} keeps its labels, repainting only the changed one`, async function () {
        const mesh = create(api);
        await settle();
        const before = planes(mesh);
        const painted = new Map([...before].map(([name, plane]) => [name, pixels(plane)]));
        flock.setTableValue('Votes', 2, 'Pet', 'Hamster');
        await settle();
        const after = planes(mesh);
        expect([...after.keys()]).to.have.members([...before.keys()]);
        for (const [name, plane] of after) {
          expect(plane, name).to.equal(before.get(name));
          expect(pixels(plane) === painted.get(name), name).to.equal(name !== 'label1');
        }
      });

      it(`${api} drops the labels of rows that go`, async function () {
        const mesh = create(api);
        const textures = flock.scene.textures.length;
        flock.addTableRow('Votes', ['Fish', 3, '#010205']);
        await settle();
        expect(planes(mesh).has('label2')).to.equal(true);
        flock.deleteTableRow('Votes', 3);
        await settle();
        expect(planes(mesh).has('label2')).to.equal(false);
        expect(flock.scene.textures.length).to.equal(textures);
      });
    }

    for (const api of ['createPictogram', 'createBarChart']) {
      it(`${api} frees colours it no longer uses, but not ones another chart uses`, async function () {
        const mesh = create(api, { colours: 'Colour' });
        flock.createTable('Kept', ['Pet', 'Count', 'Colour'], [['Cat', 1, '#010203']]);
        const other = create(api, { table: 'Kept', colours: 'Colour' });
        const shared = other.material.subMaterials[0];
        expect(mesh.material.subMaterials[0]).to.equal(shared);
        const materials = flock.scene.materials.length;
        for (let i = 0; i < 4; i++) {
          flock.setTableValue('Votes', 2, 'Colour', `#0a0b1${i}`);
          await settle();
        }
        expect(flock.scene.materials.length).to.equal(materials);
        flock.setTableValue('Votes', 1, 'Colour', '#0a0b20');
        await settle();
        expect(flock.scene.materials.includes(shared)).to.equal(true);
        expect(other.material.subMaterials[0]).to.equal(shared);
      });
    }
  });

  describe('Line charts @charts', function () {
    this.timeout(20000);
    let made;

    const settle = () => new Promise((resolve) => setTimeout(resolve, 250));
    const parts = (mesh, kind) =>
      mesh
        .getChildMeshes(false)
        .filter(
          (child) =>
            child.metadata?.lineChartLabel && new RegExp(`_${kind}\\d+$`).test(child.name)
        );
    const twinRows = (mesh) =>
      [...document.querySelectorAll(`[data-flock-twin="line:${mesh.uniqueId}"] tbody tr`)].map(
        (row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent)
      );
    const box = (mesh) => {
      mesh.computeWorldMatrix(true);
      mesh.refreshBoundingInfo();
      return mesh.getBoundingInfo().boundingBox;
    };
    const colour = (mesh) => mesh.metadata.line.colours[0].toLowerCase();
    const axes = (mesh) => mesh.getChildMeshes(false).filter((child) => child.metadata?.chartAxes);
    const titles = (mesh) =>
      mesh
        .getChildMeshes(false)
        .filter((child) => /_(value|category)Title$/.test(child.name))
        .map((child) => child.name.replace(/.*_/, ''));
    const valueTitle = (mesh) =>
      mesh.getChildMeshes(false).find((child) => /_valueTitle$/.test(child.name))?.metadata.text;
    const categoryTitle = (mesh) =>
      mesh.getChildMeshes(false).find((child) => /_categoryTitle$/.test(child.name))?.metadata.text;
    const chart = (options) => {
      const name = flock.createLineChart(`chart${made.length}`, {
        table: 'Weather',
        labels: 'Month',
        sizes: 'Temp',
        position: [0, 0, 0],
        ...options,
      });
      const mesh = flock.scene.getMeshByName(name);
      made.push(mesh);
      return mesh;
    };

    beforeEach(function () {
      made = [];
      flock.tables = new Map();
      flock.createTable('Weather', ['Month', 'Temp'], []);
      flock.addTableRow('Weather', ['Jan', 3]);
      flock.addTableRow('Weather', ['Feb', 6]);
    });

    afterEach(function () {
      for (const mesh of made) if (!mesh.isDisposed()) flock.disposeMesh(mesh);
    });

    it('labels only some points of a long line, but lists them all', async function () {
      const days = Array.from({ length: 365 }, (_, i) => [`Day ${i + 1}`, i % 9]);
      flock.createTable('Year', ['Month', 'Temp'], days);
      const mesh = chart({ table: 'Year' });
      const row = (plane) => Number(/\d+$/.exec(plane.name)[0]);
      const texts = () =>
        parts(mesh, 'label')
          .sort((a, b) => row(a) - row(b))
          .map((plane) => plane.metadata.text);
      expect(texts()).to.have.length(37);
      expect(texts().slice(0, 3)).to.deep.equal(['Day 1', 'Day 11', 'Day 21']);
      expect(twinRows(mesh)).to.have.length(365);
      const kept = parts(mesh, 'label')[1];
      flock.createTable('Year', ['Month', 'Temp'], days.slice(0, 100));
      await settle();
      expect(texts()).to.have.length(50);
      expect(texts().slice(0, 3)).to.deep.equal(['Day 1', 'Day 3', 'Day 5']);
      expect(parts(mesh, 'label')).to.include(kept);
      expect(kept.metadata.text).to.equal('Day 11');
    });

    it('sizes and hides each label by its own distance from the camera', function () {
      const { FreeCamera, Vector3 } = flock.BABYLON;
      const scene = flock.scene;
      const own = scene.activeCamera;
      const camera = new FreeCamera('beside', Vector3.Zero(), scene);
      try {
        const days = Array.from({ length: 60 }, (_, i) => [`Day ${i + 1}`, i % 9]);
        flock.createTable('Days', ['Month', 'Temp'], days);
        const mesh = chart({ table: 'Days', position: [0, 0, 0] });
        const label = (i) => parts(mesh, 'label').find((plane) => plane.name.endsWith(`_label${i}`));
        scene.activeCamera = camera;
        const lookFrom = (x) => {
          camera.position.set(x, 2, -4);
          camera.setTarget(new Vector3(x + 10, 2, 0));
          scene.render();
          scene.render();
        };
        lookFrom(25);
        expect(label(55).isVisible).to.equal(true);
        expect(label(0).isVisible).to.equal(false);
        const nearSize = label(59).scaling.y;
        lookFrom(10);
        expect(label(59).isVisible).to.equal(true);
        expect(label(59).scaling.y).to.be.greaterThan(nearSize);
        lookFrom(-40);
        expect(label(0).isVisible).to.equal(true);
        expect(label(59).isVisible).to.equal(false);
      } finally {
        scene.activeCamera = own;
        camera.dispose();
      }
    });

    it('is a greased line with labels and a scale', function () {
      const mesh = chart();
      expect(flock.isLineChart(mesh)).to.equal(true);
      expect(flock.isLine(mesh)).to.equal(true);
      expect(flock.isBarChart(mesh)).to.equal(false);
      expect(parts(mesh, 'label')).to.have.length(2);
      expect(parts(mesh, 'number')).to.have.length(4);
      expect(twinRows(mesh)).to.deep.equal([
        ['Jan', '3'],
        ['Feb', '6'],
      ]);
    });

    it('stands on zero, not on its lowest point, centred on the given position', function () {
      const bounds = box(chart({ position: [0, 1, 0] }));
      expect(bounds.minimumWorld.y).to.be.closeTo(1, 1e-6);
      expect(bounds.maximumWorld.y).to.be.closeTo(6, 1e-6);
      expect(bounds.minimumWorld.x + bounds.maximumWorld.x).to.be.closeTo(0, 1e-6);
    });

    it('goes below its base line for amounts under zero', async function () {
      flock.addTableRow('Weather', ['Mar', -4]);
      const mesh = chart({ scale: 2 });
      const bounds = box(mesh);
      expect(bounds.minimumWorld.y).to.be.closeTo(0, 1e-6);
      expect(bounds.maximumWorld.y).to.be.closeTo(5, 1e-6);
      expect(mesh.metadata.line.points.map(([, y]) => y)).to.deep.equal([1.5, 3, -2]);
    });

    it('grows when the table changes and keeps its place', async function () {
      const mesh = chart();
      const before = mesh.position.y;
      flock.addTableRow('Weather', ['Mar', 12]);
      await settle();
      expect(parts(mesh, 'label')).to.have.length(3);
      expect(mesh.position.y).to.equal(before);
      expect(box(mesh).maximumWorld.y).to.be.closeTo(5, 1e-6);
      expect(twinRows(mesh).map((row) => row[0])).to.deep.equal(['Jan', 'Feb', 'Mar']);
    });

    it('leaves the numbers out when asked', function () {
      expect(parts(chart({ numbers: false }), 'number')).to.have.length(0);
    });

    it('leaves the labels out when labels are none', function () {
      const mesh = chart({ labels: PICTOGRAM_NONE });
      expect(parts(mesh, 'label')).to.have.length(0);
      expect(mesh.metadata.line.points).to.have.length(2);
      expect(
        [...document.querySelectorAll(`[data-flock-twin="line:${mesh.uniqueId}"] th`)].map(
          (cell) => cell.textContent
        )
      ).to.include('Row');
      expect(twinRows(mesh)).to.deep.equal([
        ['1', '3'],
        ['2', '6'],
      ]);
    });

    it('draws axes from the lowest number to the highest', function () {
      flock.addTableRow('Weather', ['Mar', -4]);
      const [axis] = axes(chart({ scale: 2 }));
      axis.refreshBoundingInfo();
      const { minimum, maximum } = axis.getBoundingInfo().boundingBox;
      expect(minimum.y).to.be.closeTo(-2 - 0.02, 1e-6);
      expect(maximum.y).to.be.closeTo(3 + 0.02, 1e-6);
      expect(titles(axis.parent)).to.deep.equal(['valueTitle', 'categoryTitle']);
    });

    it('titles the value axis with the column name and unit', function () {
      flock.createTable('Temps', ['Month', 'High'], [['Jan', 7]], {
        High: { type: 'number', unit: '°C' },
      });
      expect(valueTitle(chart({ table: 'Temps', sizes: 'High' }))).to.equal('High (°C)');
      expect(valueTitle(chart({ table: 'Temps', sizes: 'High', amountTitle: 'UNIT' }))).to.equal(
        '°C'
      );
      expect(valueTitle(chart({ table: 'Temps', sizes: 'High', amountTitle: 'NAME' }))).to.equal(
        'High'
      );
      expect(valueTitle(chart({ amountTitle: 'UNIT' }))).to.equal('Temp');
    });

    it('keeps the value title left of the axis and above the numbers', function () {
      const mesh = chart({ amountTitle: 'CUSTOM', amountTitleText: 'A much longer title' });
      flock.scene.render();
      const extent = (part) => {
        const { x, y } = part.parent.position;
        const half = part.scaling.y / 2;
        return { right: x + part.scaling.x / 2, bottom: y - half, top: y + half };
      };
      const find = (ending) =>
        mesh.getChildMeshes(false).find((part) => part.name.endsWith(ending));
      const title = extent(find('_valueTitle'));
      const numbers = parts(mesh, 'number').map(extent);
      expect(title.right).to.be.below(mesh.metadata.line.points[0][0] - 0.5);
      expect(title.bottom).to.be.above(Math.max(...numbers.map((number) => number.top)));
    });

    it('sets each axis title on its own', function () {
      flock.createTable('Walks', ['Distance', 'Time'], [[2, 30]], {
        Distance: { type: 'number', unit: 'km' },
        Time: { type: 'number', unit: 'min' },
      });
      const walk = { table: 'Walks', labels: 'Distance', sizes: 'Time' };
      const titled = (options) => {
        const mesh = chart({ ...walk, ...options });
        return [categoryTitle(mesh), valueTitle(mesh)];
      };
      expect(titled({})).to.deep.equal(['Distance (km)', 'Time (min)']);
      expect(titled({ labelsTitle: 'NAME' })).to.deep.equal(['Distance', 'Time (min)']);
      expect(titled({ labelsTitle: 'NONE', amountTitle: 'UNIT' })).to.deep.equal([
        undefined,
        'min',
      ]);
      expect(titled({ amountTitle: 'NONE' })).to.deep.equal(['Distance (km)', undefined]);
      expect(titled({ amountTitle: 'CUSTOM', amountTitleText: 'How long' })).to.deep.equal([
        'Distance (km)',
        'How long',
      ]);
      expect(titled({ labelsTitle: 'CUSTOM', labelsTitleText: ' ' })[0]).to.equal('Distance (km)');
      const custom = { labels: PICTOGRAM_NONE, labelsTitle: 'CUSTOM', labelsTitleText: 5 };
      expect(titled(custom)[0]).to.equal('5');
    });

    it('shows the title inputs only for custom titles, and generates them', function () {
      if (!Blockly.Blocks.create_line_chart) defineTableBlocks();
      const workspace = new Blockly.Workspace();
      try {
        for (const type of ['create_line_chart', 'create_bar_chart']) {
          const block = workspace.newBlock(type);
          const shown = () =>
            ['LABELS_TITLE_TEXT', 'AMOUNT_TITLE_TEXT'].map((name) =>
              block.getInput(name).isVisible()
            );
          block.setFieldValue('TRUE', 'AXES');
          expect(shown()).to.deep.equal([false, false]);
          block.setFieldValue('CUSTOM', 'AMOUNT_TITLE');
          expect(shown()).to.deep.equal([false, true]);
          block.setFieldValue('FALSE', 'AXES');
          expect(shown()).to.deep.equal([false, false]);
          expect(block.getField('LABELS_TITLE').isVisible()).to.equal(false);
          block.setFieldValue('TRUE', 'AXES');
          expect(shown()).to.deep.equal([false, true]);
          block.setFieldValue('CUSTOM', 'LABELS_TITLE');
          expect(shown()).to.deep.equal([true, true]);
        }
        const block = workspace.newBlock('create_bar_chart');
        const headings = () =>
          ['LABELS_TITLE', 'AMOUNT_TITLE'].map((name) =>
            block.getInput(`${name}_ROW`).fieldRow[0].getText()
          );
        const [x, y] = headings();
        expect(x).not.to.equal(y);
        block.setFieldValue('ROW', 'LAYOUT');
        expect(headings()).to.deep.equal([y, x]);
        block.setFieldValue('STACK', 'LAYOUT');
        expect(headings()).to.deep.equal([x, y]);
      } finally {
        workspace.dispose();
      }
      const code = compileFlockProject(
        project({
          type: 'create_line_chart',
          fields: {
            ID_VAR: { name: 'chart' },
            TABLE: { name: 'Weather' },
            LABELS: 'Month',
            SIZES: 'Temp',
            AMOUNT_TITLE: 'CUSTOM',
          },
          inputs: { AMOUNT_TITLE_TEXT: { block: { type: 'text', fields: { TEXT: 'Degrees' } } } },
        })
      );
      expect(code).to.match(
        /labelsTitle: "BOTH", amountTitle: "CUSTOM", amountTitleText: (["'])Degrees\1/
      );
    });

    it('has no row title when labels are none, and no axes when asked', function () {
      expect(titles(chart({ labels: PICTOGRAM_NONE }))).to.deep.equal(['valueTitle']);
      expect(axes(chart({ axes: false }))).to.have.length(0);
    });

    it('keeps a colour set by code when the table changes', async function () {
      const mesh = chart({ color: '#ef476f' });
      expect(colour(mesh)).to.equal('#ef476f');
      flock.changeColorMesh(mesh, '#00ff00');
      flock.addTableRow('Weather', ['Mar', 2]);
      await settle();
      expect(colour(mesh)).to.equal('#00ff00');
      expect(mesh.metadata.line.points).to.have.length(3);
    });

    it('shows a short line when there is nothing to chart', function () {
      const mesh = chart({ labels: 'Missing' });
      expect(mesh.metadata.line.points).to.have.length(2);
      expect(parts(mesh, 'label')).to.have.length(0);
    });

    it('generates a line chart for the table and columns in the block', function () {
      if (!Blockly.Blocks.create_line_chart) defineTableBlocks();
      const fields = {
        ID_VAR: { name: 'chart' },
        TABLE: { name: 'Weather' },
        LABELS: 'Month',
        SIZES: 'Temp',
        NUMBERS: 'FALSE',
        AXES: 'FALSE',
      };
      const inputs = {
        COLOR: { shadow: { type: 'colour', fields: { COLOR: '#ef476f' } } },
        SCALE: number(2),
        SIZE: number(1.5),
        X: number(1),
        Y: number(2),
        Z: number(3),
      };
      const auto = compileFlockProject(
        project({ type: 'create_line_chart', fields: { ...fields, SCALE_MODE: 'AUTO' }, inputs })
      );
      expect(auto).to.match(
        /chart = createLineChart\("chart__[^"]+", \{ table: Weather, labels: "Month", sizes: "Temp", color: "#ef476f", numbers: false, axes: false, labelsTitle: "BOTH", amountTitle: "BOTH", size: 1\.5, position: \[1, 2, 3\]/
      );
      const fixed = compileFlockProject(
        project({ type: 'create_line_chart', fields: { ...fields, SCALE_MODE: 'UNIT' }, inputs })
      );
      expect(fixed).to.match(/color: "#ef476f", scale: 2, numbers: false/);
      expect(() => flock.prepareUserCode(fixed)).not.to.throw();
    });
  });
}
