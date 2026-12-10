import { spoolsOf } from "./spools";

test("old entries become 1 kg spools, opened one first", () => {
  expect(spoolsOf({ quantity: 2300 })).toEqual([
    { size: 1000, left: 300 },
    { size: 1000, left: 1000 },
    { size: 1000, left: 1000 },
  ]);
  expect(spoolsOf({ quantity: 0 })).toEqual([{ size: 1000, left: 0 }]);
  expect(spoolsOf({ quantity: 2000 })).toHaveLength(2);
});

test("stored spools are returned as they are when the total matches", () => {
  const spools = [{ size: 1000, left: 200 }, { size: 1000, left: 800 }];
  expect(spoolsOf({ quantity: 1000, spools })).toEqual(spools);
});

test("printing takes from the first spool, then the next", () => {
  const spools = [{ size: 250, left: 200 }, { size: 1000, left: 800 }];
  expect(spoolsOf({ quantity: 950, spools })).toEqual([
    { size: 250, left: 150 },
    { size: 1000, left: 800 },
  ]);
  expect(spoolsOf({ quantity: 500, spools })).toEqual([
    { size: 250, left: 0 },
    { size: 1000, left: 500 },
  ]);
});

test("a deleted log gives grams back up to the spool size, extra goes to the last spool", () => {
  const spools = [{ size: 250, left: 0 }, { size: 1000, left: 500 }];
  expect(spoolsOf({ quantity: 600, spools })).toEqual([
    { size: 250, left: 100 },
    { size: 1000, left: 500 },
  ]);
  expect(spoolsOf({ quantity: 1500, spools })).toEqual([
    { size: 250, left: 250 },
    { size: 1000, left: 1250 },
  ]);
});
