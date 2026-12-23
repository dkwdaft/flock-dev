import { expect } from 'chai';
import { useTrackedRun } from './utils/abortListenerTestUtils.js';

export function runPrintTextTests(flock) {
  describe('printText function tests', function () {
    let advancedTexture;

    beforeEach(function () {
      advancedTexture = flock.GUI.AdvancedDynamicTexture.CreateFullscreenUI('PrintTextUI');
      flock.stackPanel = new flock.GUI.StackPanel();
      flock.stackPanel.isVertical = true;
      advancedTexture.addControl(flock.stackPanel);
      flock.abortController = new AbortController();
    });

    afterEach(function () {
      // Null the panel first so the abort handler's guard skips removeControl
      flock.stackPanel = null;
      flock.abortController.abort();
      // Re-arm a fresh controller so the aborted signal doesn't leak into
      // later suites: whenModelReady() never settles once the shared
      // abortController is aborted, which would hang every subsequent
      // transform/movement test that awaits it.
      flock.abortController = new AbortController();
      if (advancedTexture) {
        advancedTexture.dispose();
        advancedTexture = null;
      }
    });

    it('should return early without error when stackPanel is missing', function () {
      const savedPanel = flock.stackPanel;
      flock.stackPanel = null;
      expect(() => flock.printText({ text: 'test' })).to.not.throw();
      flock.stackPanel = savedPanel;
    });

    it('should add a background control to the stackPanel', function () {
      flock.printText({ text: 'Hello', duration: 9999 });
      const bg = advancedTexture.getControlByName('textBackground');
      expect(bg).to.exist;
    });

    it('should display the correct text', function () {
      flock.printText({ text: 'Hello World', duration: 9999 });
      const textBlock = advancedTexture.getControlByName('textBlock');
      expect(textBlock.text).to.equal('Hello World');
    });

    it('should display a vector as (x, y, z)', function () {
      flock.printText({ text: flock.createVector3(1, -2, 3.5), duration: 9999 });
      const textBlock = advancedTexture.getControlByName('textBlock');
      expect(textBlock.text).to.equal('(1, -2, 3.5)');
    });

    it('uses white for text that is not a colour', function () {
      flock.printText({ text: 'Bad colour', duration: 9999, color: 'red } body { x: y }' });
      const textBlock = advancedTexture.getControlByName('textBlock');
      expect(textBlock.color).to.equal('white');
    });

    it('should use white as the default text color', function () {
      flock.printText({ text: 'Default color', duration: 9999 });
      const textBlock = advancedTexture.getControlByName('textBlock');
      expect(textBlock.color).to.equal('white');
    });

    it('should use the specified text color', function () {
      flock.printText({ text: 'Colored text', color: 'red', duration: 9999 });
      const textBlock = advancedTexture.getControlByName('textBlock');
      expect(textBlock.color).to.equal('red');
    });

    it('should remove the control after the duration expires @slow', function (done) {
      this.timeout(5000);
      flock.printText({ text: 'Fade out', duration: 1 });
      // Duration (1s) + fade animation (~1s for 30 frames at 30fps) + buffer
      setTimeout(() => {
        const bg = advancedTexture.getControlByName('textBackground');
        expect(bg).to.be.null;
        done();
      }, 3000);
    });

    it('should keep the control when duration is 0', function (done) {
      this.timeout(2000);
      flock.printText({ text: 'Persist', duration: 0 });
      setTimeout(() => {
        const bg = advancedTexture.getControlByName('textBackground');
        expect(bg).to.exist;
        done();
      }, 250);
    });

    describe('Stop listeners', function () {
      let run;

      beforeEach(function () {
        run = useTrackedRun(flock);
      });

      afterEach(function () {
        run.controller.abort();
        run.restore();
      });

      it('are released when the text is cleared', function () {
        flock.printText({ text: 'one', duration: 0 });
        flock.printText({ text: 'two', duration: 0 });
        expect(run.listeners.size).to.equal(2);
        flock.clearText();
        expect(run.listeners.size).to.equal(0);
      });

      it('are released when the text fades out', async function () {
        this.timeout(5000);
        flock.printText({ text: 'fades', duration: 0.05 });
        const deadline = Date.now() + 4000;
        while (run.listeners.size && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        expect(run.listeners.size).to.equal(0);
      });

      it('still remove text when the run stops', function () {
        flock.printText({ text: 'stopped', duration: 9999 });
        run.controller.abort();
        expect(advancedTexture.getControlByName('textBackground')).to.not.exist;
      });

      it('are released when a subtitle is cleared', function () {
        const previous = flock.advancedTexture;
        flock.advancedTexture = advancedTexture;
        try {
          flock.showSubtitle('hello');
          expect(run.listeners.size).to.equal(1);
          flock.clearSubtitle();
          expect(run.listeners.size).to.equal(0);
        } finally {
          flock.advancedTexture = previous;
        }
      });
    });
  });
}
