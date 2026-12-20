// node tests/utils.test.mjs
import assert from 'node:assert/strict';
import { rentangSemester, hariTerlambat } from '../js/utils.js';

assert.deepEqual(rentangSemester('2026/2027', 'Ganjil'), { mulai: '2026-07-01', akhir: '2026-12-31' });
assert.deepEqual(rentangSemester('2026/2027', 'Genap'), { mulai: '2027-01-01', akhir: '2027-06-30' });
assert.equal(rentangSemester('', 'Ganjil'), null);

const pada = (y, m, d, h = 10) => new Date(y, m - 1, d, h).getTime();
assert.equal(hariTerlambat({ tanggal: '2026-12-01', createdAt: pada(2026, 12, 1) }), 0);   // hari yang sama
assert.equal(hariTerlambat({ tanggal: '2026-12-01', createdAt: pada(2026, 12, 4) }), 0);   // 3 hari: masih wajar
assert.equal(hariTerlambat({ tanggal: '2026-12-01', createdAt: pada(2026, 12, 5) }), 4);   // 4 hari: terlambat
assert.equal(hariTerlambat({ tanggal: '2026-12-10', createdAt: pada(2026, 12, 1) }), 0);   // diisi lebih awal
assert.equal(hariTerlambat({ tanggal: '2026-12-01' }), 0);                                  // data lama
console.log('utils OK');
