import { expect } from 'chai';
import { RUN_RECORD_PREFIX } from '../config.js';
import { lastRunEndedBadly, startRunRecord, stopRunRecord } from '../main/runRecord.js';

export function runRunRecordTests() {
  describe('Run record @runrecord', function () {
    this.timeout(10000);

    const OTHER = `${RUN_RECORD_PREFIX}other`;
    let saved;
    const records = () =>
      Object.keys(localStorage).filter((key) => key.startsWith(RUN_RECORD_PREFIX));
    const clear = () => records().forEach((key) => localStorage.removeItem(key));

    beforeEach(function () {
      saved = records().map((key) => [key, localStorage.getItem(key)]);
      clear();
    });

    afterEach(function () {
      stopRunRecord();
      clear();
      for (const [key, value] of saved) localStorage.setItem(key, value);
    });

    it('finds nothing wrong when there is no record', async function () {
      expect(await lastRunEndedBadly()).to.equal(false);
    });

    it('is removed when the page closes', async function () {
      startRunRecord();
      expect(records()).to.have.length(1);
      window.dispatchEvent(new Event('pagehide'));
      expect(records()).to.have.length(0);
    });

    it('keeps reporting a bad ending until a project is run', async function () {
      localStorage.setItem(OTHER, '1');
      expect(await lastRunEndedBadly()).to.equal(true);
      expect(await lastRunEndedBadly()).to.equal(true);
      startRunRecord();
      window.dispatchEvent(new Event('pagehide'));
      expect(await lastRunEndedBadly()).to.equal(false);
    });

    it('reports it to two tabs opened together', async function () {
      localStorage.setItem(OTHER, '1');
      const first = lastRunEndedBadly();
      await new Promise((resolve) => setTimeout(resolve, 200));
      const second = lastRunEndedBadly();
      expect(await first).to.equal(true);
      expect(await second).to.equal(true);
    });

    it('removes the record it reports', async function () {
      localStorage.setItem(OTHER, '1');
      expect(await lastRunEndedBadly()).to.equal(true);
      expect(localStorage.getItem(OTHER)).to.equal(null);
    });

    it('ignores another window that is still running', async function () {
      let n = 0;
      localStorage.setItem(OTHER, '0');
      const other = setInterval(() => localStorage.setItem(OTHER, String(++n)), 1000);
      try {
        expect(await lastRunEndedBadly()).to.equal(false);
        expect(localStorage.getItem(OTHER)).to.not.equal(null);
      } finally {
        clearInterval(other);
      }
    });
  });
}
