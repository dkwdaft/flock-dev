import { expect } from 'chai';
import * as Blockly from 'blockly';
import { javascriptGenerator } from 'blockly/javascript';
import { defineBlocks } from '../blocks/blocks.js';
import { defineGenerators } from '../generators/generators.js';
import { compileBlocks } from '../runtime/engine/run.js';
import { fromHost, toHost } from '../runtime/engine/data.js';
import {
  arith,
  broadcast,
  callReturn,
  change,
  cmp,
  defReturn,
  forLoop,
  get,
  ifClause,
  local,
  num,
  onEvent,
  project,
  set,
  start,
  waitSeconds,
} from '../scripts/block-engine-cases.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const busy = (ms) => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};

const until = async (condition, ms = 5000) => {
  const deadline = performance.now() + ms;
  while (!condition() && performance.now() < deadline) await sleep(10);
  return condition();
};

export function runScriptTurnsTests(flock) {
  describe('Script turns @turns', function () {
    this.timeout(15000);

    afterEach(function () {
      flock.setPaused(false);
    });

    describe('makeScriptTurns', function () {
      let controller;
      let turns;

      beforeEach(function () {
        controller = new AbortController();
        turns = flock.makeScriptTurns(controller.signal);
      });

      afterEach(function () {
        controller.abort();
      });

      it('only makes a script wait once the turn is used up', async function () {
        expect(turns.check()).to.equal(null);
        expect(turns.check()).to.equal(null);
        busy(20);
        const wait = turns.check();
        expect(wait).to.be.an.instanceOf(Promise);
        await wait;
        expect(turns.check()).to.equal(null);
      });

      it('starts a new turn for work in a later browser task', async function () {
        turns.check();
        busy(20);
        await sleep(20);
        expect(turns.check()).to.equal(null);
      });

      it('gives turns in the order they were asked for', async function () {
        const order = [];
        await Promise.all([1, 2, 3, 4].map((n) => turns.turn().then(() => order.push(n))));
        expect(order).to.deep.equal([1, 2, 3, 4]);
      });

      it('lets every busy script make progress', async function () {
        const counts = [0, 0, 0];
        let running = true;
        const scripts = counts.map(async (_, i) => {
          while (running) {
            busy(2);
            counts[i]++;
            const wait = turns.check();
            if (wait) await wait;
          }
        });
        await sleep(500);
        running = false;
        await Promise.all(scripts);
        expect(Math.min(...counts)).to.be.above(Math.max(...counts) / 3);
      });

      it('gives no turns while paused, then carries on', async function () {
        let given = 0;
        flock.setPaused(true);
        const held = turns.check().then(() => given++);
        const value = turns.hold('result');
        await sleep(100);
        expect(given).to.equal(0);
        flock.setPaused(false);
        await held;
        expect(given).to.equal(1);
        expect(await value).to.equal('result');
        expect(turns.hold('result')).to.equal('result');
      });

      it('gives no turns once the run stops, and cleans up', async function () {
        const observers = flock.scene.onAfterRenderObservable.observers.length;
        let given = 0;
        turns.turn().then(() => given++);
        controller.abort();
        turns.check().then(() => given++);
        await sleep(100);
        expect(given).to.equal(0);
        expect(flock.scene.onAfterRenderObservable.observers.length).to.be.below(observers);
      });

      it('carries on when no frames are being drawn', async function () {
        const { scene } = flock;
        const { onAfterRenderObservable } = scene;
        scene.onAfterRenderObservable = new flock.BABYLON.Observable();
        const stalled = new AbortController();
        try {
          const quiet = flock.makeScriptTurns(stalled.signal);
          await sleep(50);
          await quiet.turn();
        } finally {
          stalled.abort();
          scene.onAfterRenderObservable = onAfterRenderObservable;
        }
      });
    });

    describe('pausing a project', function () {
      let workspace;

      before(function () {
        if (!Blockly.Blocks['start']) defineBlocks();
        if (!javascriptGenerator.forBlock['start']) defineGenerators();
      });

      const run = async (json) => {
        workspace = new Blockly.Workspace();
        Blockly.serialization.workspaces.load(json, workspace);
        const program = compileBlocks(workspace);
        expect(program.unsupported).to.deep.equal([]);
        await flock.runBlocks(program, { focusCanvas: false });
        return (name) => program.readGlobal('v_' + name);
      };

      afterEach(function () {
        flock.abortController?.abort();
        flock.abortController = new AbortController();
        workspace?.dispose();
        workspace = null;
      });

      const expectHeld = async (read, name) => {
        const requested = performance.now();
        await sleep(0);
        flock.setPaused(true);
        expect(performance.now() - requested, 'time to pause').to.be.below(100);
        await sleep(50);
        const held = read(name);
        await sleep(200);
        expect(read(name)).to.equal(held);
        flock.setPaused(false);
        return held;
      };

      it('holds one long loop and resumes it', async function () {
        const read = await run(
          project(
            ['i', 'x'],
            [start(set('x', num(0)), forLoop('i', num(1), num(1e10), num(1), change('x', num(1))))]
          )
        );
        expect(await until(() => read('x') > 1000)).to.be.true;
        const held = await expectHeld(read, 'x');
        expect(await until(() => read('x') > held)).to.be.true;
      });

      it('holds heavy recursion, which then gives the right answer', async function () {
        const less = (n) => ['n', arith('MINUS', get('n'), num(n))];
        const fib = defReturn(
          'fib',
          ['n'],
          [
            change('calls', num(1)),
            local('k', get('n')),
            ifClause(
              'IF',
              cmp('GT', get('n'), num(1)),
              set('k', arith('ADD', callReturn('fib', [less(1)]), callReturn('fib', [less(2)])))
            ),
          ],
          get('k')
        );
        const read = await run(
          project(
            ['n', 'k', 'r', 'calls'],
            [
              fib,
              start(
                set('r', num(0)),
                set('calls', num(0)),
                set('r', callReturn('fib', [['n', num(28)]]))
              ),
            ]
          )
        );
        expect(await until(() => read('calls') > 100)).to.be.true;
        await expectHeld(read, 'calls');
        expect(await until(() => read('r') !== 0, 10000)).to.be.true;
        expect(read('r')).to.equal(317811);
      });

      it('holds an event that broadcasts itself', async function () {
        const read = await run(
          project(
            ['x'],
            [
              start(set('x', num(0)), waitSeconds(0.1), broadcast('go')),
              onEvent('go', change('x', num(1)), broadcast('go')),
            ]
          )
        );
        expect(await until(() => read('x') > 500)).to.be.true;
        const held = await expectHeld(read, 'x');
        expect(await until(() => read('x') > held)).to.be.true;
      });

      it('runs an event handler at once when there is time', async function () {
        const read = await run(
          project(
            ['x', 'y'],
            [
              start(set('x', num(0)), waitSeconds(0.1), broadcast('go'), set('y', get('x'))),
              onEvent('go', change('x', num(1))),
            ]
          )
        );
        expect(await until(() => read('y') === 1, 2000)).to.be.true;
      });
    });

    describe('handlers added by another handler', function () {
      it('wait for the next broadcast', function () {
        let calls = 0;
        const again = () => {
          calls++;
          flock.onEvent('turnsAgain', again);
        };
        flock.onEvent('turnsAgain', again);
        flock.broadcastEvent('turnsAgain');
        expect(calls).to.equal(1);
        flock.broadcastEvent('turnsAgain');
        expect(calls).to.equal(3);
      });

      it('wait for the next key press', function () {
        const { onKeyDownObservable } = flock.inputManager;
        const observers = [];
        let calls = 0;
        const again = () => {
          calls++;
          observers.push(onKeyDownObservable.add(again));
        };
        observers.push(onKeyDownObservable.add(again));
        try {
          onKeyDownObservable.notifyObservers('unusedTestKey');
          expect(calls).to.equal(1);
        } finally {
          observers.forEach((observer) => onKeyDownObservable.remove(observer));
        }
      });

      it('are not called if an earlier handler removed them', function () {
        let calls = 0;
        flock.onEvent('turnsRemoved', () => observable.remove(second));
        flock.onEvent('turnsRemoved', () => calls++);
        const observable = [...flock.events.values()].at(-1);
        const second = observable.observers[1];
        flock.broadcastEvent('turnsRemoved');
        expect(calls).to.equal(0);
      });
    });

    describe('lists with gaps', function () {
      it('are copied quickly, keeping their length and items', function () {
        const gappy = ['a', 'b'];
        gappy[50000000] = 'z';
        const started = performance.now();
        for (const copy of [toHost(gappy, 'test'), fromHost(gappy, 'test', () => {})]) {
          expect(copy).to.not.equal(gappy);
          expect(copy.length).to.equal(50000001);
          expect(copy[0]).to.equal('a');
          expect(copy[1]).to.equal('b');
          expect(copy[2]).to.equal(undefined);
          expect(copy[50000000]).to.equal('z');
        }
        expect(performance.now() - started).to.be.below(500);
      });

      it('leave out keys that are not list positions', function () {
        const gappy = ['a'];
        gappy[5] = 'z';
        gappy['1.5'] = document;
        for (const copy of [toHost(gappy, 'test'), fromHost(gappy, 'test', () => {})]) {
          expect(Object.keys(copy)).to.deep.equal(['0', '5']);
        }
      });

      it('still have their items checked', function () {
        const gappy = [];
        gappy[5] = document;
        expect(() => toHost(gappy, 'test')).to.throw(TypeError);
        expect(fromHost(gappy, 'test', () => {})[5]).to.equal(undefined);
      });
    });
  });
}
